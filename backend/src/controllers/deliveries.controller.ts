import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Header,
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

}


