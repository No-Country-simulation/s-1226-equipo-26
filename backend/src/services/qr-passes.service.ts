import { Buffer } from 'node:buffer';
import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';

import type {
  Prisma,
} from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type {
  QrPassConsumeResult,
  QrPassDeclaredScope,
  QrPassPresentation,
  QrPassRejection,
  QrPassRejectionReason,
  QrPassValidationResult,
} from '../models/qr-pass.dto.js';
import {
  toPassResponse,
  type PassPresentation,
  type PassStatusResponse,
} from '../models/visit-created.dto.js';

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

export type QrPassNotCurrentReason =
  | 'used'
  | 'revoked'
  | 'expired'
  | 'not_yet_valid';

export type ReconsultQrPassResult =
  | { kind: 'no_visible' }
  | { kind: 'no_vigente'; reason: QrPassNotCurrentReason }
  | { kind: 'vigente'; presentation: PassPresentation };

type ReconsultRow = {
  result: 'no_visible' | 'no_vigente' | 'vigente';
  reason: QrPassNotCurrentReason | null;
  pass_id: string | null;
  org_id: string | null;
  building_id: string | null;
  unit_id: string | null;
  visit_id: string | null;
  valid_from: Date | string | null;
  valid_to: Date | string | null;
  used_at: Date | string | null;
  status: string | null;
  nonce: string | null;
};

type InspectionRow = {
  result: 'found' | 'rejected';
  reason: 'not_found' | 'no_active_shift' | null;
  pass_id: string | null;
  org_id: string | null;
  building_id: string | null;
  unit_id: string | null;
  visit_id: string | null;
  actor_person_id: string | null;
  valid_from: Date | string | null;
  valid_to: Date | string | null;
  used_at: Date | string | null;
  used_by_staff_id: string | null;
  status: string | null;
  evaluated_at: Date | string | null;
};

type ConsumeRow = {
  pass_id: string | null;
  org_id: string | null;
  building_id: string | null;
  unit_id: string | null;
  visit_id: string | null;
  actor_person_id: string | null;
  used_at: Date | string | null;
  used_by_staff_id: string | null;
};

export const MAX_EMIT_ATTEMPTS = 5;

const QR_TOKEN_PATTERN =
  /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function epoch(value: Date | string): number {
  return asDate(value).getTime();
}

// Material interno para persistir; nunca forma parte del DTO público.
export interface DerivedQrPassMaterial {
  qrToken: string;
  manualCode: string;
  tokenHash: string;
  manualCodeHash: string;
}

