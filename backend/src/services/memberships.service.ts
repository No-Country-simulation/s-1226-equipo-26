import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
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
  MembershipRole,
} from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  Pagination,
} from '../models/core-validation.model.js';

import {
  formatDateOnly,
  type MembershipCreateInput,
  type MembershipUpdateInput,
} from '../models/membership.model.js';

import {
  AuditService,
} from './audit.service.js';

import {
  RlsContextService,
} from './rls-context.service.js';

@Injectable()
export class MembershipsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthenticatedUser,
    unitId: string,
    pagination: Pagination,
  ) {
    return this.rls.run(user, async (tx) => {
      await this.findUnit(
        tx,
        user,
        unitId,
      );

      const where = {
        orgId: user.orgId,
        unitId,
      };

      const total =
        await tx.unitMembership.count({
          where,
        });

      const memberships =
        await tx.unitMembership.findMany({
          where,
          include: {
            person: {
              select: {
                fullName: true,
              },
            },
          },
          skip: pagination.skip,
          take: pagination.pageSize,
          orderBy: [
            { validFrom: 'desc' },
            { id: 'asc' },
          ],
        });

      return {
        items: memberships.map(
          (membership) =>
            this.toResponse(membership),
        ),
        total,
        page: pagination.page,
        pageSize: pagination.pageSize,
      };
    });
  }

  async create(
    user: AuthenticatedUser,
    unitId: string,
    input: MembershipCreateInput,
  ) {
    return this.rls.run(user, async (tx) => {
      await this.lockUnit(
        tx,
        user,
        unitId,
      );

      const unit = await this.findUnit(
        tx,
        user,
        unitId,
      );

      if (
        !unit.isActive ||
        !unit.building.isActive
      ) {
        throw new ConflictException(
          'La unidad o el edificio no estan activos',
        );
      }

      const person = await tx.person.findFirst({
        where: {
          id: input.personId,
          orgId: user.orgId,
        },
      });

      if (!person) {
        throw new NotFoundException(
          'Persona no encontrada',
        );
      }

      if (!person.isActive) {
        throw new ConflictException(
          'La persona no esta activa',
        );
      }

      // Intervalos [inicio, fin).
      // Evitar superposiciones de la persona
      // en la misma unidad, incluso entre roles.

      const overlap =
        await tx.unitMembership.findFirst({
          where: {
            orgId: user.orgId,
            unitId,
            personId: input.personId,

            ...(input.validTo
              ? {
                  validFrom: {
                    lt: input.validTo,
                  },
                }
              : {}),

            OR: [
              { validTo: null },
              {
                validTo: {
                  gt: input.validFrom,
                },
              },
            ],
          },
          select: {
            id: true,
          },
        });

      if (overlap) {
        throw new ConflictException(
          'Existe una membresía superpuesta.',
        );
      }

      const id = randomUUID();

      // PostgreSQL conserva la proteccion
      // adicional de exclusion de intervalos.

      const rows = await tx.$queryRaw<
        { id: string }[]
      >`
        INSERT INTO public.unit_memberships (
          id,
          org_id,
          building_id,
          unit_id,
          person_id,
          role,
          valid_from,
          valid_to
        )
        VALUES (
          ${id}::uuid,
          ${user.orgId}::uuid,
          ${unit.buildingId}::uuid,
          ${unit.id}::uuid,
          ${input.personId}::uuid,
          ${input.role}::public.membership_role,
          ${formatDateOnly(input.validFrom)}::date,
          ${
            input.validTo
              ? formatDateOnly(input.validTo)
              : null
          }::date
        )
        ON CONFLICT DO NOTHING
        RETURNING id
      `;

      if (!rows[0]) {
        throw new ConflictException(
          'Existe un conflicto de membresias',
        );
      }

      const membership =
        await tx.unitMembership.findUniqueOrThrow({
          where: { id },
          include: {
            person: {
              select: {
                fullName: true,
              },
            },
          },
        });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: unit.buildingId,
        unitId: unit.id,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'unit_membership',
        entityId: membership.id,
        action: 'created',
        payload: {
          personId: membership.personId,
          role: input.role,
          validFrom: formatDateOnly(
            membership.validFrom,
          ),
          validTo: membership.validTo
            ? formatDateOnly(membership.validTo)
            : null,
        },
      });

      return this.toResponse(membership);
    });
  }

  async update(
    user: AuthenticatedUser,
    unitId: string,
    membershipId: string,
    input: MembershipUpdateInput,
  ) {
    return this.rls.run(user, async (tx) => {
      await this.lockUnit(
        tx,
        user,
        unitId,
      );

      const previous =
        await tx.unitMembership.findFirst({
          where: {
            id: membershipId,
            unitId,
            orgId: user.orgId,
          },
          include: {
            person: {
              select: {
                fullName: true,
              },
            },
          },
        });

      if (!previous) {
        throw new NotFoundException(
          'Membresia no encontrada',
        );
      }

      const validFrom = input.validFrom ?? previous.validFrom;
      const validTo = input.validTo === undefined ? previous.validTo : input.validTo;

      if (validTo !== null && validTo <= validFrom) {
        throw new BadRequestException(
          'validTo debe ser posterior a validFrom',
        );
      }

      if (
        validFrom.getTime() === previous.validFrom.getTime() &&
        validTo?.getTime() === previous.validTo?.getTime()
      ) {
        return this.toResponse(previous);
      }

      // Los intervalos son [inicio, fin); se excluye la fila editada.
      const overlap = await tx.unitMembership.findFirst({
        where: {
          orgId: user.orgId,
          unitId,
          personId: previous.personId,
          id: { not: membershipId },
          ...(validTo ? { validFrom: { lt: validTo } } : {}),
          OR: [
            { validTo: null },
            { validTo: { gt: validFrom } },
          ],
        },
        select: { id: true },
      });

      if (overlap) {
        throw new ConflictException(
          'La vigencia se superpone con otra membresia',
        );
      }

      const membership =
        await tx.unitMembership.update({
          where: {
            id: membershipId,
            unitId,
            orgId: user.orgId,
          },
          data: {
            validFrom,
            validTo,
          },
          include: {
            person: {
              select: {
                fullName: true,
              },
            },
          },
        });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: membership.buildingId,
        unitId: membership.unitId,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'unit_membership',
        entityId: membership.id,
        action: 'updated',
        payload: {
          previousValidFrom: formatDateOnly(previous.validFrom),
          validFrom: formatDateOnly(validFrom),
          previousValidTo: previous.validTo
            ? formatDateOnly(previous.validTo)
            : null,

          validTo: validTo ? formatDateOnly(validTo) : null,
        },
      });

      return this.toResponse(membership);
    });
  }

  private async lockUnit(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    unitId: string,
  ): Promise<void> {
    // Serializar escrituras de membresias
    // de una misma unidad.

    const rows = await tx.$queryRaw<
      { id: string }[]
    >`
      SELECT id
      FROM public.units
      WHERE id = ${unitId}::uuid
        AND org_id = ${user.orgId}::uuid
      FOR UPDATE
    `;

    if (!rows[0]) {
      throw new NotFoundException(
        'Unidad no encontrada',
      );
    }
  }

  private async findUnit(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    unitId: string,
  ) {
    const unit = await tx.unit.findFirst({
      where: {
        id: unitId,
        orgId: user.orgId,
      },
      select: {
        id: true,
        buildingId: true,
        isActive: true,
        building: {
          select: {
            isActive: true,
          },
        },
      },
    });

    if (!unit) {
      throw new NotFoundException(
        'Unidad no encontrada',
      );
    }

    return unit;
  }

  private toResponse(
    membership: {
      id: string;
      orgId: string;
      buildingId: string;
      unitId: string;
      personId: string;
      person: {
        fullName: string;
      };
      role: MembershipRole;
      validFrom: Date;
      validTo: Date | null;
    },
  ) {
    return {
      id: membership.id,
      orgId: membership.orgId,
      buildingId: membership.buildingId,
      unitId: membership.unitId,
      personId: membership.personId,
      personName: membership.person.fullName,

      role:
        membership.role === MembershipRole.OWNER
          ? 'owner'
          : 'tenant',

      validFrom: formatDateOnly(
        membership.validFrom,
      ),

      validTo: membership.validTo
        ? formatDateOnly(membership.validTo)
        : null,
    };
  }
}
