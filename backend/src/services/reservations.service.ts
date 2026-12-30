import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import type {
  SpaceRulesConfig,
} from '../models/space-rules-config.model.js';

import {
  Prisma,
  type Reservation,
} from '../generated/prisma/client.js';

import {
  ReservationStatus,
} from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  AvailabilityInput,
  ReservationCreateInput,
  ReservationFilters,
  SpaceFilters,
} from '../models/reservation.model.js';

import {
  RlsContextService,
} from './rls-context.service.js';

import {
  validateReservationLimits,
  validateReservationWindow,
} from '../models/space-rules.model.js';

const statusNames = {
  [ReservationStatus.CONFIRMED]: 'confirmada',
  [ReservationStatus.CANCELLED]: 'cancelada',
  [ReservationStatus.COMPLETED]: 'completada',
} as const;

function serializeReservation(
  reservation: Reservation,
) {
  return {
    ...reservation,
    status: statusNames[reservation.status],
  };
}

function hasSqlState(
  error: unknown,
  state: string,
): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2010'
  ) {
    return false;
  }

  // Formato directo del error de Prisma.

  if (error.meta?.code === state) {
    return true;
  }

  // Formato utilizado por Prisma con el adaptador PostgreSQL.

  const adapterError =
    error.meta?.driverAdapterError;

  if (
    typeof adapterError !== 'object' ||
    adapterError === null ||
    !('cause' in adapterError)
  ) {
    return false;
  }

  const cause = adapterError.cause;

  if (
    typeof cause !== 'object' ||
    cause === null
  ) {
    return false;
  }

  return (
    ('originalCode' in cause &&
      cause.originalCode === state) ||

    ('code' in cause &&
      cause.code === state)
  );
}

