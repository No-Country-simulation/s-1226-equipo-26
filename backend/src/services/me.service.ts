import { Inject, Injectable } from '@nestjs/common';

import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { RlsContextService } from './rls-context.service.js';

export interface MyUnitResponse {
  id: string;
  code: string;
  buildingId: string;
  buildingName: string;
  towerName: string | null;
}

@Injectable()
export class MeService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
  ) {}

  async listUnits(user: AuthenticatedUser): Promise<MyUnitResponse[]> {
    return this.rls.run(user, (tx) => {
      // RLS también muestra unidades por los roles admin y portería. Se exige el
      // acceso como residente, la misma regla que aplica POST /visits.
      return tx.$queryRaw<MyUnitResponse[]>`
        SELECT u.id,
               u.code,
               u.building_id AS "buildingId",
               b.name AS "buildingName",
               t.name AS "towerName"
        FROM public.units u
        JOIN public.buildings b
          ON b.id = u.building_id AND b.org_id = u.org_id
        LEFT JOIN public.towers t
          ON t.id = u.tower_id AND t.org_id = u.org_id
         AND t.building_id = u.building_id AND t.is_active
        WHERE u.org_id = ${user.orgId}::uuid
          AND ediflow_private.can_access_unit(
            u.org_id, u.building_id, u.id, 'resident'
          )
        ORDER BY b.name ASC, u.code ASC, u.id ASC
      `;
    });
  }
}
