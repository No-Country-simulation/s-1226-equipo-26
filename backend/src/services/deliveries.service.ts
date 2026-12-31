import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import { Prisma } from '../generated/prisma/client.js';

import {
  DeliveryStatus,
  PickupMethod,
  AttachmentKind,
} from '../generated/prisma/enums.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  DeliveryFilters,
  DeliveryCreateInput,
  DeliveryAssignInput,
  DeliveryPickupCodeInput,
  DeliveryPickupSignatureInput,
} from '../models/delivery.model.js';

import {
  DeliveryOperationalAuditService,
  type DeliveryAuditAction,
} from './delivery-operational-audit.service.js';

import {
  RlsContextService,
} from './rls-context.service.js';

import {
  loadDeliveryCodeSecret,
} from '../config/delivery-code.config.js';

import {
  DeliveryCodeService,
} from './delivery-code.service.js';

import {
  DeliveryStorageService,
  type DeliveryStorageScope,
  type DeliveryStoredFile,
  type DeliveryUpload,
  DELIVERY_STORAGE_BUCKET,
  DELIVERY_SIGNED_URL_SECONDS,
} from './delivery-storage.service.js';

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

function hasSignatureRequiredMessage(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const expected = 'La persona debe retirar mediante firma';
  if (typeof error.meta?.message === 'string' && error.meta.message.includes(expected)) return true;
  const adapter = error.meta?.driverAdapterError;
  if (typeof adapter !== 'object' || adapter === null || !('cause' in adapter)) return false;
  const cause = adapter.cause;
  return typeof cause === 'object' && cause !== null &&
    'originalMessage' in cause && typeof cause.originalMessage === 'string' &&
    cause.originalMessage.includes(expected);
}

