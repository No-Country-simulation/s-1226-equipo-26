import {
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';

import type {
  Prisma,
} from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';

import {
  AuditService,
} from './audit.service.js';

export const QR_PASS_ENTROPY = Symbol('QR_PASS_ENTROPY');
export const QR_SECRET = Symbol('QR_SECRET');

// Seam inyectable de passId/nonce: producción usa node:crypto y los tests
// inyectan valores deterministas para forzar colisiones sin mockear el dominio.
export interface QrPassEntropySource {
  newPassId(): string;
  newNonce(): string;
}

@Injectable()
export class NodeQrPassEntropy implements QrPassEntropySource {
  newPassId(): string {
    return randomUUID();
  }

  newNonce(): string {
    return randomBytes(16).toString('base64url');
  }
}

export interface EmitQrPassInput {
  visitId: string;
  validFrom: Date;
  validTo: Date;
}

// El material público no expone nonce ni hashes como campos separados.
export interface QrPassMaterial {
  passId: string;
  qrToken: string;
  manualCode: string;
}

export const MAX_EMIT_ATTEMPTS = 5;

// Material interno para persistir; nunca forma parte del DTO público.
export interface DerivedQrPassMaterial {
  qrToken: string;
  manualCode: string;
  tokenHash: string;
  manualCodeHash: string;
}

// Derivación pura del contrato plan §5.2. El nonce y el passId quedan en
// las variables del llamador; esta función solo devuelve material interno.
export function deriveQrPassMaterial(
  qrSecret: string,
  passId: string,
  nonce: string,
): DerivedQrPassMaterial {
  const payload = `v1.${passId}.${nonce}`;
  const signature = createHmac('sha256', qrSecret)
    .update(payload, 'utf8')
    .digest('base64url');
  const qrToken = `${payload}.${signature}`;

  const tokenHash = createHmac('sha256', qrSecret)
    .update(`qr-lookup-v1\0${qrToken}`, 'utf8')
    .digest('hex');

  const manualBytes = createHmac('sha256', qrSecret)
    .update(`manual-v1\0${passId}\0${nonce}`, 'utf8')
    .digest();
  const manualCode = (manualBytes.readUInt32BE(0) % 1_000_000)
    .toString()
    .padStart(6, '0');
  const manualCodeHash = createHmac('sha256', qrSecret)
    .update(`manual-lookup-v1\0${manualCode}`, 'utf8')
    .digest('hex');

  return { qrToken, manualCode, tokenHash, manualCodeHash };
}

export class QrPassEmissionConflictException extends ConflictException {
  readonly code = 'QR_PASS_EMISSION_EXHAUSTED';

  constructor() {
    super(
      'Emisión de pase QR agotada: QR_PASS_EMISSION_EXHAUSTED',
    );
  }
}

type EmissionContextRow = {
  actor_person_id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
};

type EmissionContext = {
  actorPersonId: string;
  orgId: string;
  buildingId: string;
  unitId: string;
};

@Injectable()
export class QrPassService {
  constructor(
    private readonly audit: AuditService,
    @Inject(QR_PASS_ENTROPY)
    private readonly entropy: QrPassEntropySource,
    @Inject(QR_SECRET)
    private readonly qrSecret: string,
  ) {}

  async emitir(
    tx: Prisma.TransactionClient,
    input: EmitQrPassInput,
  ): Promise<QrPassMaterial> {
    // El passId se genera una sola vez; solo el nonce y el material se
    // recalculan en cada intento. No se captura ninguna excepción SQL.
    const passId = this.entropy.newPassId();

    for (
      let attempt = 0;
      attempt < MAX_EMIT_ATTEMPTS;
      attempt += 1
    ) {
      const nonce = this.entropy.newNonce();
      const derived = deriveQrPassMaterial(
        this.qrSecret,
        passId,
        nonce,
      );

      const rows = await tx.$queryRaw<{ id: string | null }[]>`
        SELECT ediflow_private.issue_qr_pass(
          ${passId}::uuid,
          ${input.visitId}::uuid,
          ${derived.tokenHash}::text,
          ${nonce}::text,
          ${derived.manualCodeHash}::text,
          ${input.validFrom}::timestamptz,
          ${input.validTo}::timestamptz
        ) AS id
      `;

      const insertedId = rows[0]?.id;
      if (insertedId) {
        const context = await this.deriveContext(
          tx,
          input.visitId,
        );

        // El camino operativo devuelve el receipt sin releer events.
        await this.audit.emit(tx, {
          actorKind: ActorKind.USER,
          actorPersonId: context.actorPersonId,
          orgId: context.orgId,
          buildingId: context.buildingId,
          unitId: context.unitId,
          entityType: 'qr_pass',
          entityId: insertedId,
          action: 'created',
          payload: {},
        });

        return {
          passId,
          qrToken: derived.qrToken,
          manualCode: derived.manualCode,
        };
      }
    }

    throw new QrPassEmissionConflictException();
  }

  private async deriveContext(
    tx: Prisma.TransactionClient,
    visitId: string,
  ): Promise<EmissionContext> {
    // current_account y la visita padre se leen dentro de la misma tx y bajo
    // el RLS de la app; no se acepta org, ámbito ni actor del llamador.
    const rows = await tx.$queryRaw<EmissionContextRow[]>`
      SELECT
        a.person_id AS actor_person_id,
        a.org_id AS org_id,
        v.building_id AS building_id,
        v.unit_id AS unit_id
      FROM ediflow_private.current_account() a
      INNER JOIN public.visits v
        ON v.org_id = a.org_id
       AND v.id = ${visitId}::uuid
    `;

    const row = rows[0];
    if (rows.length !== 1 || !row) {
      throw new Error('Contexto RLS de emisión no autorizado');
    }

    return {
      actorPersonId: row.actor_person_id,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
    };
  }
}
