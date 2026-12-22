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
  PersonCreateInput,
  PersonUpdateInput,
  PersonFilters,
} from '../models/person.model.js';

import {
  AuditService,
} from './audit.service.js';

import {
  RlsContextService,
} from './rls-context.service.js';

@Injectable()
export class PeopleService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthenticatedUser,
    filters: PersonFilters,
  ) {
    return this.rls.run(user, async (tx) => {
      if (filters.buildingId) {
        const building = await tx.building.findFirst({
          where: {
            id: filters.buildingId,
            orgId: user.orgId,
          },
        });

        if (!building) {
          throw new NotFoundException(
            'Edificio no encontrado',
          );
        }
      }

      const conditions: Prisma.PersonWhereInput[] = [];

      if (filters.q) {
        conditions.push({
          OR: [
            {
              fullName: {
                contains: filters.q,
                mode: 'insensitive',
              },
            },
            {
              email: {
                contains: filters.q,
                mode: 'insensitive',
              },
            },
            {
              phone: {
                contains: filters.q,
              },
            },
          ],
        });
      }

      if (filters.buildingId) {
        conditions.push({
          OR: [
            {
              memberships: {
                some: {
                  orgId: user.orgId,
                  buildingId: filters.buildingId,
                },
              },
            },
            {
              staff: {
                some: {
                  orgId: user.orgId,
                  buildingId: filters.buildingId,
                },
              },
            },
          ],
        });
      }

      const where: Prisma.PersonWhereInput = {
        orgId: user.orgId,
        AND: conditions,
      };

      const total = await tx.person.count({
        where,
      });

      const items = await tx.person.findMany({
        where,
        skip: filters.skip,
        take: filters.pageSize,
        orderBy: [
          { fullName: 'asc' },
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
      this.findPerson(tx, user, id),
    );
  }

  async create(
    user: AuthenticatedUser,
    input: PersonCreateInput,
  ) {
    return this.rls.run(user, async (tx) => {
      const person = await tx.person.create({
        data: {
          orgId: user.orgId,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          isActive: true,
        },
      });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'person',
        entityId: person.id,
        action: 'created',

        // No duplicar datos personales
        // innecesariamente en auditoria.

        payload: {
          isActive: person.isActive,
          hasEmail: person.email !== null,
          hasPhone: person.phone !== null,
        },
      });

      return person;
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    input: PersonUpdateInput,
  ) {
    if (
      id === user.personId &&
      input.isActive === false
    ) {
      throw new ConflictException(
        'No puede desactivar su propia identidad administrativa',
      );
    }

    return this.rls.run(user, async (tx) => {
      const previous = await this.findPerson(
        tx,
        user,
        id,
      );

      const fields = [
        'fullName',
        'email',
        'phone',
        'isActive',
      ] as const;

      const changedFields = fields.filter(
        (field) =>
          input[field] !== undefined &&
          input[field] !== previous[field],
      );

      if (changedFields.length === 0) {
        return previous;
      }

      const person = await tx.person.update({
        where: {
          id,
          orgId: user.orgId,
        },
        data: input,
      });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        actorKind: ActorKind.USER,
        actorPersonId: user.personId,
        entityType: 'person',
        entityId: person.id,
        action: 'updated',
        payload: {
          changedFields,
          previousIsActive: previous.isActive,
          isActive: person.isActive,
        },
      });

      return person;
    });
  }

  private async findPerson(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    id: string,
  ) {
    const person = await tx.person.findFirst({
      where: {
        id,
        orgId: user.orgId,
      },
    });

    if (!person) {
      throw new NotFoundException(
        'Persona no encontrada',
      );
    }

    return person;
  }
}
