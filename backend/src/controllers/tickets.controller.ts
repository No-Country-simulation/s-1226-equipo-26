import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  apiErrorSchema,
  ticketAssignSchema,
  ticketCommentCreatedSchema,
  ticketCommentCreateSchema,
  ticketCreateSchema,
  ticketDetailSchema,
  ticketPageSchema,
  ticketSchema,
  ticketStatusSchema,
} from '../config/tickets.openapi.js';
import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { readUuid } from '../models/core-validation.model.js';
import {
  parseTicketAssign,
  parseTicketComment,
  parseTicketCreate,
  parseTicketFilters,
  parseTicketStatus,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
} from '../models/ticket.model.js';
import { TicketsService } from '../services/tickets.service.js';

@ApiTags('Tickets')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Token ausente o inválido',
  schema: apiErrorSchema,
})
@ApiForbiddenResponse({
  description: 'Operación no autorizada para el rol o ámbito',
  schema: apiErrorSchema,
})
@ApiBadRequestResponse({
  description: 'Solicitud inválida',
  schema: apiErrorSchema,
})
@Controller('tickets')
export class TicketsController {
  constructor(
    @Inject(TicketsService)
    private readonly tickets: TicketsService,
  ) {}

  @Post()
  @Roles('admin', 'resident', 'porter')
  @ApiOperation({
    summary: 'Crear ticket de unidad o área común',
    description:
      'Roles: admin, resident, porter (con turno vigente). ' +
      'Si se omite unitId (área común), buildingId es obligatorio. ' +
      'Rechazos de ámbito devuelven 403 uniforme anti-oráculo.',
  })
  @ApiBody({ schema: ticketCreateSchema })
  @ApiCreatedResponse({
    description: 'Ticket creado en estado abierto',
    schema: ticketSchema,
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.tickets.create(user, parseTicketCreate(body));
  }

  @Get()
  @Roles('admin', 'resident')
  @ApiOperation({
    summary: 'Listar tickets autorizados',
    description:
      'Roles: admin (organización, filtrable por buildingId) y resident ' +
      '(unidades vigentes + creados propios, incluso con membresía vencida). ' +
      'Portería recibe 403.',
  })
  @ApiQuery({
    name: 'buildingId',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'unitId',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({ name: 'type', required: false, enum: [...TICKET_TYPES] })
  @ApiQuery({ name: 'status', required: false, enum: [...TICKET_STATUSES] })
  @ApiQuery({
    name: 'priority',
    required: false,
    enum: [...TICKET_PRIORITIES],
  })
  @ApiQuery({
    name: 'assignedToPersonId',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  })
  @ApiOkResponse({
    description: 'Tickets autorizados paginados con slaState derivado',
    schema: ticketPageSchema,
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.tickets.list(user, parseTicketFilters(query));
  }

  @Get(':id')
  @Roles('admin', 'resident')
  @ApiOperation({
    summary: 'Obtener detalle de un ticket y sus comentarios',
    description:
      'Roles: admin y resident con visibilidad RLS. Portería recibe 403. ' +
      'Los comentarios se ordenan cronológicamente y solo exponen authorPersonId.',
  })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({
    description: 'Detalle del ticket con comentarios ordenados',
    schema: ticketDetailSchema,
  })
  @ApiNotFoundResponse({
    description: 'Ticket inexistente o fuera de ámbito',
    schema: apiErrorSchema,
  })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const ticket = await this.tickets.getById(
      user,
      readUuid(id, 'id'),
    );

    if (!ticket) {
      throw new NotFoundException('Ticket no encontrado');
    }

    return ticket;
  }

  @Patch(':id/assign')
  @HttpCode(200)
  @Roles('admin')
  @ApiOperation({
    summary: 'Asignar responsable a un ticket',
    description:
      'Exclusivo de admin. assignedToPersonId debe ser staff y persona activos ' +
      'del mismo edificio. No cambia el estado ni admite desasignación.',
  })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiBody({ schema: ticketAssignSchema })
  @ApiOkResponse({
    description: 'Ticket actualizado con el responsable asignado',
    schema: ticketSchema,
  })
  @ApiNotFoundResponse({
    description: 'Ticket inexistente o fuera de organización',
    schema: apiErrorSchema,
  })
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.assign(
      user,
      readUuid(id, 'id'),
      parseTicketAssign(body),
    );
  }

  @Patch(':id/status')
  @HttpCode(200)
  @Roles('admin')
  @ApiOperation({
    summary: 'Cambiar estado de un ticket',
    description:
      'Exclusivo de admin. Transiciones válidas: abierto→en_curso, ' +
      'abierto→resuelto, en_curso→resuelto y resuelto→en_curso (reapertura). ' +
      'Catálogo inválido devuelve 400; transición prohibida devuelve 409.',
  })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiBody({ schema: ticketStatusSchema })
  @ApiOkResponse({
    description: 'Ticket actualizado con resolvedAt y slaDueAt consistentes',
    schema: ticketSchema,
  })
  @ApiNotFoundResponse({
    description: 'Ticket inexistente o fuera de organización',
    schema: apiErrorSchema,
  })
  @ApiConflictResponse({
    description: 'Transición de estado prohibida (incluye mismo estado)',
    schema: apiErrorSchema,
  })
  changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.changeStatus(
      user,
      readUuid(id, 'id'),
      parseTicketStatus(body),
    );
  }

  @Post(':id/comments')
  @Roles('admin', 'resident')
  @ApiOperation({
    summary: 'Agregar comentario a un ticket',
    description:
      'Roles: admin y resident con visibilidad RLS sobre el ticket. ' +
      'Portería recibe 403. Emite evento ticket:commented de forma atómica.',
  })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiBody({ schema: ticketCommentCreateSchema })
  @ApiCreatedResponse({
    description: 'Comentario creado',
    schema: ticketCommentCreatedSchema,
  })
  @ApiNotFoundResponse({
    description: 'Ticket inexistente o fuera de ámbito',
    schema: apiErrorSchema,
  })
  addComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.addComment(
      user,
      readUuid(id, 'id'),
      parseTicketComment(body),
    );
  }
}
