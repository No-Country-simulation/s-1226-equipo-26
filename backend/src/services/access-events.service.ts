import { Inject, Injectable } from '@nestjs/common';

import { ActorKind } from '../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type {
  AccessEventResponse,
  CheckInInput,
  CheckInSuccess,
} from '../models/access-event.dto.js';
import type { QrPassRejection } from '../models/qr-pass.dto.js';

import { AuditService } from './audit.service.js';
import { QrPassService } from './qr-passes.service.js';
import { RlsContextService } from './rls-context.service.js';

export type CheckInResult = QrPassRejection | CheckInSuccess;

export type CheckOutRejection = {
  kind: 'rejected';
  reason: 'not_found' | 'no_active_shift';
};

export interface CheckOutSuccess {
  kind: 'checked_out';
  entry: AccessEventResponse;
  exit: AccessEventResponse;
}

export type CheckOutResult = CheckOutRejection | CheckOutSuccess;

type RegisterAccessEntryRow = {
  result: string | null;
  entry_id: string | null;
  occurred_at: Date | string | null;
};

type CloseAccessEntryRow = {
  result: string | null;
  reason: string | null;
  entry_id: string | null;
  exit_id: string | null;
};

type AccessEventRow = {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  pass_id: string;
  staff_id: string;
  direction: 'in' | 'out';
  occurred_at: Date | string;
  closed_at: Date | string | null;
};

function toIso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function toAccessEventResponse(row: AccessEventRow): AccessEventResponse {
  return {
    id: row.id,
    orgId: row.org_id,
    buildingId: row.building_id,
    unitId: row.unit_id,
    passId: row.pass_id,
    staffId: row.staff_id,
    direction: row.direction,
    occurredAt: toIso(row.occurred_at),
    closedAt: row.closed_at === null ? null : toIso(row.closed_at),
  };
}

@Injectable()
export class AccessEventsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
    @Inject(QrPassService)
    private readonly qrPasses: QrPassService,
    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async checkIn(
    actor: AuthenticatedUser,
    input: CheckInInput,
    requestId: string,
  ): Promise<CheckInResult> {
    return this.rls.run<CheckInResult>(actor, async (tx) => {
      const presentation =
        input.kind === 'qr'
          ? { kind: input.kind, qrToken: input.qrToken }
          : { kind: input.kind, manualCode: input.manualCode };
      const declaredScope = {
        buildingId: input.buildingId,
        unitId: input.unitId,
      };
      const result = await this.qrPasses.consume(
        tx,
        actor,
        presentation,
        declaredScope,
        requestId,
      );

      // El rechazo retorna normal: run confirma su auditoría qr_pass.
      if (result.kind === 'rejected') {
        return result;
      }

      const rows = await tx.$queryRaw<RegisterAccessEntryRow[]>`
        SELECT result, entry_id, occurred_at
        FROM ediflow_private.register_access_entry(${result.passId}::uuid)
      `;
      const registration = rows[0];
      if (rows.length !== 1 || !registration) {
        throw new Error('Register access entry: resultado ausente');
      }

      const entryId = registration.entry_id;
      const occurredAt = registration.occurred_at;
      if (registration.result !== 'registered' || !entryId || !occurredAt) {
        // Después de consumed ni siquiera un rechazo del writer confirma la tx.
        throw new Error('Register access entry: resultado no registrado');
      }

      await this.audit.emit(tx, {
        actorKind: ActorKind.USER,
        actorPersonId: result.actorPersonId,
        orgId: result.orgId,
        buildingId: result.buildingId,
        unitId: result.unitId,
        entityType: 'access',
        entityId: entryId,
        action: 'checked_in',
        payload: {},
      });

      return {
        kind: 'checked_in',
        entry: {
          id: entryId,
          orgId: result.orgId,
          buildingId: result.buildingId,
          unitId: result.unitId,
          passId: result.passId,
          staffId: result.validatedByStaffId,
          direction: 'in',
          occurredAt: toIso(occurredAt),
          closedAt: null,
        },
      };
    });
  }

  async checkOut(
    actor: AuthenticatedUser,
    normalizedId: string,
  ): Promise<CheckOutResult> {
    return this.rls.run<CheckOutResult>(actor, async (tx) => {
      const rows = await tx.$queryRaw<CloseAccessEntryRow[]>`
        SELECT result, reason, entry_id, exit_id
        FROM ediflow_private.close_access_entry(${normalizedId}::uuid)
      `;
      const close = rows[0];
      if (rows.length !== 1 || !close) {
        throw new Error('Close access entry: resultado ausente');
      }

      if (close.result === 'closed') {
        const entryId = close.entry_id;
        const exitId = close.exit_id;
        if (!entryId || !exitId) {
          throw new Error('Close access entry: resultado cerrado incompleto');
        }

        // Solo las filas ya escritas por close; no se releen pases ni visitas.
        const accessRows = await tx.$queryRaw<AccessEventRow[]>`
          SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
                 direction, occurred_at, closed_at
          FROM public.access_events
          WHERE id IN (${entryId}::uuid, ${exitId}::uuid)
        `;
        const entryRow = accessRows.find((row) => row.id === entryId);
        const exitRow = accessRows.find((row) => row.id === exitId);
        if (accessRows.length !== 2 || !entryRow || !exitRow) {
          // Si RLS oculta alguna fila, el error revierte close+out+visita.
          throw new Error(
            'Close access entry: entry/exit no visibles en la tx',
          );
        }

        const entry = toAccessEventResponse(entryRow);
        const exit = toAccessEventResponse(exitRow);
        await this.audit.emit(tx, {
          actorKind: ActorKind.USER,
          actorPersonId: actor.personId,
          orgId: exitRow.org_id,
          buildingId: exitRow.building_id,
          unitId: exitRow.unit_id,
          entityType: 'access',
          entityId: exitRow.id,
          action: 'checked_out',
          // T-45 deriva {entryId,visitId,passId} en SQL; la app no los aporta.
          payload: {},
        });

        return { kind: 'checked_out', entry, exit };
      }

      // Los rechazos no escriben y retornan normal para mapear fuera de run.
      if (
        close.result === 'rejected' &&
        (close.reason === 'not_found' || close.reason === 'no_active_shift')
      ) {
        return { kind: 'rejected', reason: close.reason };
      }

      throw new Error('Close access entry: resultado desconocido');
    });
  }
}
