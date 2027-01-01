import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';

import type { AuthenticatedUser } from '../models/auth-user.model.js';
import {
  assertTicketTransition,
  computeSlaDueAt,
  deriveSlaState,
  type TicketCreateInput,
  type TicketFilters,
  type TicketPriorityName,
  type TicketStatusName,
  type TicketTypeName,
} from '../models/ticket.model.js';

import { AuditService } from './audit.service.js';
import { RlsContextService } from './rls-context.service.js';
import { hasSqlState } from './sql-state.utils.js';

interface TicketRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string | null;
  created_by_person_id: string;
  assigned_to_person_id: string | null;
  type: string;
  priority: string;
  status: string;
  title: string;
  description: string;
  created_at: Date | string;
  updated_at: Date | string;
  sla_due_at: Date | string | null;
  resolved_at: Date | string | null;
}

interface TicketCommentRow {
  id: string;
  author_person_id: string;
  content: string;
  created_at: Date | string;
}

function toDate(value: Date | string | null): Date | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date ? value : new Date(value);
}

function iso(value: Date | string | null): string | null {
  const date = toDate(value);
  return date === null ? null : date.toISOString();
}

function serializeComment(row: TicketCommentRow) {
  return {
    id: row.id,
    authorPersonId: row.author_person_id,
    content: row.content,
    createdAt: iso(row.created_at),
  };
}

function serializeTicket(row: TicketRow, now: Date) {
  const slaDueAt = toDate(row.sla_due_at);
  const resolvedAt = toDate(row.resolved_at);

  return {
    id: row.id,
    orgId: row.org_id,
    buildingId: row.building_id,
    unitId: row.unit_id,
    createdByPersonId: row.created_by_person_id,
    assignedToPersonId: row.assigned_to_person_id,
    type: row.type as TicketTypeName,
    priority: row.priority as TicketPriorityName,
    status: row.status as TicketStatusName,
    title: row.title,
    description: row.description,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    slaDueAt: iso(row.sla_due_at),
    resolvedAt: iso(row.resolved_at),
    // R-TIC-07: estado derivado en lectura, nunca persistido.
    slaState: deriveSlaState({
      status: row.status as TicketStatusName,
      slaDueAt,
      resolvedAt,
      now,
    }),
  };
}

@Injectable()
export class TicketsService {
  constructor(
    @Inject(RlsContextService)
    private readonly rls: RlsContextService,
    @Inject(AuditService)
    private readonly audit: AuditService,
  ) {}

  // ==========================================
  // CREAR TICKET (unidad o área común)
  // ==========================================

