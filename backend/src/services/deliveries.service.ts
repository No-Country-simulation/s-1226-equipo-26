import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';

import {
  DeliveryStatus,
  PickupMethod,
} from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  DeliveryFilters,
} from '../models/delivery.model.js';

import {
  RlsContextService,
} from './rls-context.service.js';

import {
  loadDeliveryCodeSecret,
} from '../config/delivery-code.config.js';

import {
  DeliveryCodeService,
} from './delivery-code.service.js';

// Seleccion explicita de columnas autorizadas.
// Nunca consultar hashes ni contadores de intentos.

const deliverySelect = {
  id: true,
  orgId: true,
  buildingId: true,
  unitId: true,
  receivedByStaffId: true,
  pickedUpByStaffId: true,
  pickedUpByPersonId: true,
  pickedUpByPersonName: true,
  type: true,
  description: true,
  carrier: true,
  trackingNumber: true,
  status: true,
  receivedAt: true,
  notifiedAt: true,
  pickedUpAt: true,
  pickupMethod: true,

  unit: {
    select: {
      code: true,
    },
  },
} satisfies Prisma.DeliverySelect;

type DeliveryRow = Prisma.DeliveryGetPayload<{
  select: typeof deliverySelect;
}>;

const statusNames = {
  [DeliveryStatus.RECEIVED]: 'recibido',
  [DeliveryStatus.NOTIFIED]: 'notificado',
  [DeliveryStatus.PICKED_UP]: 'retirado',
} as const;

const pickupMethodNames = {
  [PickupMethod.CODE]: 'code',
  [PickupMethod.SIGNATURE]: 'signature',
} as const;

function serializeDelivery(delivery: DeliveryRow) {
  const { unit, ...data } = delivery;

  return {
    ...data,
    unitCode: unit?.code ?? null,
    status: statusNames[delivery.status],
    pickupMethod:
      delivery.pickupMethod === null
        ? null
        : pickupMethodNames[delivery.pickupMethod],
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

  if (error.meta?.code === state) {
    return true;
  }

  const adapterError = error.meta?.driverAdapterError;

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
export class DeliveriesService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
  ) {}

  // ==========================================
  // LISTAR ENTREGAS
  // ==========================================

  async list(
    user: AuthenticatedUser,
    filters: DeliveryFilters,
  ) {
    return this.rls.run(user, async (tx) => {
      const where: Prisma.DeliveryWhereInput = {
        orgId: user.orgId,
        buildingId: filters.buildingId,
        unitId: filters.unitId,
        status: filters.status,
      };

      if (filters.view === 'pending') {
        where.status = {
          in: [
            DeliveryStatus.RECEIVED,
            DeliveryStatus.NOTIFIED,
          ],
        };
      }

      if (filters.view === 'picked_up_today') {
        const windows = await tx.$queryRaw<
          {
            startsAt: Date;
            endsAt: Date;
          }[]
        >`
          SELECT
            (
              (
                CURRENT_TIMESTAMP
                AT TIME ZONE 'America/Argentina/Buenos_Aires'
              )::date::timestamp
              AT TIME ZONE 'America/Argentina/Buenos_Aires'
            ) AS "startsAt",

            (
              (
                (
                  CURRENT_TIMESTAMP
                  AT TIME ZONE 'America/Argentina/Buenos_Aires'
                )::date + 1
              )::timestamp
              AT TIME ZONE 'America/Argentina/Buenos_Aires'
            ) AS "endsAt"
        `;

        const window = windows[0];

        if (!window) {
          throw new Error(
            'No se pudo determinar el dia local',
          );
        }

        where.status = DeliveryStatus.PICKED_UP;

        where.pickedUpAt = {
          gte: window.startsAt,
          lt: window.endsAt,
        };
      }

      const total = await tx.delivery.count({
        where,
      });

      const deliveries = await tx.delivery.findMany({
        where,
        select: deliverySelect,
        skip: filters.skip,
        take: filters.pageSize,

        orderBy:
          filters.view === 'picked_up_today'
            ? [
                { pickedUpAt: 'desc' },
                { id: 'asc' },
              ]
            : [
                { receivedAt: 'desc' },
                { id: 'asc' },
              ],
      });

      return {
        items: deliveries.map(serializeDelivery),
        total,
        page: filters.page,
        pageSize: filters.pageSize,
      };
    });
  }

  // ==========================================
  // CONSULTAR UNA ENTREGA
  // ==========================================

  async get(
    user: AuthenticatedUser,
    id: string,
  ) {
    return this.rls.run(user, async (tx) => {
      const delivery = await tx.delivery.findFirst({
        where: {
          id,
          orgId: user.orgId,
        },

        select: deliverySelect,
      });

      if (!delivery) {
        throw new NotFoundException(
          'Entrega no encontrada o no accesible',
        );
      }

      return serializeDelivery(delivery);
    });
  }

  // ==========================================
  // PERSONAS AUTORIZADAS PARA RETIRAR
  // ==========================================

  async pickupEligible(
    user: AuthenticatedUser,
    id: string,
  ) {
    if (!user.roles.includes('porter')) {
      throw new ForbiddenException(
        'Solo porteria puede consultar personas para retirar',
      );
    }

    try {
      return await this.rls.run(user, async (tx) => {
        const items = await tx.$queryRaw<
          {
            personId: string;
            fullName: string;
          }[]
        >`
          SELECT
            person_id AS "personId",
            full_name AS "fullName"

          FROM ediflow_private.list_delivery_pickup_eligible(
            ${id}::uuid
          )

          ORDER BY full_name, person_id
        `;

        return { items };
      });
    } catch (error) {
      if (
        hasSqlState(error, '42501') ||
        hasSqlState(error, '55000')
      ) {
        throw new NotFoundException(
          'Entrega no disponible para retiro',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // CONSULTAR CODIGO DE RETIRO
  // ==========================================

  async pickupCode(
    user: AuthenticatedUser,
    id: string,
  ) {
    if (!user.roles.includes('resident')) {
      throw new ForbiddenException(
        'Solo los residentes pueden consultar el codigo',
      );
    }

    const codes = this.getCodeService();

    const pickupCode = codes.deriveCode(id);

    const proof = codes.proofForCode(
      id,
      pickupCode,
    );

    return this.rls.run(user, async (tx) => {
      const rows = await tx.$queryRaw<
        { allowed: boolean }[]
      >`
        SELECT
          ediflow_private.matches_delivery_pickup_proof(
            ${id}::uuid,
            ${proof}
          ) AS allowed
      `;

      if (rows[0]?.allowed !== true) {
        throw new NotFoundException(
          'Codigo de retiro no disponible',
        );
      }

      return {
        pickupCode,
      };
    });
  }

  private getCodeService(): DeliveryCodeService {
    try {
      return new DeliveryCodeService(
        loadDeliveryCodeSecret(),
      );
    } catch {
      throw new ServiceUnavailableException(
        'Servicio de codigo de retiro no disponible',
      );
    }
  }
}
