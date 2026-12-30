import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { AccessEventResponse } from '../models/access-event.dto.js';

import type { AuthenticatedUser } from '../models/auth-user.model.js';
import {
  toVisitResponse,
  type VisitResponse,
  type VisitStatusResponse,
} from '../models/visit-created.dto.js';
import { RlsContextService } from './rls-context.service.js';

export type TodayVisitsResult =
  { kind: 'ok'; visits: VisitResponse[] } | { kind: 'forbidden' };

export interface PorteriaBoard {
  buildingId: string;
  expected: VisitResponse[];
  inside: { entry: AccessEventResponse; visitorName: string }[];
  expectedCount: number;
  insideCount: number;
}

type CanAccessBuildingRow = {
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

@Injectable()
export class PorteriaService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
  ) {}

  /**
   * Precache de visitas del día local para portería (R-ACC-13 · P1-8).
   *
   * Dentro de `RlsContextService.run`:
   * 1. Valida `ediflow_private.can_access_building(orgId, buildingId, 'porter')`.
   *    Si es `false` → `{ kind: 'forbidden' }` (403 uniforme: edificio inexistente,
   *    de otra org, sin turno vigente o turno vencido; sin oráculo de existencia).
   * 2. Si es `true`, consulta las visitas del edificio que se superponen al día
   *    local (`valid_from < upper(local_day_range()) AND valid_to > lower(...)`),
   *    orden `valid_from ASC, id ASC`, mapeadas con `toVisitResponse`.
   *
   * Cero escrituras. Sin QR, código manual, nonce ni hashes en la respuesta.
   * No reutiliza `SessionService.resolve()` ni `RlsIdentityService.resolveSession`.
   */
  async getTodayVisits(
    user: AuthenticatedUser,
    buildingId: string,
  ): Promise<TodayVisitsResult> {
    return this.rls.run<TodayVisitsResult>(user, async (tx) => {
      const accessRows = await tx.$queryRaw<CanAccessBuildingRow[]>`
        SELECT ediflow_private.can_access_building(
          ${user.orgId}::uuid,
          ${buildingId}::uuid,
          ${'porter'}::text
        ) AS allowed
      `;

      const allowed = accessRows[0]?.allowed === true;
      if (!allowed) {
        return { kind: 'forbidden' };
      }

      const visits = await this.readTodayVisits(tx, buildingId);
      return { kind: 'ok', visits };
    });
  }

  async getBoard(
    user: AuthenticatedUser,
    buildingId: string,
  ): Promise<{ kind: 'ok'; board: PorteriaBoard } | { kind: 'forbidden' }> {
    return this.rls.run(user, async (tx) => {
      const access = await tx.$queryRaw<CanAccessBuildingRow[]>`
        SELECT ediflow_private.can_access_building(
          ${user.orgId}::uuid, ${buildingId}::uuid, ${'porter'}::text
        ) AS allowed
      `;
      if (access[0]?.allowed !== true) return { kind: 'forbidden' };

      const visits = await this.readTodayVisits(tx, buildingId);
      // No filtro de día ni de vigencia: un ingreso de ayer sigue abierto hoy.
      const entries = await tx.accessEvent.findMany({
        where: {
          orgId: user.orgId,
          buildingId,
          direction: 'IN',
          closedAt: null,
        },
        select: {
          id: true,
          orgId: true,
          buildingId: true,
          unitId: true,
          passId: true,
          staffId: true,
          occurredAt: true,
          pass: { select: { visit: { select: { visitorName: true } } } },
        },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      });
      const inside = entries.map((entry) => ({
        visitorName: entry.pass.visit.visitorName,
        entry: {
          id: entry.id,
          orgId: entry.orgId,
          buildingId: entry.buildingId,
          unitId: entry.unitId,
          passId: entry.passId,
          staffId: entry.staffId,
          direction: 'in' as const,
          occurredAt: entry.occurredAt.toISOString(),
          closedAt: null,
        },
      }));
      const expected = visits.filter((visit) => visit.status === 'programada');
      return {
        kind: 'ok',
        board: {
          buildingId,
          expected,
          inside,
          expectedCount: expected.length,
          insideCount: inside.length,
        },
      };
    });
  }

  private async readTodayVisits(
    tx: Prisma.TransactionClient,
    buildingId: string,
  ) {
    const visitRows = await tx.$queryRaw<VisitRow[]>`
        SELECT id, org_id, building_id, unit_id, authorized_by_person_id,
               visitor_name, reason, valid_from, valid_to, recurrence, status
        FROM public.visits
        WHERE building_id = ${buildingId}::uuid
          AND valid_from < upper(ediflow_private.local_day_range())
          AND valid_to > lower(ediflow_private.local_day_range())
        ORDER BY valid_from ASC, id ASC
      `;

    const visits = visitRows.map((row) =>
      toVisitResponse({
        id: row.id,
        orgId: row.org_id,
        buildingId: row.building_id,
        unitId: row.unit_id,
        authorizedByPersonId: row.authorized_by_person_id,
        visitorName: row.visitor_name,
        reason: row.reason,
        validFrom: row.valid_from,
        validTo: row.valid_to,
        recurrence: row.recurrence as VisitResponse['recurrence'],
        status: row.status as VisitStatusResponse,
      }),
    );

    return visits;
  }
}
