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

import {
  readUuid,
} from '../models/core-validation.model.js';

import {
  parseStaffCreate,
  parseStaffList,
  parseStaffUpdate,
  parseShiftCreate,
  parseShiftList,
  parseShiftUpdate,
  validateShiftInterval,
} from '../models/staff.model.js';

import { AuditService } from './audit.service.js';
import { RlsContextService } from './rls-context.service.js';

@Injectable()
export class StaffService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  private async findStaff(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
  ) {
    const staff = await tx.staff.findFirst({
      where: {
        orgId,
        id,
      },
      include: {
        person: {
          select: {
            fullName: true,
          },
        },
      },
    });

    if (!staff) {
      throw new NotFoundException(
        'Asignación de personal no encontrada',
      );
    }

    return staff;
  }

  private toResponse(
    staff: Prisma.StaffGetPayload<{
      include: {
        person: {
          select: {
            fullName: true;
          };
        };
      };
    }>,
  ) {
    return {
      id: staff.id,
      orgId: staff.orgId,
      buildingId: staff.buildingId,
      personId: staff.personId,
      personName: staff.person.fullName,
      position: staff.position,
      isActive: staff.isActive,
    };
  }

  private async lockStaff(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM public.staff
      WHERE org_id = ${orgId}::uuid
        AND id = ${id}::uuid
      FOR UPDATE
    `;

    if (rows.length === 0) {
      throw new NotFoundException(
        'Asignación de personal no encontrada',
      );
    }
  }

  private async findBuilding(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
  ) {
    const building = await tx.building.findFirst({
      where: {
        orgId,
        id,
      },
    });

    if (!building) {
      throw new NotFoundException(
        'Edificio no encontrado',
      );
    }

    return building;
  }

  private async findPerson(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
  ) {
    const person = await tx.person.findFirst({
      where: {
        orgId,
        id,
      },
    });

    if (!person) {
      throw new NotFoundException(
        'Persona no encontrada',
      );
    }

    return person;
  }

  private async ensureActiveRelations(
    tx: Prisma.TransactionClient,
    orgId: string,
    buildingId: string,
    personId: string,
  ): Promise<void> {
    const building = await this.findBuilding(
      tx,
      orgId,
      buildingId,
    );

    const person = await this.findPerson(
      tx,
      orgId,
      personId,
    );

    if (!building.isActive || !person.isActive) {
      throw new ConflictException(
        'El edificio y la persona deben estar activos',
      );
    }
  }

  async list(
    user: AuthenticatedUser,
    query: unknown,
  ) {
    const {
      page,
      pageSize,
      q,
      buildingId,
    } = parseStaffList(query);

    return this.rls.run(user, async (tx) => {
      if (buildingId) {
        await this.findBuilding(
          tx,
          user.orgId,
          buildingId,
        );
      }

      const where: Prisma.StaffWhereInput = {
        orgId: user.orgId,
      };

      if (buildingId) {
        where.buildingId = buildingId;
      }

      if (q) {
        where.OR = [
          {
            position: {
              contains: q,
              mode: 'insensitive',
            },
          },
          {
            person: {
              fullName: {
                contains: q,
                mode: 'insensitive',
              },
            },
          },
        ];
      }

      const items = await tx.staff.findMany({
        where,

        include: {
          person: {
            select: {
              fullName: true,
            },
          },
        },

        orderBy: [
          { person: { fullName: 'asc' } },
          { id: 'asc' },
        ],

        skip: (page - 1) * pageSize,
        take: pageSize,
      });

      const total = await tx.staff.count({ where });

      return {
        items: items.map(
          (staff) => this.toResponse(staff),
        ),
        page,
        pageSize,
        total,
      };
    });
  }

  async get(
    user: AuthenticatedUser,
    rawId: string,
  ) {
    const id = readUuid(rawId, 'id');

    return this.rls.run(user, async (tx) => {
      const staff = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      return this.toResponse(staff);
    });
  }

  async create(
    user: AuthenticatedUser,
    body: unknown,
  ) {
    const data = parseStaffCreate(body);

    return this.rls.run(user, async (tx) => {
      await this.ensureActiveRelations(
        tx,
        user.orgId,
        data.buildingId,
        data.personId,
      );

      const id = randomUUID();

      const inserted = await tx.$queryRaw<
        { id: string }[]
      >`
        INSERT INTO public.staff (
          id,
          org_id,
          building_id,
          person_id,
          position,
          is_active
        )
        VALUES (
          ${id}::uuid,
          ${user.orgId}::uuid,
          ${data.buildingId}::uuid,
          ${data.personId}::uuid,
          ${data.position},
          true
        )
        ON CONFLICT DO NOTHING
        RETURNING id
      `;

      if (inserted.length === 0) {
        throw new ConflictException(
          'La persona ya tiene una asignación en este edificio',
        );
      }

      const staff = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: staff.buildingId,

        actorKind: ActorKind.USER,
        actorPersonId: user.personId,

        entityType: 'staff',
        entityId: staff.id,
        action: 'created',

        payload: {
          personId: staff.personId,
          position: staff.position,
          isActive: staff.isActive,
        },
      });

      return this.toResponse(staff);
    });
  }

  async update(
    user: AuthenticatedUser,
    rawId: string,
    body: unknown,
  ) {
    const id = readUuid(rawId, 'id');
    const data = parseStaffUpdate(body);

    return this.rls.run(user, async (tx) => {
      await this.lockStaff(
        tx,
        user.orgId,
        id,
      );

      const current = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      const position =
        data.position ?? current.position;

      const isActive =
        data.isActive ?? current.isActive;

      if (
        position === current.position &&
        isActive === current.isActive
      ) {
        return this.toResponse(current);
      }

      if (isActive && !current.isActive) {
        await this.ensureActiveRelations(
          tx,
          user.orgId,
          current.buildingId,
          current.personId,
        );
      }

      const staff = await tx.staff.update({
        where: { id },
        data: {
          position,
          isActive,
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
        buildingId: staff.buildingId,

        actorKind: ActorKind.USER,
        actorPersonId: user.personId,

        entityType: 'staff',
        entityId: staff.id,
        action: 'updated',

        payload: {
          before: {
            position: current.position,
            isActive: current.isActive,
          },
          after: {
            position: staff.position,
            isActive: staff.isActive,
          },
        },
      });

      return this.toResponse(staff);
    });
  }

  async listShifts(
    user: AuthenticatedUser,
    rawId: string,
    query: unknown,
  ) {
    const id = readUuid(rawId, 'id');

    const { page, pageSize } =
      parseShiftList(query);

    return this.rls.run(user, async (tx) => {
      const staff = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      const where: Prisma.ShiftWhereInput = {
        orgId: user.orgId,
        buildingId: staff.buildingId,
        staffId: staff.id,
      };

      const items = await tx.shift.findMany({
        where,

        orderBy: [
          { startsAt: 'desc' },
          { id: 'asc' },
        ],

        skip: (page - 1) * pageSize,
        take: pageSize,
      });

      const total = await tx.shift.count({ where });

      return {
        items,
        page,
        pageSize,
        total,
      };
    });
  }

  async createShift(
    user: AuthenticatedUser,
    rawId: string,
    body: unknown,
  ) {
    const id = readUuid(rawId, 'id');

    const data = parseShiftCreate(body);

    return this.rls.run(user, async (tx) => {
      await this.lockStaff(
        tx,
        user.orgId,
        id,
      );

      const staff = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      if (!staff.isActive) {
        throw new ConflictException(
          'La asignación de personal está inactiva',
        );
      }

      await this.ensureActiveRelations(
        tx,
        user.orgId,
        staff.buildingId,
        staff.personId,
      );

      const shift = await tx.shift.create({
        data: {
          id: randomUUID(),
          orgId: user.orgId,
          buildingId: staff.buildingId,
          staffId: staff.id,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
        },
      });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: shift.buildingId,

        actorKind: ActorKind.USER,
        actorPersonId: user.personId,

        entityType: 'shift',
        entityId: shift.id,
        action: 'created',

        payload: {
          staffId: shift.staffId,
          startsAt: shift.startsAt.toISOString(),
          endsAt: shift.endsAt.toISOString(),
        },
      });

      return shift;
    });
  }

  async updateShift(
    user: AuthenticatedUser,
    rawId: string,
    rawShiftId: string,
    body: unknown,
  ) {
    const id = readUuid(rawId, 'id');

    const shiftId = readUuid(
      rawShiftId,
      'shiftId',
    );

    const data = parseShiftUpdate(body);

    return this.rls.run(user, async (tx) => {
      await this.lockStaff(
        tx,
        user.orgId,
        id,
      );

      const staff = await this.findStaff(
        tx,
        user.orgId,
        id,
      );

      const current = await tx.shift.findFirst({
        where: {
          id: shiftId,
          orgId: user.orgId,
          buildingId: staff.buildingId,
          staffId: staff.id,
        },
      });

      if (!current) {
        throw new NotFoundException(
          'Turno no encontrado',
        );
      }

      const startsAt =
        data.startsAt ?? current.startsAt;

      const endsAt =
        data.endsAt ?? current.endsAt;

      validateShiftInterval(startsAt, endsAt);

      if (
        startsAt.getTime() ===
          current.startsAt.getTime() &&
        endsAt.getTime() ===
          current.endsAt.getTime()
      ) {
        return current;
      }

      const shift = await tx.shift.update({
        where: {
          id: shiftId,
        },

        data: {
          startsAt,
          endsAt,
        },
      });

      await this.audit.emit(tx, {
        orgId: user.orgId,
        buildingId: shift.buildingId,

        actorKind: ActorKind.USER,
        actorPersonId: user.personId,

        entityType: 'shift',
        entityId: shift.id,
        action: 'updated',

        payload: {
          before: {
            startsAt:
              current.startsAt.toISOString(),
            endsAt:
              current.endsAt.toISOString(),
          },
          after: {
            startsAt:
              shift.startsAt.toISOString(),
            endsAt:
              shift.endsAt.toISOString(),
          },
        },
      });

      return shift;
    });
  }
}
