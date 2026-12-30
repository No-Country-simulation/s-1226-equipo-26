import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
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
  parseMembershipCreate,
  parseMembershipUpdate,
  parseMembershipPagination,
} from '../models/membership.model.js';

import {
  MembershipsService,
} from '../services/memberships.service.js';

@ApiTags('Memberships')
@ApiBearerAuth()
@Roles('admin')
@Controller('units/:id/memberships')
export class MembershipsController {
  constructor(
    @Inject(MembershipsService)
    private readonly memberships: MembershipsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Listar membresias de una unidad',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.memberships.list(
      user,
      readUuid(id, 'unitId'),
      parseMembershipPagination(query),
    );
  }

  @Post()
  @ApiOperation({
    summary: 'Crear membresia',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.memberships.create(
      user,
      readUuid(id, 'unitId'),
      parseMembershipCreate(body),
    );
  }

  @Patch(':membershipId')
  @ApiOperation({
    summary: 'Modificar las fechas de vigencia',
    description:
      'Permite corregir el inicio, cerrar, reducir o extender la vigencia ' +
      'sin generar superposiciones entre membresias ' +
      'de la misma persona en la unidad.',
  })
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('membershipId') membershipId: string,
    @Body() body: unknown,
  ) {
    return this.memberships.update(
      user,
      readUuid(id, 'unitId'),
      readUuid(membershipId, 'membershipId'),
      parseMembershipUpdate(body),
    );
  }
}
