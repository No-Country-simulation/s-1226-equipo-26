import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import {
  canonicalRecurrence,
  toPassResponse,
  toVisitResponse,
  type CanonicalRecurrence,
  type Page,
  type PassResponse,
  type PassStatusResponse,
  type VisitCreatedItem,
  type VisitResponse,
  type VisitStatusResponse,
} from '../models/visit-created.dto.js';
import type {
  PageQuery,
  ParsedVisitCreate,
  VisitListQuery,
  VisitOccurrence,
} from '../models/visit.dto.js';
import { AuditService } from './audit.service.js';
import {
  QrPassService,
  type ReconsultQrPassResult,
} from './qr-passes.service.js';
import { RlsContextService } from './rls-context.service.js';

export type CreateVisitsResult =
  | { kind: 'created'; items: VisitCreatedItem[] }
  | { kind: 'forbidden' };

export type CancelVisitResult =
  | { kind: 'cancelled'; visit: VisitResponse }
  | { kind: 'forbidden' }
  | { kind: 'not_visible' }
  | { kind: 'conflict'; reason: 'terminal' | 'used_pass' };

type AccountRow = {
  person_id: string;
  org_id: string;
};

type UnitRow = {
  id: string;
  org_id: string;
  building_id: string;
  allowed: boolean;
};

type VisitRow = {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  authorized_by_person_id: string;
  visitor_name: string;
  reason: string;
  valid_from: Date | string;
  valid_to: Date | string;
  recurrence: unknown;
  status: string;
};

type PassRow = {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  visit_id: string;
  valid_from: Date | string;
  valid_to: Date | string;
  used_at: Date | string | null;
  status: string;
};

type VisitScope = {
  actorPersonId: string;
  orgId: string;
  buildingId: string;
  unitId: string;
};

type CancelScopeRow = VisitRow & {
  actor_person_id: string;
  is_admin: boolean;
  is_creator: boolean;
};

function mapVisitRow(row: VisitRow): VisitResponse {
  return toVisitResponse({
    id: row.id,
    orgId: row.org_id,
    buildingId: row.building_id,
    unitId: row.unit_id,
    authorizedByPersonId: row.authorized_by_person_id,
    visitorName: row.visitor_name,
    reason: row.reason,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    recurrence: row.recurrence as CanonicalRecurrence | null,
    status: row.status as VisitStatusResponse,
  });
}

function mapPassRow(row: PassRow): PassResponse {
  return toPassResponse({
    id: row.id,
    orgId: row.org_id,
    buildingId: row.building_id,
    unitId: row.unit_id,
    visitId: row.visit_id,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    usedAt: row.used_at,
    status: row.status as PassStatusResponse,
  });
}

