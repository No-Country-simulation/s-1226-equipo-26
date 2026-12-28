import { randomUUID } from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type {
  Prisma,
} from '../generated/prisma/client.js';

import {
  ActorKind,
} from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  UnitCreateInput,
  UnitUpdateInput,
  UnitFilters,
  UnitResponse,
} from '../models/unit.model.js';

import {
  AuditService,
} from './audit.service.js';

import {
  RlsContextService,
} from './rls-context.service.js';

@Injectable()
export class UnitsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthenticatedUser,
    filters: UnitFilters,
  ) {
    return this.rls.run(user, async (tx) => {
      if (filters.buildingId) {
        await this.findBuilding(
          tx,
          user,
          filters.buildingId,
        );
      }

      const where: Prisma.UnitWhereInput = {
        orgId: user.orgId,

        ...(filters.buildingId
          ? { buildingId: filters.buildingId }
          : {}),

        ...(filters.q
          ? {
              OR: [
                {
                  code: {
                    contains: filters.q,
                    mode: 'insensitive',
                  },
                },
                {
                  memberships: {
                    some: {
                      orgId: user.orgId,
                      person: {
                        orgId: user.orgId,
                        fullName: {
                          contains: filters.q,
                          mode: 'insensitive',
                        },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      };

      const total = await tx.unit.count({
        where,
      });

      const items = await tx.unit.findMany({
        where,
        skip: filters.skip,
        take: filters.pageSize,
        orderBy: [
          { buildingId: 'asc' },
          { code: 'asc' },
          { id: 'asc' },
        ],
      });

      return {
        items,
        total,
        page: filters.page,
        pageSize: filters.pageSize,
      };
    });
  }

  async get(
    user: AuthenticatedUser,
    id: string,
  ) {
    return this.rls.run(user, (tx) =>
      this.findUnit(tx, user, id),
    );
  }

  async create(
    user: AuthenticatedUser,
    input: UnitCreateInput,
  ) {
    return this.rls.run(user, async (tx) => {
      const building = await this.findBuilding(
        tx,
        user,
        input.buildingId,
      );

      if (!building.isActive) {
        throw new ConflictException(
          'El edificio no esta activo',
        );
      }

      if (input.towerId !== null) {
        const tower = await tx.tower.findFirst({
          where: {
            id: input.towerId,
            orgId: user.orgId,
          },
        });

        if (!tower) {
          throw new NotFoundException(
            'Torre no encontrada',
          );
        }

        if (tower.buildingId !== building.id) {
          throw new ConflictException(
            'La torre no pertenece al edificio',
          );
        }

        if (!tower.isActive) {
          throw new ConflictException(
            'La torre no esta activa',
          );
        }
      }

      const id = randomUUID();

      // El codigo es unico dentro del edificio, con o sin torre.

      const rows = await tx.$queryRaw<
        UnitResponse[]
      >`
        INSERT INTO public.units (
          id,
          org_id,
          building_id,
          tower_id,
          code
        )
        VALUES (
          ${id}::uuid,
          ${user.orgId}::uuid,
          ${input.buildingId}::uuid,
          ${input.towerId}::uuid,
          ${input.code}
        )
        ON CONFLICT DO NOTHING
        RETURNING
          id,
          org_id AS "orgId",
          building_id AS "buildingId",
          tower_id AS "towerId",
          code,
          is_active AS "isActive"
      `;

      const unit = rows[0];

      if (!unit) {
        throw new ConflictException(
          'Ya existe una unidad con ese codigo en el edificio',
        );
      }

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: unit.buildingId,
        unitId: unit.id,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'unit',
        entityId: unit.id,
        action: 'created',
        payload: {
          code: unit.code,
          towerId: unit.towerId,
          isActive: unit.isActive,
        },
      });

      return unit;
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    input: UnitUpdateInput,
  ) {
    try {
      return await this.rls.run(
        user,
        async (tx) => {

          const previous = await this.findUnit(
            tx,
            user,
            id,
          );

          if (
            (input.code === undefined ||
              input.code === previous.code) &&
            (input.isActive === undefined ||
              input.isActive === previous.isActive)
          ) {
            return previous;
          }

          const unit = await tx.unit.update({
            where: {
              id,
              orgId: user.orgId,
            },
            data: input,
          });

          await this.audit.emit(tx, {
            orgId: user.orgId,
            buildingId: unit.buildingId,
            unitId: unit.id,
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            entityType: 'unit',
            entityId: unit.id,
            action: 'updated',
            payload: {
              previous: {
                code: previous.code,
                isActive: previous.isActive,
              },
              current: {
                code: unit.code,
                isActive: unit.isActive,
              },
            },
          });

          return unit;
        },
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error
      ) {
        if (error.code === 'P2002') {
          throw new ConflictException(
            'Ya existe una unidad con ese codigo en el edificio',
          );
        }

        if (error.code === 'P2025') {
          throw new NotFoundException(
            'Unidad no encontrada',
          );
        }
      }

      throw error;
    }
  }

  private async findBuilding(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    id: string,
  ) {
    const building = await tx.building.findFirst({
      where: {
        id,
        orgId: user.orgId,
      },
    });

    if (!building) {
      throw new NotFoundException(
        'Edificio no encontrado',
      );
    }

    return building;
  }

  private async findUnit(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    id: string,
  ) {
    const unit = await tx.unit.findFirst({
      where: {
        id,
        orgId: user.orgId,
      },
    });

    if (!unit) {
      throw new NotFoundException(
        'Unidad no encontrada',
      );
    }

    return unit;
  }
}