  async create(
    user: AuthenticatedUser,
    input: TicketCreateInput,
  ) {
    try {
      return await this.rls.run(user, async (tx) => {
        let buildingId: string;
        let unitId: string | null = null;

        if (input.unitId !== undefined) {
          // La unidad se resuelve entre las visibles por RLS; de ahí se
          // deriva el edificio. Si no es visible (inexistente, de otra org
          // o sin membresía/turno) se rechaza con 403 uniforme, sin oráculo
          // de existencia, igual que visits y portería.
          const units = await tx.$queryRaw<
            { id: string; building_id: string }[]
          >`
            SELECT u.id, u.building_id
            FROM public.units u
            WHERE u.id = ${input.unitId}::uuid
              AND u.org_id = ${user.orgId}::uuid
          `;

          const unit = units[0];

          if (units.length !== 1 || !unit) {
            throw new ForbiddenException(
              'Unidad no autorizada para crear tickets',
            );
          }

          if (
            input.buildingId !== undefined &&
            input.buildingId !== unit.building_id
          ) {
            throw new BadRequestException(
              'buildingId no coincide con la unidad indicada',
            );
          }

          buildingId = unit.building_id;
          unitId = unit.id;
        } else {
          // Área común: el edificio viene del cliente y el ámbito por rol
          // se valida con las mismas funciones que la policy de INSERT.
          buildingId = input.buildingId as string;

          const access = await tx.$queryRaw<
            { allowed: boolean }[]
          >`
            SELECT (
              ediflow_private.can_access_building(
                ${user.orgId}::uuid, ${buildingId}::uuid, 'admin'
              )
              OR ediflow_private.can_access_building(
                ${user.orgId}::uuid, ${buildingId}::uuid, 'resident'
              )
              OR ediflow_private.can_access_building(
                ${user.orgId}::uuid, ${buildingId}::uuid, 'porter'
              )
            ) AS allowed
          `;

          if (access[0]?.allowed !== true) {
            throw new ForbiddenException(
              'Edificio no autorizado para crear tickets',
            );
          }
        }

        // Autoridad temporal única: created_at, updated_at y sla_due_at
        // salen del mismo now del servicio (plan §4.4).
        const now = new Date();
        const id = randomUUID();
        const slaDueAt = computeSlaDueAt(input.priority, now);

        // INSERT sin RETURNING: porter no tiene SELECT sobre tickets y no
        // podría releer la fila (plan §4.4). La policy app_tickets_insert
        // refuerza el ámbito validado arriba.
        await tx.$executeRaw`
          INSERT INTO public.tickets (
            id, org_id, building_id, unit_id, created_by_person_id,
            type, priority, status, title, description,
            created_at, updated_at, sla_due_at
          ) VALUES (
            ${id}::uuid,
            ${user.orgId}::uuid,
            ${buildingId}::uuid,
            ${unitId}::uuid,
            ${user.personId}::uuid,
            ${input.type}::public.ticket_type,
            ${input.priority}::public.ticket_priority,
            'abierto',
            ${input.title},
            ${input.description},
            ${now}::timestamptz,
            ${now}::timestamptz,
            ${slaDueAt}::timestamptz
          )
        `;

        // R-TIC-09: el evento viaja en la misma transacción; si el emisor
        // falla, el INSERT también se revierte. Un fallo del emisor es de
        // infraestructura (500), no un rechazo de ámbito (403): se traduce
        // explícitamente para no caer en el backstop 42501 de abajo.
        try {
          await this.audit.emit(tx, {
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            orgId: user.orgId,
            buildingId,
            unitId,
            entityType: 'ticket',
            entityId: id,
            action: 'created',
            payload: {},
          });
        } catch {
          throw new InternalServerErrorException(
            'No se pudo registrar la auditoría del ticket',
          );
        }

        // La respuesta se arma con los valores generados: no se relee la
        // fila (porter no tiene SELECT sobre tickets).
        return {
          id,
          orgId: user.orgId,
          buildingId,
          unitId,
          createdByPersonId: user.personId,
          assignedToPersonId: null,
          type: input.type,
          priority: input.priority,
          status: 'abierto' as TicketStatusName,
          title: input.title,
          description: input.description,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          slaDueAt: slaDueAt.toISOString(),
          resolvedAt: null,
          slaState: deriveSlaState({
            status: 'abierto',
            slaDueAt,
            resolvedAt: null,
            now,
          }),
        };
      });
    } catch (error) {
      // Backstop: la RLS sigue siendo la autoridad final de ámbito.
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Creacion de ticket no autorizada',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // LISTAR TICKETS
  // ==========================================

  async list(user: AuthenticatedUser, filters: TicketFilters) {
    return this.rls.run(user, async (tx) => {
      const now = new Date();

      const buildingId = filters.buildingId ?? null;
      const unitId = filters.unitId ?? null;
      const type = filters.type ?? null;
      const status = filters.status ?? null;
      const priority = filters.priority ?? null;
      const assignedToPersonId =
        filters.assignedToPersonId ?? null;

      // La visibilidad por rol la aplica RLS (app_tickets_select);
      // aquí solo se filtran org y catálogos.
      const totals = await tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total
        FROM public.tickets t
        WHERE t.org_id = ${user.orgId}::uuid
          AND (${buildingId}::uuid IS NULL OR t.building_id = ${buildingId}::uuid)
          AND (${unitId}::uuid IS NULL OR t.unit_id = ${unitId}::uuid)
          AND (${type}::text IS NULL OR t.type::text = ${type}::text)
          AND (${status}::text IS NULL OR t.status::text = ${status}::text)
          AND (${priority}::text IS NULL OR t.priority::text = ${priority}::text)
          AND (
            ${assignedToPersonId}::uuid IS NULL
            OR t.assigned_to_person_id = ${assignedToPersonId}::uuid
          )
      `;

      const rows = await tx.$queryRaw<TicketRow[]>`
        SELECT
          t.id, t.org_id, t.building_id, t.unit_id,
          t.created_by_person_id, t.assigned_to_person_id,
          t.type::text AS type, t.priority::text AS priority,
          t.status::text AS status, t.title, t.description,
          t.created_at, t.updated_at, t.sla_due_at, t.resolved_at
        FROM public.tickets t
        WHERE t.org_id = ${user.orgId}::uuid
          AND (${buildingId}::uuid IS NULL OR t.building_id = ${buildingId}::uuid)
          AND (${unitId}::uuid IS NULL OR t.unit_id = ${unitId}::uuid)
          AND (${type}::text IS NULL OR t.type::text = ${type}::text)
          AND (${status}::text IS NULL OR t.status::text = ${status}::text)
          AND (${priority}::text IS NULL OR t.priority::text = ${priority}::text)
          AND (
            ${assignedToPersonId}::uuid IS NULL
            OR t.assigned_to_person_id = ${assignedToPersonId}::uuid
          )
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ${filters.pageSize}::bigint
        OFFSET ${filters.skip}::bigint
      `;

      return {
        items: rows.map((row) => serializeTicket(row, now)),
        total: totals[0]?.total ?? 0,
        page: filters.page,
        pageSize: filters.pageSize,
      };
    });
  }

  // ==========================================
  // DETALLE DE TICKET
  // ==========================================

  async getById(user: AuthenticatedUser, id: string) {
    return this.rls.run(user, async (tx) => {
      const row = await this.findTicketRow(tx, user.orgId, id);

      if (!row) {
        // RLS oculta los tickets fuera de ámbito: inexistente y no
        // visible son el mismo 404 (plan §4.1).
        return null;
      }

      // R-TIC-08: solo authorPersonId (sin authorName ni SECURITY DEFINER),
      // en orden cronológico estable.
      const comments = await tx.$queryRaw<TicketCommentRow[]>`
        SELECT c.id, c.author_person_id, c.content, c.created_at
        FROM public.ticket_comments c
        WHERE c.org_id = ${row.org_id}::uuid
          AND c.building_id = ${row.building_id}::uuid
          AND c.ticket_id = ${row.id}::uuid
        ORDER BY c.created_at ASC, c.id ASC
      `;

      return {
        ...serializeTicket(row, new Date()),
        comments: comments.map(serializeComment),
      };
    });
  }

  // ==========================================
  // AGREGAR COMENTARIO (admin o residente visible)
  // ==========================================

  async addComment(
    user: AuthenticatedUser,
    id: string,
    input: { content: string },
  ) {
    try {
      return await this.rls.run(user, async (tx) => {
        const ticket = await this.findTicketRow(tx, user.orgId, id);

        if (!ticket) {
          throw new NotFoundException('Ticket no encontrado');
        }

        const now = new Date();
        const commentId = randomUUID();

        await tx.$executeRaw`
          INSERT INTO public.ticket_comments (
            id, org_id, building_id, unit_id, ticket_id,
            author_person_id, content, created_at
          ) VALUES (
            ${commentId}::uuid,
            ${ticket.org_id}::uuid,
            ${ticket.building_id}::uuid,
            ${ticket.unit_id}::uuid,
            ${ticket.id}::uuid,
            ${user.personId}::uuid,
            ${input.content},
            ${now}::timestamptz
          )
        `;

        // R-TIC-09: evento en la misma transacción; entityId es el ticket.
        // Fallo del emisor = 500 de infraestructura (rollback real).
        try {
          await this.audit.emit(tx, {
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            orgId: ticket.org_id,
            buildingId: ticket.building_id,
            unitId: ticket.unit_id,
            entityType: 'ticket',
            entityId: ticket.id,
            action: 'commented',
            payload: { commentId },
          });
        } catch {
          throw new InternalServerErrorException(
            'No se pudo registrar la auditoría del ticket',
          );
        }

        return {
          id: commentId,
          ticketId: ticket.id,
          authorPersonId: user.personId,
          content: input.content,
          createdAt: now.toISOString(),
        };
      });
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Comentario de ticket no autorizado',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // ASIGNAR RESPONSABLE (solo admin)
  // ==========================================

  async assign(
    user: AuthenticatedUser,
    id: string,
    input: { assignedToPersonId: string },
  ) {
    try {
      return await this.rls.run(user, async (tx) => {
        const ticket = await this.findTicketRow(tx, user.orgId, id);

        if (!ticket) {
          throw new NotFoundException('Ticket no encontrado');
        }

        // R-TIC-05: el responsable debe ser staff activo y persona activa
        // del mismo edificio del ticket (sin exigir turno vigente). El
        // trigger tickets_app_update_guard refuerza lo mismo en la capa
        // de datos cuando cambia el asignado.
        const valid = await tx.$queryRaw<{ ok: boolean }[]>`
          SELECT EXISTS (
            SELECT 1
            FROM public.staff s
            INNER JOIN public.people p
              ON p.org_id = s.org_id
             AND p.id = s.person_id
            WHERE s.org_id = ${ticket.org_id}::uuid
              AND s.building_id = ${ticket.building_id}::uuid
              AND s.person_id = ${input.assignedToPersonId}::uuid
              AND s.is_active = true
              AND p.is_active = true
          ) AS ok
        `;

        if (valid[0]?.ok !== true) {
          throw new BadRequestException(
            'assignedToPersonId debe ser personal activo del mismo edificio',
          );
        }

        const now = new Date();

        await tx.$executeRaw`
          UPDATE public.tickets
          SET assigned_to_person_id = ${input.assignedToPersonId}::uuid,
              updated_at = ${now}::timestamptz
          WHERE id = ${id}::uuid
            AND org_id = ${user.orgId}::uuid
        `;

        // R-TIC-09: el evento viaja en la misma transacción. Un fallo del
        // emisor es de infraestructura (500), no un rechazo de ámbito.
        try {
          await this.audit.emit(tx, {
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            orgId: ticket.org_id,
            buildingId: ticket.building_id,
            unitId: ticket.unit_id,
            entityType: 'ticket',
            entityId: id,
            action: 'assigned',
            payload: {
              assignedToPersonId: input.assignedToPersonId,
            },
          });
        } catch {
          throw new InternalServerErrorException(
            'No se pudo registrar la auditoría del ticket',
          );
        }

        const updated = await this.findTicketRow(tx, user.orgId, id);

        if (!updated) {
          throw new Error('El ticket asignado no se pudo releer');
        }

        return serializeTicket(updated, now);
      });
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Asignacion de ticket no autorizada',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // CAMBIAR ESTADO (solo admin)
  // ==========================================

  async changeStatus(
    user: AuthenticatedUser,
    id: string,
    input: { status: TicketStatusName },
  ) {
    try {
      return await this.rls.run(user, async (tx) => {
        const ticket = await this.findTicketRow(tx, user.orgId, id);

        if (!ticket) {
          throw new NotFoundException('Ticket no encontrado');
        }

        const from = ticket.status as TicketStatusName;

        // RN-27: 400 si algún valor está fuera de catálogo y 409 si la
        // transición está prohibida (incluido el mismo estado).
        assertTicketTransition(from, input.status);

        const now = new Date();
        let resolvedAt = toDate(ticket.resolved_at);
        let slaDueAt = toDate(ticket.sla_due_at);

        if (input.status === 'resuelto') {
          // RN-28: el SLA se detiene; se evalúa contra resolvedAt y el
          // vencimiento original no cambia.
          resolvedAt = now;
        } else if (from === 'resuelto') {
          // Reapertura resuelto → en_curso: limpia resolvedAt y reinicia
          // el plazo completo desde ahora.
          resolvedAt = null;
          slaDueAt = computeSlaDueAt(
            ticket.priority as TicketPriorityName,
            now,
          );
        }

        await tx.$executeRaw`
          UPDATE public.tickets
          SET status = ${input.status}::public.ticket_status,
              resolved_at = ${resolvedAt}::timestamptz,
              sla_due_at = ${slaDueAt}::timestamptz,
              updated_at = ${now}::timestamptz
          WHERE id = ${id}::uuid
            AND org_id = ${user.orgId}::uuid
        `;

        // Mismo tratamiento: fallo del emisor = 500 y rollback completo.
        try {
          await this.audit.emit(tx, {
            actorKind: ActorKind.USER,
            actorPersonId: user.personId,
            orgId: ticket.org_id,
            buildingId: ticket.building_id,
            unitId: ticket.unit_id,
            entityType: 'ticket',
            entityId: id,
            action: 'status_changed',
            payload: { fromStatus: from, toStatus: input.status },
          });
        } catch {
          throw new InternalServerErrorException(
            'No se pudo registrar la auditoría del ticket',
          );
        }

        const updated = await this.findTicketRow(tx, user.orgId, id);

        if (!updated) {
          throw new Error('El ticket actualizado no se pudo releer');
        }

        return serializeTicket(updated, now);
      });
    } catch (error) {
      if (hasSqlState(error, '42501')) {
        throw new ForbiddenException(
          'Cambio de estado de ticket no autorizado',
        );
      }

      throw error;
    }
  }

  // ==========================================
  // LECTURA DE FILA POR ID (dentro de la tx)
  // ==========================================

  private async findTicketRow(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
  ): Promise<TicketRow | null> {
    const rows = await tx.$queryRaw<TicketRow[]>`
      SELECT
        t.id, t.org_id, t.building_id, t.unit_id,
        t.created_by_person_id, t.assigned_to_person_id,
        t.type::text AS type, t.priority::text AS priority,
        t.status::text AS status, t.title, t.description,
        t.created_at, t.updated_at, t.sla_due_at, t.resolved_at
      FROM public.tickets t
      WHERE t.id = ${id}::uuid
        AND t.org_id = ${orgId}::uuid
    `;

    return rows[0] ?? null;
  }
}