@Injectable()
export class VisitsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
    @Inject(QrPassService)
    private readonly qrPasses: QrPassService,
    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async create(
    user: AuthenticatedUser,
    input: ParsedVisitCreate,
  ): Promise<CreateVisitsResult> {
    // Una sola transacción para el precheck, todas las occurrencias, sus
    // eventos y la emisión QR. Ningún error de creación se captura aquí.
    return this.rls.run<CreateVisitsResult>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      async (tx) => {
        const scope = await this.findAuthorizedScope(
          tx,
          user.orgId,
          input.unitId,
        );
        if (!scope) {
          return { kind: 'forbidden' };
        }

        const items: VisitCreatedItem[] = [];
        for (const occurrence of input.occurrences) {
          items.push(
            await this.createOccurrence(tx, scope, input, occurrence),
          );
        }
        return { kind: 'created', items };
      },
    );
  }

  async list(
    user: AuthenticatedUser,
    query: VisitListQuery,
  ): Promise<Page<VisitResponse>> {
    return this.rls.run<Page<VisitResponse>>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      async (tx) => {
        const unitId = query.unitId ?? null;
        const offset = (query.page - 1) * query.pageSize;
        const totals = await tx.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total
          FROM public.visits v
          INNER JOIN ediflow_private.current_account() a
            ON a.org_id = v.org_id
           AND a.person_id = v.authorized_by_person_id
           AND 'resident' = ANY(a.app_roles)
          WHERE ediflow_private.can_access_unit(
            v.org_id, v.building_id, v.unit_id, 'resident'
          )
            AND (${unitId}::uuid IS NULL OR v.unit_id = ${unitId}::uuid)
        `;
        const rows = await tx.$queryRaw<VisitRow[]>`
          SELECT
            v.id, v.org_id, v.building_id, v.unit_id,
            v.authorized_by_person_id, v.visitor_name, v.reason,
            v.valid_from, v.valid_to, v.recurrence, v.status
          FROM public.visits v
          INNER JOIN ediflow_private.current_account() a
            ON a.org_id = v.org_id
           AND a.person_id = v.authorized_by_person_id
           AND 'resident' = ANY(a.app_roles)
          WHERE ediflow_private.can_access_unit(
            v.org_id, v.building_id, v.unit_id, 'resident'
          )
            AND (${unitId}::uuid IS NULL OR v.unit_id = ${unitId}::uuid)
          ORDER BY v.valid_from ASC, v.id ASC
          LIMIT ${query.pageSize}::bigint OFFSET ${offset}::bigint
        `;
        return {
          items: rows.map(mapVisitRow),
          page: query.page,
          pageSize: query.pageSize,
          total: totals[0]?.total ?? 0,
        };
      },
    );
  }

  async getById(
    user: AuthenticatedUser,
    visitId: string,
  ): Promise<VisitResponse | null> {
    return this.rls.run<VisitResponse | null>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      async (tx) => {
        const row = await this.findOwnVisit(tx, visitId);
        return row ? mapVisitRow(row) : null;
      },
    );
  }

  async listPasses(
    user: AuthenticatedUser,
    visitId: string,
    query: PageQuery,
  ): Promise<Page<PassResponse> | null> {
    return this.rls.run<Page<PassResponse> | null>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      async (tx) => {
        const parent = await this.findOwnVisit(tx, visitId);
        if (!parent) {
          return null;
        }

        const offset = (query.page - 1) * query.pageSize;
        const totals = await tx.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total
          FROM public.qr_passes p
          INNER JOIN public.visits v
            ON v.id = p.visit_id
           AND v.org_id = p.org_id
           AND v.building_id = p.building_id
           AND v.unit_id = p.unit_id
          INNER JOIN ediflow_private.current_account() a
            ON a.org_id = v.org_id
           AND a.person_id = v.authorized_by_person_id
           AND 'resident' = ANY(a.app_roles)
          WHERE p.visit_id = ${visitId}::uuid
            AND ediflow_private.can_access_unit(
              p.org_id, p.building_id, p.unit_id, 'resident'
            )
        `;
        const rows = await tx.$queryRaw<PassRow[]>`
          SELECT
            p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
            p.valid_from, p.valid_to, p.used_at, p.status
          FROM public.qr_passes p
          INNER JOIN public.visits v
            ON v.id = p.visit_id
           AND v.org_id = p.org_id
           AND v.building_id = p.building_id
           AND v.unit_id = p.unit_id
          INNER JOIN ediflow_private.current_account() a
            ON a.org_id = v.org_id
           AND a.person_id = v.authorized_by_person_id
           AND 'resident' = ANY(a.app_roles)
          WHERE p.visit_id = ${visitId}::uuid
            AND ediflow_private.can_access_unit(
              p.org_id, p.building_id, p.unit_id, 'resident'
            )
          ORDER BY p.valid_from ASC, p.id ASC
          LIMIT ${query.pageSize}::bigint OFFSET ${offset}::bigint
        `;
        return {
          items: rows.map(mapPassRow),
          page: query.page,
          pageSize: query.pageSize,
          total: totals[0]?.total ?? 0,
        };
      },
    );
  }

  async reconsultPass(
    user: AuthenticatedUser,
    visitId: string,
    passId: string,
  ): Promise<ReconsultQrPassResult> {
    return this.rls.run<ReconsultQrPassResult>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      (tx) => this.qrPasses.reconsultar(tx, visitId, passId),
    );
  }

  // Cancelar es el único camino de revocación (RN-31): el UPDATE dispara la
  // cascada controlada y aquí se emiten los eventos de lo que quedó revocado.
  async cancel(
    user: AuthenticatedUser,
    visitId: string,
  ): Promise<CancelVisitResult> {
    return this.rls.run<CancelVisitResult>(
      {
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      },
      async (tx) => {
        const scopeRows = await tx.$queryRaw<CancelScopeRow[]>`
          SELECT
            v.id, v.org_id, v.building_id, v.unit_id,
            v.authorized_by_person_id, v.visitor_name, v.reason,
            v.valid_from, v.valid_to, v.recurrence, v.status,
            a.person_id AS actor_person_id,
            ediflow_private.has_org_role(v.org_id, 'admin') AS is_admin,
            (
              a.person_id = v.authorized_by_person_id
              AND ediflow_private.can_access_unit(
                v.org_id, v.building_id, v.unit_id, 'resident'
              )
            ) AS is_creator
          FROM public.visits v
          INNER JOIN ediflow_private.current_account() a
            ON a.org_id = v.org_id
          WHERE v.id = ${visitId}::uuid
        `;
        const scope = scopeRows[0];
        if (scopeRows.length !== 1 || !scope) {
          return { kind: 'not_visible' };
        }
        if (!scope.is_admin && !scope.is_creator) {
          return { kind: 'forbidden' };
        }

        // Mismo orden de bloqueos que el consumo: visita padre primero.
        // $executeRaw porque la función retorna void, no deserializable.
        await tx.$executeRaw`
          SELECT ediflow_private.lock_qr_visit(
            ${scope.org_id}::uuid,
            ${visitId}::uuid
          )
        `;

        const currentRows = await tx.$queryRaw<
          { status: string; used: boolean }[]
        >`
          SELECT
            v.status,
            EXISTS (
              SELECT 1
              FROM public.qr_passes q
              WHERE q.visit_id = v.id
                AND q.status = 'usado'
            ) AS used
          FROM public.visits v
          WHERE v.id = ${visitId}::uuid
        `;
        const current = currentRows[0];
        if (currentRows.length !== 1 || !current) {
          return { kind: 'not_visible' };
        }
        if (current.status !== 'programada') {
          return { kind: 'conflict', reason: 'terminal' };
        }
        if (current.used) {
          return { kind: 'conflict', reason: 'used_pass' };
        }

        const rows = await tx.$queryRaw<VisitRow[]>`
          UPDATE public.visits
          SET status = 'cancelada'
          WHERE id = ${visitId}::uuid
          RETURNING
            id, org_id, building_id, unit_id, authorized_by_person_id,
            visitor_name, reason, valid_from, valid_to, recurrence, status
        `;
        const row = rows[0];
        if (rows.length !== 1 || !row || row.status !== 'cancelada') {
          throw new Error('Cancelación de visita no devolvió la fila');
        }

        // La cascada ya revocó los emitidos en esta misma tx: se emite un
        // evento por cada pase revocado, con su ámbito real.
        const revoked = await tx.$queryRaw<
          {
            id: string;
            org_id: string;
            building_id: string;
            unit_id: string;
          }[]
        >`
          SELECT id, org_id, building_id, unit_id
          FROM public.qr_passes
          WHERE visit_id = ${visitId}::uuid
            AND status = 'revocado'
          ORDER BY id
        `;

        await this.audit.emit(tx, {
          actorKind: ActorKind.USER,
          actorPersonId: scope.actor_person_id,
          orgId: row.org_id,
          buildingId: row.building_id,
          unitId: row.unit_id,
          entityType: 'visit',
          entityId: row.id,
          action: 'cancelled',
          payload: {},
        });
        for (const pass of revoked) {
          await this.audit.emit(tx, {
            actorKind: ActorKind.USER,
            actorPersonId: scope.actor_person_id,
            orgId: pass.org_id,
            buildingId: pass.building_id,
            unitId: pass.unit_id,
            entityType: 'qr_pass',
            entityId: pass.id,
            action: 'revoked',
            payload: {},
          });
        }

        return { kind: 'cancelled', visit: mapVisitRow(row) };
      },
    );
  }

  private async createOccurrence(
    tx: Prisma.TransactionClient,
    scope: VisitScope,
    input: ParsedVisitCreate,
    occurrence: VisitOccurrence,
  ): Promise<VisitCreatedItem> {
    const recurrence =
      input.kind === 'recurrente'
        ? canonicalRecurrence(occurrence)
        : null;
    const recurrenceJson =
      recurrence === null ? null : JSON.stringify(recurrence);
    const visitId = randomUUID();

    const rows = await tx.$queryRaw<VisitRow[]>`
      INSERT INTO public.visits (
        id,
        org_id,
        building_id,
        unit_id,
        authorized_by_person_id,
        visitor_name,
        reason,
        valid_from,
        valid_to,
        recurrence,
        status
      ) VALUES (
        ${visitId}::uuid,
        ${scope.orgId}::uuid,
        ${scope.buildingId}::uuid,
        ${scope.unitId}::uuid,
        ${scope.actorPersonId}::uuid,
        ${input.visitorName},
        ${input.reason},
        ${occurrence.validFrom}::timestamptz,
        ${occurrence.validTo}::timestamptz,
        ${recurrenceJson}::jsonb,
        'programada'
      )
      RETURNING
        id,
        org_id,
        building_id,
        unit_id,
        authorized_by_person_id,
        visitor_name,
        reason,
        valid_from,
        valid_to,
        recurrence,
        status
    `;
    const row = rows[0];
    if (!row) {
      throw new Error('INSERT de visita no devolvió la fila insertada');
    }

    await this.audit.emit(tx, {
      actorKind: ActorKind.USER,
      actorPersonId: scope.actorPersonId,
      orgId: scope.orgId,
      buildingId: scope.buildingId,
      unitId: scope.unitId,
      entityType: 'visit',
      entityId: row.id,
      action: 'created',
      payload: {},
    });

    // QrPassService ya emite qr_pass:created en esta misma tx; no se duplica.
    const material = await this.qrPasses.emitir(tx, {
      visitId: row.id,
      validFrom: occurrence.passWindow.validFrom,
      validTo: occurrence.passWindow.validTo,
    });

    const visit = toVisitResponse({
      id: row.id,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
      authorizedByPersonId: row.authorized_by_person_id,
      visitorName: row.visitor_name,
      reason: row.reason,
      validFrom: row.valid_from,
      validTo: row.valid_to,
      recurrence: row.recurrence as CanonicalRecurrence | null,
      status: row.status as VisitStatusResponse,
    });
    const pass = toPassResponse({
      id: material.passId,
      orgId: row.org_id,
      buildingId: row.building_id,
      unitId: row.unit_id,
      visitId: row.id,
      validFrom: occurrence.passWindow.validFrom,
      validTo: occurrence.passWindow.validTo,
      usedAt: null,
      status: 'emitido',
    });

    return {
      visit,
      presentation: {
        pass,
        qrToken: material.qrToken,
        manualCode: material.manualCode,
      },
    };
  }

  private async findOwnVisit(
    tx: Prisma.TransactionClient,
    visitId: string,
  ): Promise<VisitRow | null> {
    const rows = await tx.$queryRaw<VisitRow[]>`
      SELECT
        v.id, v.org_id, v.building_id, v.unit_id,
        v.authorized_by_person_id, v.visitor_name, v.reason,
        v.valid_from, v.valid_to, v.recurrence, v.status
      FROM public.visits v
      INNER JOIN ediflow_private.current_account() a
        ON a.org_id = v.org_id
       AND a.person_id = v.authorized_by_person_id
       AND 'resident' = ANY(a.app_roles)
      WHERE v.id = ${visitId}::uuid
        AND ediflow_private.can_access_unit(
          v.org_id, v.building_id, v.unit_id, 'resident'
        )
    `;
    return rows[0] ?? null;
  }

  private async findAuthorizedScope(
    tx: Prisma.TransactionClient,
    identityOrgId: string,
    unitId: string,
  ): Promise<VisitScope | null> {
    const accounts = await tx.$queryRaw<AccountRow[]>`
      SELECT person_id, org_id
      FROM ediflow_private.current_account()
    `;
    const account = accounts[0];
    if (
      accounts.length !== 1 ||
      !account ||
      account.org_id !== identityOrgId
    ) {
      return null;
    }

    // RLS oculta unidades inexistentes/invisibles. can_access_unit aplica la
    // membresía real con local_today() y valid_to exclusivo; no se usa UTC ni
    // current_date ni se confía en un building/person del body.
    const units = await tx.$queryRaw<UnitRow[]>`
      SELECT
        u.id,
        u.org_id,
        u.building_id,
        ediflow_private.can_access_unit(
          u.org_id,
          u.building_id,
          u.id,
          'resident'
        ) AS allowed
      FROM public.units u
      WHERE u.id = ${unitId}::uuid
        AND u.org_id = ${account.org_id}::uuid
    `;
    const unit = units[0];
    if (
      units.length !== 1 ||
      !unit ||
      unit.org_id !== account.org_id ||
      unit.allowed !== true
    ) {
      return null;
    }

    return {
      actorPersonId: account.person_id,
      orgId: account.org_id,
      buildingId: unit.building_id,
      unitId: unit.id,
    };
  }
}
