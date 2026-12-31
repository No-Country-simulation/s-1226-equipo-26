import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Body,
  Put,
} from '@nestjs/common';

import {
  parseSpaceRulesConfig,
} from '../models/space-rules-config.model.js';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiParam,
  ApiTags,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiBody,
  ApiServiceUnavailableResponse,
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
  parseAvailability,
  parseSpaceFilters,
  readReservationUuid,
} from '../models/reservation.model.js';

import {
  ReservationsService,
} from '../services/reservations.service.js';

import {
  apiErrorSchema,
  availabilitySchema,
  spacePageSchema,
  spaceRulesConfigSchema,
} from '../config/reservations.openapi.js';

@ApiTags('Spaces')
@ApiBearerAuth()

@ApiUnauthorizedResponse({
  description: 'Token ausente o invalido',
  schema: apiErrorSchema,
})

@ApiForbiddenResponse({
  description: 'Acceso no autorizado',
  schema: apiErrorSchema,
})

@ApiBadRequestResponse({
  description: 'Parametros invalidos',
  schema: apiErrorSchema,
})

@Controller('spaces')
export class SpacesController {
  constructor(
    @Inject(ReservationsService)
    private readonly reservations: ReservationsService,
  ) {}

  @Get()
  @Roles('admin', 'resident', 'porter')

  @ApiOperation({
    summary: 'Listar espacios comunes activos',
    description:
      'Devuelve espacios activos dentro del ambito autorizado por RLS.',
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
    description: 'Espacios autorizados paginados',
    schema: spacePageSchema,
  })

  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.reservations.listSpaces(
      user,
      parseSpaceFilters(query),
    );
  }

  @Get(':id/availability')
  @Roles('admin', 'resident', 'porter')

  @ApiOperation({
    summary: 'Consultar franjas ocupadas de un espacio',
    description:
      'Devuelve exclusivamente intervalos ocupados. ' +
      'No expone reservas, personas ni unidades. ' +
      'El rango maximo de consulta es de 62 dias.',
  })

  @ApiParam({
    name: 'id',
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })

  @ApiQuery({
    name: 'from',
    required: true,
    schema: {
      type: 'string',
      format: 'date-time',
    },
  })

  @ApiQuery({
    name: 'to',
    required: true,
    schema: {
      type: 'string',
      format: 'date-time',
    },
  })

  @ApiOkResponse({
    description: 'Franjas horarias ocupadas',
    schema: availabilitySchema,
  })

  @ApiNotFoundResponse({
    description: 'Espacio inexistente o no accesible',
    schema: apiErrorSchema,
  })

  availability(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.reservations.availability(
      user,
      readReservationUuid(id, 'spaceId'),
      parseAvailability(query),
    );
  }

  @Get(':id/rules')
  @Roles('admin')
  @ApiOperation({
    summary: 'Consultar configuracion de reglas de un espacio',
    description:
      'Disponible exclusivamente para administradores ' +
      'de la organizacion correspondiente.',
  })
  @ApiParam({
    name: 'id',
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })
  @ApiOkResponse({
    description: 'Configuracion actual del espacio',
    schema: spaceRulesConfigSchema,
  })
  @ApiNotFoundResponse({
    description: 'Espacio inexistente o no accesible',
    schema: apiErrorSchema,
  })
  getRules(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.reservations.getSpaceRules(
      user,
      readReservationUuid(id, 'spaceId'),
    );
  }

  @Put(':id/rules')
  @Roles('admin')
  @ApiOperation({
    summary: 'Actualizar reglas de un espacio',
    description:
      'Actualiza la configuracion completa y registra ' +
      'el cambio sin modificar reservas existentes.',
  })
  @ApiParam({
    name: 'id',
    schema: {
      type: 'string',
      format: 'uuid',
    },
  })
  @ApiBody({
    required: true,
    schema: spaceRulesConfigSchema,
  })
  @ApiOkResponse({
    description: 'Configuracion actualizada',
    schema: spaceRulesConfigSchema,
  })
  @ApiNotFoundResponse({
    description: 'Espacio inexistente o no accesible',
    schema: apiErrorSchema,
  })
  @ApiServiceUnavailableResponse({
    description:
      'Auditoria no disponible. El cambio se revierte.',
    schema: apiErrorSchema,
  })
  updateRules(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.reservations.updateSpaceRules(
      user,
      readReservationUuid(id, 'spaceId'),
      parseSpaceRulesConfig(body),
    );
  }
}
