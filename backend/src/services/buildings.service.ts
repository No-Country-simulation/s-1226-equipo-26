import { randomUUID } from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';

import { ActorKind } from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  BuildingCreateInput,
  BuildingUpdateInput,
  BuildingResponse,
  TowerResponse,
} from '../models/building.model.js';

import type {
  Pagination,
} from '../models/core-validation.model.js';

import { AuditService } from './audit.service.js';
import { RlsContextService } from './rls-context.service.js';

@Injectable()
export class BuildingsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthenticatedUser,
    pagination: Pagination,
  ) {
    return this.rls.run(user, async (tx) => {
      const where: Prisma.BuildingWhereInput = {
        orgId: user.orgId,

        ...(pagination.q
          ? {
              OR: [
                {
                  name: {
                    contains: pagination.q,
                    mode: 'insensitive',
                  },
                },
                {
                  address: {
                    contains: pagination.q,
                    mode: 'insensitive',
                  },
                },
              ],
            }
          : {}),
      };

      const total = await tx.building.count({
        where,
      });

      const items = await tx.building.findMany({
        where,
        skip: pagination.skip,
        take: pagination.pageSize,
        orderBy: [
          { name: 'asc' },
          { id: 'asc' },
        ],
      });

      return {
        items,
        total,
        page: pagination.page,
        pageSize: pagination.pageSize,
      };
    });
  }

  async get(
    user: AuthenticatedUser,
    id: string,
  ) {
    return this.rls.run(user, (tx) =>
      this.findBuilding(tx, user, id),
    );
  }

  async create(
    user: AuthenticatedUser,
    input: BuildingCreateInput,
  ) {
    return this.rls.run(user, async (tx) => {
      const id = randomUUID();

      // No escribir is_active.
      // PostgreSQL utiliza su valor predeterminado.

      const rows = await tx.$queryRaw<
        BuildingResponse[]
      >`
        INSERT INTO public.buildings (
          id, org_id, name, address
        )
        VALUES (
          ${id}::uuid,
          ${user.orgId}::uuid,
          ${input.name},
          ${input.address}
        )
        ON CONFLICT (org_id, name)
        DO NOTHING
        RETURNING
          id,
          org_id AS "orgId",
          name,
          address,
          is_active AS "isActive"
      `;

      const building = rows[0];

      if (!building) {
        throw new ConflictException(
          'Ya existe un edificio con ese nombre',
        );
      }

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: building.id,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'building',
        entityId: building.id,
        action: 'created',
        payload: {
          name: building.name,
          address: building.address,
        },
      });

      for (const name of input.towers) {
        await this.insertTower(
          tx,
          user,
          building.id,
          name,
        );
      }

      return building;
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    input: BuildingUpdateInput,
  ) {
    try {
      return await this.rls.run(
        user,
        async (tx) => {

          const previous = await this.findBuilding(
            tx,
            user,
            id,
          );

          if (
            (input.name === undefined ||
              input.name === previous.name) &&
            (input.address === undefined ||
              input.address === previous.address)
          ) {
            return previous;
          }

          const building = await tx.building.update({
            where: {
              id,
              orgId: user.orgId,
            },
            data: input,
          });

          await this.audit.emit(tx, {
            orgId: user.orgId,
            buildingId: building.id,
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            entityType: 'building',
            entityId: building.id,
            action: 'updated',
            payload: {
              name: building.name,
              address: building.address,
            },
          });

          return building;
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
            'Ya existe un edificio con ese nombre',
          );
        }

        if (error.code === 'P2025') {
          throw new NotFoundException(
            'Edificio no encontrado',
          );
        }
      }

      throw error;
    }
  }

  async listTowers(
    user: AuthenticatedUser,
    buildingId: string,
  ) {
    return this.rls.run(user, async (tx) => {
      await this.findBuilding(
        tx,
        user,
        buildingId,
      );

      return tx.tower.findMany({
        where: {
          orgId: user.orgId,
          buildingId,
        },
        select: {
          id: true,
          buildingId: true,
          name: true,
          isActive: true,
        },
        orderBy: [
          { name: 'asc' },
          { id: 'asc' },
        ],
      });
    });
  }

  async createTower(
    user: AuthenticatedUser,
    buildingId: string,
    name: string,
  ) {
    return this.rls.run(user, async (tx) => {
      const building = await this.findBuilding(
        tx,
        user,
        buildingId,
      );

      if (!building.isActive) {
        throw new ConflictException(
          'El edificio no esta activo',
        );
      }

      return this.insertTower(
        tx,
        user,
        buildingId,
        name,
      );
    });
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

  private async insertTower(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    buildingId: string,
    name: string,
  ): Promise<TowerResponse> {
    const id = randomUUID();

    const rows = await tx.$queryRaw<
      TowerResponse[]
    >`
      INSERT INTO public.towers (
        id, org_id, building_id, name
      )
      VALUES (
        ${id}::uuid,
        ${user.orgId}::uuid,
        ${buildingId}::uuid,
        ${name}
      )
      ON CONFLICT (building_id, name)
      DO NOTHING
      RETURNING
        id,
        building_id AS "buildingId",
        name,
        is_active AS "isActive"
    `;

    const tower = rows[0];

    if (!tower) {
      throw new ConflictException(
        'Ya existe una torre con ese nombre',
      );
    }

    await this.audit.emit(tx, {
      orgId: user.orgId,
      buildingId,
      actorKind: ActorKind.USER,
      actorPersonId: user.personId,
      entityType: 'tower',
      entityId: tower.id,
      action: 'created',
      payload: {
        name: tower.name,
      },
    });

    return tower;
  }
}