function deriveManualCodeHash(
  qrSecret: string,
  manualCode: string,
): string {
  return createHmac('sha256', qrSecret)
    .update(`manual-lookup-v1\0${manualCode}`, 'utf8')
    .digest('hex');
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
  const manualCodeHash = deriveManualCodeHash(qrSecret, manualCode);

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
  private readonly logger = new Logger(QrPassService.name);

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

  async consume(
    tx: Prisma.TransactionClient,
    _actor: AuthenticatedUser,
    presentation: QrPassPresentation,
    declaredScope: QrPassDeclaredScope,
    requestId: string,
  ): Promise<QrPassConsumeResult> {
    const validation = await this.present(
      tx,
      presentation,
      declaredScope,
      requestId,
      true,
    );
    if (validation.kind === 'rejected') {
      return validation;
    }

    const rows = await tx.$queryRaw<ConsumeRow[]>`
      SELECT
        pass_id, org_id, building_id, unit_id, visit_id,
        actor_person_id, used_at, used_by_staff_id
      FROM ediflow_private.consume_qr_pass(
        ${validation.passId}::uuid,
        ${declaredScope.buildingId}::uuid,
        ${declaredScope.unitId}::uuid
      )
    `;

    if (rows.length === 0) {
      const rejection = await this.present(
        tx,
        presentation,
        declaredScope,
        requestId,
        true,
      );
      if (rejection.kind === 'rejected') {
        return rejection;
      }
      throw new Error('Consumo QR: update condicional sin fila');
    }

    const row = rows[0];
    if (
      rows.length !== 1 ||
      !row ||
      !row.pass_id ||
      !row.org_id ||
      !row.building_id ||
      !row.unit_id ||
      !row.visit_id ||
      !row.actor_person_id ||
      !row.used_at ||
      !row.used_by_staff_id
    ) {
      throw new Error('Consumo QR: resultado incompleto');
    }

    await this.audit.emit(tx, {
      actorKind: ActorKind.USER,
      actorPersonId: row.actor_person_id,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
      entityType: 'qr_pass',
      entityId: row.pass_id,
      action: 'used',
      payload: {},
    });

    return {
      kind: 'consumed',
      requestId,
      passId: row.pass_id,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
      visitId: row.visit_id,
      actorPersonId: row.actor_person_id,
      usedAt: asDate(row.used_at),
      validatedByStaffId: row.used_by_staff_id,
    };
  }

  // actor forma parte del contrato ED-116, pero no autoriza: la identidad real
  // se deriva exclusivamente de current_account() dentro de la tx.
  async validate(
    tx: Prisma.TransactionClient,
    _actor: AuthenticatedUser,
    presentation: QrPassPresentation,
    declaredScope: QrPassDeclaredScope,
    requestId: string,
  ): Promise<QrPassValidationResult> {
    return this.present(
      tx,
      presentation,
      declaredScope,
      requestId,
      false,
    );
  }

  private async present(
    tx: Prisma.TransactionClient,
    presentation: QrPassPresentation,
    declaredScope: QrPassDeclaredScope,
    requestId: string,
    lock: boolean,
  ): Promise<QrPassValidationResult> {
    if (presentation.kind === 'manual') {
      if (!/^[0-9]{6}$/.test(presentation.manualCode)) {
        return this.rejectIrreconocible('malformed', requestId);
      }
      return this.inspect(
        tx,
        'manual',
        deriveManualCodeHash(this.qrSecret, presentation.manualCode),
        declaredScope,
        requestId,
        lock,
      );
    }

    const match = QR_TOKEN_PATTERN.exec(presentation.qrToken);
    if (!match) {
      return this.rejectIrreconocible('malformed', requestId);
    }

    const [, passId, nonce, signature] = match;
    if (
      Buffer.from(nonce, 'base64url').toString('base64url') !== nonce ||
      Buffer.from(signature, 'base64url').toString('base64url') !== signature
    ) {
      return this.rejectIrreconocible('malformed', requestId);
    }

    const derived = deriveQrPassMaterial(this.qrSecret, passId, nonce);
    const expected = Buffer.from(derived.qrToken, 'utf8');
    const received = Buffer.from(presentation.qrToken, 'utf8');
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      return this.rejectIrreconocible('tampered', requestId);
    }

    return this.inspect(
      tx,
      'qr',
      derived.tokenHash,
      declaredScope,
      requestId,
      lock,
    );
  }

  private async inspect(
    tx: Prisma.TransactionClient,
    lookupKind: 'qr' | 'manual',
    lookupHash: string,
    declaredScope: QrPassDeclaredScope,
    requestId: string,
    lock: boolean,
  ): Promise<QrPassValidationResult> {
    const rows = await tx.$queryRaw<InspectionRow[]>`
      SELECT
        result, reason, pass_id, org_id, building_id, unit_id, visit_id,
        actor_person_id, valid_from, valid_to, used_at, used_by_staff_id,
        status, evaluated_at
      FROM ediflow_private.inspect_qr_pass(
        ${lookupKind}::text,
        ${lookupHash}::text,
        ${declaredScope.buildingId}::uuid,
        ${declaredScope.unitId}::uuid,
        ${lock}
      )
    `;
    const row = rows[0];
    if (rows.length !== 1 || !row) {
      throw new Error('Validación QR: la inspección no devolvió un resultado');
    }
    if (row.result === 'rejected') {
      // Sin pase identificado no hay hecho de dominio: solo traza técnica con
      // el requestId del llamador y la categoría (RNF-25).
      return this.rejectIrreconocible(
        row.reason ?? 'not_found',
        requestId,
      );
    }
    if (
      !row.pass_id ||
      !row.org_id ||
      !row.building_id ||
      !row.unit_id ||
      !row.visit_id ||
      !row.actor_person_id ||
      !row.valid_from ||
      !row.valid_to ||
      !row.status ||
      !row.evaluated_at
    ) {
      throw new Error('Validación QR: fila encontrada incompleta');
    }

    if (row.building_id !== declaredScope.buildingId) {
      return this.rejectIdentified(
        tx,
        row,
        'building_mismatch',
        declaredScope,
        requestId,
      );
    }
    if (row.unit_id !== declaredScope.unitId) {
      return this.rejectIdentified(
        tx,
        row,
        'unit_mismatch',
        declaredScope,
        requestId,
      );
    }
    if (row.status === 'usado' || row.used_at) {
      if (!row.used_at) {
        throw new Error('Validación QR: pase usado sin used_at');
      }
      return this.rejectIdentified(
        tx,
        row,
        'used',
        declaredScope,
        requestId,
        {
          usedAt: asDate(row.used_at),
          ...(row.used_by_staff_id
            ? { validatedByStaffId: row.used_by_staff_id }
            : {}),
        },
      );
    }
    if (row.status === 'revocado') {
      return this.rejectIdentified(
        tx,
        row,
        'revoked',
        declaredScope,
        requestId,
      );
    }
    if (
      row.status === 'vencido' ||
      epoch(row.valid_to) <= epoch(row.evaluated_at)
    ) {
      return this.rejectIdentified(
        tx,
        row,
        'expired',
        declaredScope,
        requestId,
      );
    }
    if (epoch(row.valid_from) > epoch(row.evaluated_at)) {
      return this.rejectIdentified(
        tx,
        row,
        'not_yet_valid',
        declaredScope,
        requestId,
      );
    }

    return {
      kind: 'valid',
      requestId,
      passId: row.pass_id,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
      visitId: row.visit_id,
      actorPersonId: row.actor_person_id,
    };
  }

  async reconsultar(
    tx: Prisma.TransactionClient,
    visitId: string,
    passId: string,
  ): Promise<ReconsultQrPassResult> {
    const rows = await tx.$queryRaw<ReconsultRow[]>`
      SELECT
        result, reason, pass_id, org_id, building_id, unit_id, visit_id,
        valid_from, valid_to, used_at, status, nonce
      FROM ediflow_private.reconsult_qr_pass(
        ${visitId}::uuid,
        ${passId}::uuid
      )
    `;
    const row = rows[0];
    if (rows.length !== 1 || !row) {
      throw new Error('Reconsulta QR: la función no devolvió un resultado');
    }
    if (row.result === 'no_visible') {
      return { kind: 'no_visible' };
    }
    if (row.result === 'no_vigente') {
      if (!row.reason) {
        throw new Error('Reconsulta QR: motivo no vigente ausente');
      }
      return { kind: 'no_vigente', reason: row.reason };
    }

    if (
      !row.pass_id ||
      !row.org_id ||
      !row.building_id ||
      !row.unit_id ||
      !row.visit_id ||
      !row.valid_from ||
      !row.valid_to ||
      !row.status ||
      !row.nonce
    ) {
      throw new Error('Reconsulta QR: resultado vigente incompleto');
    }
    const derived = deriveQrPassMaterial(
      this.qrSecret,
      row.pass_id,
      row.nonce,
    );
    return {
      kind: 'vigente',
      presentation: {
        pass: toPassResponse({
          id: row.pass_id,
          orgId: row.org_id,
          buildingId: row.building_id,
          unitId: row.unit_id,
          visitId: row.visit_id,
          validFrom: row.valid_from,
          validTo: row.valid_to,
          usedAt: row.used_at,
          status: row.status as PassStatusResponse,
        }),
        qrToken: derived.qrToken,
        manualCode: derived.manualCode,
      },
    };
  }

  // Rechazo que identifica el pase: evento de dominio en la misma tx, con el
  // ámbito real del pase y el declarado por portería (R-ACC-09, RN-18).
  private async rejectIdentified(
    tx: Prisma.TransactionClient,
    row: InspectionRow,
    reason: QrPassRejectionReason,
    declaredScope: QrPassDeclaredScope,
    requestId: string,
    extra: Pick<QrPassRejection, 'usedAt' | 'validatedByStaffId'> = {},
  ): Promise<QrPassRejection> {
    await this.audit.emit(tx, {
      actorKind: ActorKind.USER,
      actorPersonId: row.actor_person_id as string,
      orgId: row.org_id as string,
      buildingId: row.building_id as string,
      unitId: row.unit_id as string,
      entityType: 'qr_pass',
      entityId: row.pass_id as string,
      action: 'rejected',
      payload: { reason },
      declaredBuildingId: declaredScope.buildingId,
      declaredUnitId: declaredScope.unitId,
    });
    return { kind: 'rejected', reason, requestId, ...extra };
  }

  // Lo irreconocible no genera evento de dominio ni revela datos del pase:
  // solo requestId y categoría en el registro técnico (RNF-25).
  private rejectIrreconocible(
    reason: QrPassRejectionReason,
    requestId: string,
  ): QrPassRejection {
    this.logger.warn(
      `qr_pass rechazo irreconocible requestId=${requestId} categoria=${reason}`,
    );
    return { kind: 'rejected', reason, requestId };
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