@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(
    DeliveriesService.name,
  );

  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,

    @Inject(DeliveryOperationalAuditService)
    private readonly audit: DeliveryOperationalAuditService,

    @Inject(DeliveryStorageService)
    private readonly storage: DeliveryStorageService,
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
          'Código de retiro no disponible',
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
        'Servicio de código de retiro no disponible',
      );
    }
  }

  // ==========================================
  // REGISTRAR ENTREGA
  // ==========================================

  async create(
    user: AuthenticatedUser,
    input: DeliveryCreateInput,
  ) {
    return this.runWrite(user, async (tx) => {
      const id = randomUUID();

      const proof =
        input.unitId === null
          ? null
          : this.getCodeService().initialProof(id);

      const rows = await tx.$queryRaw<
        { id: string }[]
      >`
        SELECT ediflow_private.create_delivery(
          ${id}::uuid,
          ${input.buildingId}::uuid,
          ${input.unitId}::uuid,
          ${input.type}::text,
          ${input.carrier}::text,
          ${input.trackingNumber}::text,
          ${input.description}::text,
          ${proof}::text
        ) AS id
      `;

      if (rows[0]?.id !== id) {
        throw new Error(
          'No se pudo registrar la entrega',
        );
      }

      return this.completeWrite(
        tx,
        user,
        id,
        'created',
      );
    });
  }

  // ==========================================
  // ASIGNAR ENTREGA
  // ==========================================

  async assign(
    user: AuthenticatedUser,
    id: string,
    input: DeliveryAssignInput,
  ) {
    return this.runWrite(user, async (tx) => {
      const proof =
        this.getCodeService().initialProof(id);

      const rows = await tx.$queryRaw<
        { id: string }[]
      >`
        SELECT ediflow_private.assign_delivery(
          ${id}::uuid,
          ${input.unitId}::uuid,
          ${proof}::text
        ) AS id
      `;

      if (rows[0]?.id !== id) {
        throw new Error(
          'No se pudo asignar la entrega',
        );
      }

      return this.completeWrite(
        tx,
        user,
        id,
        'assigned',
      );
    });
  }

  // ==========================================
  // NOTIFICAR ENTREGA
  // ==========================================

  async notify(
    user: AuthenticatedUser,
    id: string,
  ) {
    return this.runWrite(user, async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`
        SELECT ediflow_private.notify_delivery(
          ${id}::uuid
        ) AS id
      `;

      if (rows[0]?.id !== id) {
        throw new Error(
          'No se pudo notificar la entrega',
        );
      }

      return this.completeWrite(
        tx,
        user,
        id,
        'notified',
      );
    });
  }

  // ==========================================
  // RETIRAR MEDIANTE CODIGO
  // ==========================================

  async pickupByCode(
    user: AuthenticatedUser,
    id: string,
    input: DeliveryPickupCodeInput,
  ) {
    const result = await this.runWrite(
      user,
      async (tx) => {
        const proof =
          this.getCodeService().proofForCode(
            id,
            input.code,
          );

        const rows = await tx.$queryRaw<
          { outcome: string }[]
        >`
          SELECT ediflow_private.pickup_delivery_code(
            ${id}::uuid,
            ${input.personId}::uuid,
            ${proof}::text
          ) AS outcome
        `;

        const outcome = rows[0]?.outcome;

        if (outcome === 'invalid_code') {
          return {
            outcome: 'invalid_code' as const,
          };
        }

        if (outcome === 'locked') {
          return {
            outcome: 'locked' as const,
          };
        }

        if (outcome !== 'picked_up') {
          throw new Error(
            'Resultado de retiro inesperado',
          );
        }

        const delivery = await this.completeWrite(
          tx,
          user,
          id,
          'picked_up',
        );

        return {
          outcome: 'picked_up' as const,
          delivery,
        };
      },
    );

    // Los intentos fallidos deben quedar guardados.
    // Por eso las excepciones HTTP se lanzan despues
    // de finalizar correctamente la transaccion.

    if (result.outcome === 'invalid_code') {
      throw new BadRequestException({
        code: 'INVALID_PICKUP_CODE',
        message: 'Código de retiro incorrecto',
      });
    }

    if (result.outcome === 'locked') {
      throw new HttpException(
        {
          code: 'PICKUP_CODE_LOCKED',
          message: 'Limite de intentos alcanzado',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return result.delivery;
  }

  // ==========================================
  // RETIRAR MEDIANTE FIRMA
  // ==========================================

  async pickupBySignature(
    user: AuthenticatedUser,
    id: string,
    input: DeliveryPickupSignatureInput,
    signature: DeliveryUpload | undefined,
  ) {
    if (!signature) {
      throw new BadRequestException(
        'Debe proporcionar una firma',
      );
    }

    const scope = await this.prepareAttachmentScope(
      user,
      id,
      input.personId,
    );

    return this.withUploadedFile(
      user,
      scope,
      signature,
      async (tx, stored) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`
          SELECT
            ediflow_private.pickup_delivery_signature(
              ${scope.deliveryId}::uuid,
              ${input.personId}::uuid,
              ${scope.attachmentId}::uuid,
              ${stored.fileName}::text,
              ${stored.mimeType}::text,
              ${stored.sizeBytes}::integer
            ) AS id
        `;

        if (rows[0]?.id !== scope.deliveryId) {
          throw new Error(
            'No se pudo registrar el retiro mediante firma',
          );
        }

        return this.completeWrite(
          tx,
          user,
          scope.deliveryId,
          'picked_up',
        );
      },
    );
  }

  // ==========================================
  // REGISTRAR FOTOGRAFIA DE ENTREGA
  // ==========================================

  async addPhoto(
    user: AuthenticatedUser,
    id: string,
    file: DeliveryUpload | undefined,
  ) {
    if (!file) {
      throw new BadRequestException(
        'Debe proporcionar una fotografia',
      );
    }

    const scope = await this.prepareAttachmentScope(
      user,
      id,
    );

    return this.withUploadedFile(
      user,
      scope,
      file,
      async (tx, stored) => {
        const rows = await tx.$queryRaw<
          {
            id: string;
          }[]
        >`
          SELECT
            ediflow_private.register_delivery_photo(
              ${scope.deliveryId}::uuid,
              ${scope.attachmentId}::uuid,
              ${stored.fileName}::text,
              ${stored.mimeType}::text,
              ${stored.sizeBytes}::integer
            ) AS id
        `;

        if (
          rows[0]?.id !== scope.attachmentId
        ) {
          throw new Error(
            'No se pudo registrar la fotografia',
          );
        }

        return {
          id: scope.attachmentId,
          deliveryId: scope.deliveryId,
          kind: 'photo' as const,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        };
      },
    );
  }

  // ==========================================
  // AUTORIZAR CONSULTA DE ADJUNTOS
  // ==========================================

  private async requireAttachmentReadAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    deliveryId: string,
  ): Promise<void> {
    if (
      !user.roles.includes('admin') &&
      !user.roles.includes('porter')
    ) {
      throw new ForbiddenException(
        'No tiene permiso para consultar adjuntos',
      );
    }

    const rows = await tx.$queryRaw<
      { id: string }[]
    >`
      SELECT d.id

      FROM public.deliveries d

      WHERE d.id = ${deliveryId}::uuid
        AND d.org_id = ${user.orgId}::uuid

        AND (
          ediflow_private.has_org_role(
            d.org_id,
            'admin'::text
          )

          OR

          ediflow_private.can_access_building(
            d.org_id,
            d.building_id,
            'porter'::text
          )
        )
    `;

    if (!rows[0]) {
      throw new NotFoundException(
        'Entrega no encontrada o no accesible',
      );
    }
  }

  // ==========================================
  // LISTAR ADJUNTOS AUTORIZADOS
  // ==========================================

  async listAttachments(
    user: AuthenticatedUser,
    deliveryId: string,
  ) {
    return this.rls.run(user, async (tx) => {
      await this.requireAttachmentReadAccess(
        tx,
        user,
        deliveryId,
      );

      const attachments =
        await tx.attachment.findMany({
          where: {
            orgId: user.orgId,
            deliveryId,
            ticketId: null,
            bucket: DELIVERY_STORAGE_BUCKET,

            kind: {
              in: [
                AttachmentKind.PHOTO,
                AttachmentKind.SIGNATURE,
              ],
            },
          },

          select: {
            id: true,
            kind: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            createdAt: true,
          },

          orderBy: [
            { createdAt: 'asc' },
            { id: 'asc' },
          ],
        });

      return {
        items: attachments.map((attachment) => ({
          ...attachment,

          kind:
            attachment.kind === AttachmentKind.PHOTO
              ? 'photo'
              : 'signature',
        })),
      };
    });
  }

  // ==========================================
  // OBTENER URL FIRMADA DE UN ADJUNTO
  // ==========================================

  async getAttachmentUrl(
    user: AuthenticatedUser,
    deliveryId: string,
    attachmentId: string,
  ) {
    const attachment = await this.rls.run(
      user,
      async (tx) => {
        await this.requireAttachmentReadAccess(
          tx,
          user,
          deliveryId,
        );

        const row = await tx.attachment.findFirst({
          where: {
            id: attachmentId,
            orgId: user.orgId,
            deliveryId,
            ticketId: null,
            bucket: DELIVERY_STORAGE_BUCKET,

            kind: {
              in: [
                AttachmentKind.PHOTO,
                AttachmentKind.SIGNATURE,
              ],
            },
          },

          select: {
            id: true,
            orgId: true,
            buildingId: true,
            bucket: true,
            storagePath: true,
          },
        });

        if (!row) {
          throw new NotFoundException(
            'Adjunto no encontrado o no accesible',
          );
        }

        return row;
      },
    );

    const url =
      await this.storage.getBrowserSignedUrl(
        {
          orgId: attachment.orgId,
          buildingId: attachment.buildingId,
          deliveryId,
          attachmentId: attachment.id,
        },
        {
          bucket: attachment.bucket,
          storagePath: attachment.storagePath,
        },
      );

    return {
      url,
      expiresIn: DELIVERY_SIGNED_URL_SECONDS,
    };
  }

  // ==========================================
  // AUTORIZAR OPERACIONES CON ARCHIVOS
  // ==========================================

  private async prepareAttachmentScope(
    user: AuthenticatedUser,
    id: string,
    pickupPersonId?: string,
  ): Promise<DeliveryStorageScope> {
    return this.runWrite(user, async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          orgId: string;
          buildingId: string;
          unitId: string | null;
          status: string;
        }[]
      >`
        SELECT
          d.id,
          d.org_id AS "orgId",
          d.building_id AS "buildingId",
          d.unit_id AS "unitId",
          d.status::text AS status

        FROM public.deliveries d

        WHERE d.id = ${id}::uuid
          AND d.org_id = ${user.orgId}::uuid
          AND ediflow_private.can_access_building(
            d.org_id,
            d.building_id,
            'porter'::text
          )
      `;

      const delivery = rows[0];

      if (!delivery) {
        throw new NotFoundException(
          'Entrega no encontrada o no accesible',
        );
      }

      if (delivery.status === 'retirado') {
        throw new ConflictException({
          code: 'INVALID_DELIVERY_STATE',
          message:
            'No se pueden agregar archivos a una entrega retirada',
        });
      }

      // Para registrar una firma, tambien se debe
      // comprobar la elegibilidad de quien retira.

      if (pickupPersonId !== undefined) {
        if (delivery.unitId === null) {
          throw new ConflictException({
            code: 'INVALID_DELIVERY_STATE',
            message:
              'La entrega no tiene una unidad asignada',
          });
        }

        const eligible = await tx.$queryRaw<
          { allowed: boolean }[]
        >`
          SELECT EXISTS (
            SELECT 1

            FROM ediflow_private.list_delivery_pickup_eligible(
              ${delivery.id}::uuid
            ) AS person

            WHERE person.person_id =
              ${pickupPersonId}::uuid

          ) AS allowed
        `;

        if (eligible[0]?.allowed !== true) {
          throw new ForbiddenException(
            'La persona no esta autorizada para retirar',
          );
        }
      }

      return {
        orgId: delivery.orgId,
        buildingId: delivery.buildingId,
        deliveryId: delivery.id,
        attachmentId: randomUUID(),
      };
    });
  }

  // ==========================================
  // CARGAR ARCHIVO Y PERSISTIR METADATOS
  // ==========================================

  private async withUploadedFile<T>(
    user: AuthenticatedUser,
    scope: DeliveryStorageScope,
    file: DeliveryUpload,
    operation: (
      tx: Prisma.TransactionClient,
      stored: DeliveryStoredFile,
    ) => Promise<T>,
  ): Promise<T> {
    const stored = await this.storage.upload(
      scope,
      file,
    );

    let readyToCommit = false;

    try {
      return await this.runWrite(
        user,
        async (tx) => {
          const result = await operation(
            tx,
            stored,
          );

          readyToCommit = true;

          return result;
        },
      );
    } catch (error) {
      if (!readyToCommit) {
        try {
          await this.storage.remove(scope);
        } catch {
          this.logger.warn(
            `No se pudo compensar el adjunto ${scope.attachmentId}`,
          );
        }
      } else {
        this.logger.warn(
          `Resultado de transaccion incierto para adjunto ${scope.attachmentId}`,
        );
      }

      throw error;
    }
  }

  // ==========================================
  // EJECUTAR ESCRITURA CON RLS
  // ==========================================

  private async runWrite<T>(
    user: AuthenticatedUser,
    operation: (
      tx: Prisma.TransactionClient,
    ) => Promise<T>,
  ): Promise<T> {
    if (!user.roles.includes('porter')) {
      throw new ForbiddenException(
        'Solo porteria puede modificar entregas',
      );
    }

    try {
      return await this.rls.run(
        user,
        operation,
      );
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Operacion de entrega no autorizada',
        );
      }

      if (hasSqlState(error, '55000')) {
        // Solo traducir este motivo conocido; nunca exponer mensajes SQL completos.
        if (hasSignatureRequiredMessage(error)) {
          throw new ConflictException({
            code: 'PICKUP_SIGNATURE_REQUIRED',
            message: 'Esta persona no tiene una cuenta habilitada. Utiliza firma en pantalla.',
          });
        }
        throw new ConflictException({
          code: 'INVALID_DELIVERY_STATE',
          message:
            'La entrega no permite esta operación',
        });
      }

      if (hasSqlState(error, '22023')) {
        throw new BadRequestException(
          'Datos de entrega invalidos',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // COMPLETAR ESCRITURA Y AUDITORIA
  // ==========================================

  private async completeWrite(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    id: string,
    action: DeliveryAuditAction,
  ) {
    const delivery = await tx.delivery.findFirst({
      where: {
        id,
        orgId: user.orgId,
      },
      select: deliverySelect,
    });

    if (!delivery) {
      throw new NotFoundException(
        'Entrega no encontrada',
      );
    }

    await this.audit.emit(
      tx,
      user,
      delivery,
      action,
    );

    return serializeDelivery(delivery);
  }
}
