import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiOperation,
  ApiTags,
  ApiQuery,
  ApiParam,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';

import {
  CurrentUser,
} from '../decorators/current-user.decorator.js';

import {
  Roles,
} from '../decorators/roles.decorator.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import {
  parseReservationCreate,
  parseReservationFilters,
  readReservationUuid,
  validateCancellationBody,
} from '../models/reservation.model.js';

import {
  ReservationsService,
} from '../services/reservations.service.js';

import {
  apiErrorSchema,
  cancellationBodySchema,
  conflictSchema,
  reservationCreateSchema,
  reservationPageSchema,
  reservationSchema,
  reservationCreateErrorSchema,
} from '../config/reservations.openapi.js';

@ApiTags('Reservations')
@ApiBearerAuth()

@ApiUnauthorizedResponse({
  description: 'Token ausente o invalido',
  schema: apiErrorSchema,
})

@ApiForbiddenResponse({
  description: 'Operacion no autorizada',
  schema: apiErrorSchema,
})

@ApiBadRequestResponse({
  description: 'Solicitud invalida',
  schema: apiErrorSchema,
})

@Controller('reservations')
export class ReservationsController {
  constructor(
    @Inject(ReservationsService)
    private readonly reservations: ReservationsService,
  ) {}

  @Get()
  @Roles('admin', 'resident', 'porter')

  @ApiOperation({
    summary: 'Listar reservas autorizadas',
    description:
      'Lista reservas segun el ambito RLS. ' +
      'Los residentes solo consultan reservas de sus unidades. ' +
      'Los filtros from y to deben enviarse juntos.',
  })

  @ApiQuery({
    name: 'buildingId',
    required: false,
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })

  @ApiQuery({
    name: 'unitId',
    required: false,
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })

  @ApiQuery({
    name: 'spaceId',
    required: false,
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })

  @ApiQuery({
    name: 'status',
    required: false,
    enum: [
      'confirmada',
      'cancelada',
      'completada',
    ],
  })

  @ApiQuery({
    name: 'from',
    required: false,
    schema: {
      type: 'string',
      format: 'date-time',
    },
  })

  @ApiQuery({
    name: 'to',
    required: false,
    schema: {
      type: 'string',
      format: 'date-time',
    },
  })

  @ApiQuery({
    name: 'page',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      default: 1,
    },
  })

  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: 100,
      default: 20,
    },
  })

  @ApiOkResponse({
    description: 'Reservas autorizadas paginadas',
    schema: reservationPageSchema,
  })

  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.reservations.listReservations(
      user,
      parseReservationFilters(query),
    );
  }

  @Post()
  @Roles('resident')

  @ApiOperation({
    summary: 'Crear una reserva',
    description:
      'Crea una reserva confirmada para una unidad autorizada. ' +
      'El autor se obtiene del contexto autenticado.',
  })

  @ApiBody({
    schema: reservationCreateSchema,
  })

  @ApiBadRequestResponse({
    description:
      'Datos invalidos o incumplimiento de las reglas ' +
      'configuradas para el espacio',
    schema: reservationCreateErrorSchema,
  })

  @ApiCreatedResponse({
    description: 'Reserva confirmada',
    schema: reservationSchema,
  })

  @ApiNotFoundResponse({
    description: 'Espacio no encontrado',
    schema: apiErrorSchema,
  })

  @ApiConflictResponse({
    description: 'Horario ocupado',
    schema: conflictSchema([
      'RESERVATION_OVERLAP',
    ]),
  })

  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.reservations.create(
      user,
      parseReservationCreate(body),
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('admin', 'resident')

  @ApiOperation({
    summary: 'Cancelar una reserva confirmada',
    description:
      'Solo el residente creador o el administrador ' +
      'pueden cancelar una reserva dentro de su ambito.',
  })

  @ApiParam({
    name: 'id',
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })

  @ApiBody({
    required: false,
    schema: cancellationBodySchema,
  })

  @ApiOkResponse({
    description: 'Reserva cancelada',
    schema: reservationSchema,
  })

  @ApiNotFoundResponse({
    description: 'Reserva inexistente o no accesible',
    schema: apiErrorSchema,
  })

  @ApiConflictResponse({
    description: 'La reserva no puede cancelarse',
    schema: conflictSchema([
      'INVALID_RESERVATION_STATUS',
      'RESERVATION_NOT_CANCELLED',
    ]),
  })

  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateCancellationBody(body);

    return this.reservations.cancel(
      user,
      readReservationUuid(id, 'id'),
    );
  }
}