@Injectable()
export class ReservationsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
  ) {}

  // ==========================================
  // LISTAR ESPACIOS
  // ==========================================

  async listSpaces(
    user: AuthenticatedUser,
    filters: SpaceFilters,
  ) {
    return this.rls.run(user, async (tx) => {
      const where: Prisma.SpaceWhereInput = {
        orgId: user.orgId,
        isActive: true,
        buildingId: filters.buildingId,
      };

      const total = await tx.space.count({
        where,
      });

      const items = await tx.space.findMany({
        where,
        skip: filters.skip,
        take: filters.pageSize,
        orderBy: [
          { name: 'asc' },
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

  // ==========================================
  // CONSULTAR REGLAS DEL ESPACIO - ED-211
  // ==========================================

  async getSpaceRules(
    user: AuthenticatedUser,
    spaceId: string,
  ): Promise<SpaceRulesConfig> {
    if (!user.roles.includes('admin')) {
      throw new ForbiddenException(
        'Solo administracion puede consultar la configuracion',
      );
    }

    return this.rls.run(user, async (tx) => {
      const rules = await tx.space.findFirst({
        where: {
          id: spaceId,
          orgId: user.orgId,
        },
        select: {
          capacity: true,
          openingMinute: true,
          closingMinute: true,
          maxDurationMinutes: true,
          minAdvanceMinutes: true,
          maxAdvanceMinutes: true,
        },
      });

      if (!rules) {
        throw new NotFoundException(
          'Espacio no encontrado o no accesible',
        );
      }

      return rules;
    });
  }

  // ==========================================
  // CONFIGURAR REGLAS DEL ESPACIO - ED-211
  // ==========================================

  async updateSpaceRules(
    user: AuthenticatedUser,
    spaceId: string,
    rules: SpaceRulesConfig,
  ): Promise<SpaceRulesConfig> {
    if (!user.roles.includes('admin')) {
      throw new ForbiddenException(
        'Solo administracion puede configurar espacios',
      );
    }

    try {
      return await this.rls.run(
        user,
        async (tx) => {
          const rows = await tx.$queryRaw<
            { rules: SpaceRulesConfig }[]
          >`
            SELECT
              ediflow_private.update_space_rules(
                ${user.orgId}::uuid,
                ${spaceId}::uuid,
                ${rules.capacity}::integer,
                ${rules.openingMinute}::integer,
                ${rules.closingMinute}::integer,
                ${rules.maxDurationMinutes}::integer,
                ${rules.minAdvanceMinutes}::integer,
                ${rules.maxAdvanceMinutes}::integer
              ) AS rules
          `;

          const result = rows[0]?.rules;

          if (!result) {
            throw new ServiceUnavailableException(
              'Configuracion de espacios no disponible',
            );
          }

          return result;
        },
      );
    } catch (error) {
      if (hasSqlState(error, 'P2001')) {
        throw new ServiceUnavailableException(
          'Auditoria de reglas no disponible',
        );
      }

      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Configuracion de espacio no autorizada',
        );
      }

      if (hasSqlState(error, 'P0002')) {
        throw new NotFoundException(
          'Espacio no encontrado o no accesible',
        );
      }

      if (
        hasSqlState(error, '23514') ||
        hasSqlState(error, '23502')
      ) {
        throw new BadRequestException(
          'Configuracion de reglas invalida',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // DISPONIBILIDAD SIN DATOS PRIVADOS
  // ==========================================

  async availability(
    user: AuthenticatedUser,
    spaceId: string,
    input: AvailabilityInput,
  ) {
    try {
      return await this.rls.run(
        user,
        async (tx) => {
          return tx.$queryRaw<
            {
              startsAt: Date;
              endsAt: Date;
            }[]
          >`
            SELECT
              starts_at AS "startsAt",
              ends_at AS "endsAt"

            FROM ediflow_private.list_space_availability(
              ${spaceId}::uuid,
              ${input.from}::timestamptz,
              ${input.to}::timestamptz
            )
          `;
        },
      );
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new NotFoundException(
          'Espacio no encontrado o no accesible',
        );
      }

      if (hasSqlState(error, '22023')) {
        throw new BadRequestException(
          'Intervalo de disponibilidad invalido',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // LISTAR RESERVAS
  // ==========================================

  async listReservations(
    user: AuthenticatedUser,
    filters: ReservationFilters,
  ) {
    return this.rls.run(user, async (tx) => {
      const where: Prisma.ReservationWhereInput = {
        orgId: user.orgId,
        buildingId: filters.buildingId,
        unitId: filters.unitId,
        spaceId: filters.spaceId,
        status: filters.status,

        ...(filters.from && filters.to
          ? {
              startsAt: {
                lt: filters.to,
              },
              endsAt: {
                gt: filters.from,
              },
            }
          : {}),
      };

      const total = await tx.reservation.count({
        where,
      });

      const reservations =
        await tx.reservation.findMany({
          where,
          skip: filters.skip,
          take: filters.pageSize,
          orderBy: [
            { startsAt: 'asc' },
            { id: 'asc' },
          ],
        });

      return {
        items: reservations.map(
          serializeReservation,
        ),
        total,
        page: filters.page,
        pageSize: filters.pageSize,
      };
    });
  }

  // ==========================================
  // CREAR RESERVA
  // ==========================================

  async create(
    user: AuthenticatedUser,
    input: ReservationCreateInput,
  ) {
    if (!user.roles.includes('resident')) {
      throw new ForbiddenException(
        'Solo residentes pueden crear reservas',
      );
    }

    try {
      return await this.rls.run(
        user,
        async (tx) => {
          const space = await tx.space.findFirst({
            where: {
              id: input.spaceId,
              orgId: user.orgId,
              isActive: true,
            },
          });

          if (!space) {
            throw new NotFoundException(
              'Espacio no encontrado o no accesible',
            );
          }

          const access = await tx.$queryRaw<
            {
              allowed: boolean;
              timeZone: string;
            }[]
          >`
            SELECT
              ediflow_private.can_access_unit(
                ${user.orgId}::uuid,
                ${space.buildingId}::uuid,
                ${input.unitId}::uuid,
                'resident'
              ) AS allowed,

              ediflow_private.local_timezone()
                AS "timeZone"
          `;

          const accessInfo = access[0];

          if (accessInfo?.allowed !== true) {
            throw new ForbiddenException(
              'Unidad no autorizada para reservar este espacio',
            );
          }

          const now = new Date();

          if (
            input.startsAt.getTime() <= now.getTime()
          ) {
            throw new BadRequestException(
              'La reserva debe comenzar en el futuro',
            );
          }

          // ED-211: validar las reglas vigentes del espacio.

          const violation =
            validateReservationLimits(
              space,
              input,
              now,
            ) ??
            validateReservationWindow(
              space,
              input,
              accessInfo.timeZone,
            );

          if (violation) {
            throw new BadRequestException(
              violation,
            );
          }

          // ED-211 incorporara aqui las reglas
          // configurables del espacio.

          const id = randomUUID();

          const rows = await tx.$queryRaw<
            { id: string }[]
          >`
            INSERT INTO public.reservations (
              id,
              org_id,
              building_id,
              unit_id,
              space_id,
              reserved_by_person_id,
              starts_at,
              ends_at,
              guest_count
            )
            VALUES (
              ${id}::uuid,
              ${user.orgId}::uuid,
              ${space.buildingId}::uuid,
              ${input.unitId}::uuid,
              ${space.id}::uuid,
              ${user.personId}::uuid,
              ${input.startsAt}::timestamptz,
              ${input.endsAt}::timestamptz,
              ${input.guestCount}::integer
            )
            ON CONFLICT ON CONSTRAINT
              reservations_no_overlap
            DO NOTHING
            RETURNING id
          `;

          if (rows.length === 0) {
            throw new ConflictException({
              code: 'RESERVATION_OVERLAP',
              message:
                'El espacio ya esta reservado en esa franja horaria',
            });
          }

          const reservation =
            await tx.reservation.findUniqueOrThrow({
              where: { id },
            });

          // ED-213: emitir evento dentro de esta
          // misma transaccion mediante el emisor
          // operacional compartido de ED-115.

          return serializeReservation(reservation);
        },
      );
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Creacion de reserva no autorizada',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // CANCELAR RESERVA
  // ==========================================

  async cancel(
    user: AuthenticatedUser,
    id: string,
  ) {
    if (
      !user.roles.includes('admin') &&
      !user.roles.includes('resident')
    ) {
      throw new ForbiddenException(
        'Cancelacion no autorizada',
      );
    }

    try {
      return await this.rls.run(
        user,
        async (tx) => {
          const reservation =
            await tx.reservation.findFirst({
              where: {
                id,
                orgId: user.orgId,
              },
            });

          if (!reservation) {
            throw new NotFoundException(
              'Reserva no encontrada',
            );
          }

          if (
            !user.roles.includes('admin') &&
            reservation.reservedByPersonId !==
              user.personId
          ) {
            throw new ForbiddenException(
              'Solo el creador o el administrador pueden cancelar la reserva',
            );
          }

          if (
            reservation.status !==
            ReservationStatus.CONFIRMED
          ) {
            throw new ConflictException({
              code: 'INVALID_RESERVATION_STATUS',
              message:
                'Solo se pueden cancelar reservas confirmadas',
            });
          }

          const rows = await tx.$queryRaw<
            { id: string }[]
          >`
            UPDATE public.reservations

            SET status = 'cancelada'

            WHERE id = ${id}::uuid
              AND org_id = ${user.orgId}::uuid
              AND status = 'confirmada'

            RETURNING id
          `;

          if (rows.length === 0) {
            throw new ConflictException({
              code: 'RESERVATION_NOT_CANCELLED',
              message:
                'La reserva ya no se encuentra disponible para cancelar',
            });
          }

          const cancelled =
            await tx.reservation.findUniqueOrThrow({
              where: { id },
            });

          // ED-213: emitir evento de cancelacion
          // dentro de esta misma transaccion.

          return serializeReservation(cancelled);
        },
      );
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Cancelacion no autorizada',
        );
      }

      throw error;
    }
  }
}
