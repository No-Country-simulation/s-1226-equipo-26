import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Header,
  Body,
  HttpCode,
  Post,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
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
  readUuid,
} from '../models/core-validation.model.js';

import {
  parseDeliveryFilters,
  parseDeliveryCreate,
  parseDeliveryAssign,
  parseDeliveryPickupCode,
  validateDeliveryNotifyBody,
} from '../models/delivery.model.js';

import {
  DeliveriesService,
} from '../services/deliveries.service.js';

@ApiTags('Deliveries')
@ApiBearerAuth()
@Controller('deliveries')
export class DeliveriesController {
  constructor(
    @Inject(DeliveriesService)
    private readonly deliveries: DeliveriesService,
  ) {}

  @Get()
  @Roles('admin', 'porter', 'resident')
  @ApiOperation({
    summary: 'Listar entregas autorizadas',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.deliveries.list(
      user,
      parseDeliveryFilters(query),
    );
  }

  @Get(':id')
  @Roles('admin', 'porter', 'resident')
  @ApiOperation({
    summary: 'Consultar entrega autorizada',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.get(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/pickup-eligible')
  @Roles('porter')
  @ApiOperation({
    summary: 'Listar personas autorizadas para retirar',
  })
  pickupEligible(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.pickupEligible(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/pickup-code')
  @Roles('resident')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Consultar codigo de retiro autorizado',
  })
  pickupCode(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.pickupCode(
      user,
      readUuid(id, 'id'),
    );
  }

  @Post()
  @Roles('porter')
  @ApiOperation({
    summary: 'Registrar una entrega',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.deliveries.create(
      user,
      parseDeliveryCreate(body),
    );
  }

  @Post(':id/assign')
  @HttpCode(200)
  @Roles('porter')
  @ApiOperation({
    summary: 'Asignar una entrega a una unidad',
  })
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deliveries.assign(
      user,
      readUuid(id, 'id'),
      parseDeliveryAssign(body),
    );
  }

  @Post(':id/notify')
  @HttpCode(200)
  @Roles('porter')
  @ApiOperation({
    summary: 'Notificar una entrega al residente',
  })
  notify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateDeliveryNotifyBody(body);

    return this.deliveries.notify(
      user,
      readUuid(id, 'id'),
    );
  }

  @Post(':id/pickup')
  @HttpCode(200)
  @Roles('porter')
  @ApiOperation({
    summary: 'Registrar retiro mediante codigo',
  })
  pickup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deliveries.pickupByCode(
      user,
      readUuid(id, 'id'),
      parseDeliveryPickupCode(body),
    );
  }

}


