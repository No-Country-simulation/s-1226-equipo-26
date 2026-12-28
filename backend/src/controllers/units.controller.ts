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
  parseUnitCreate,
  parseUnitFilters,
  parseUnitUpdate,
} from '../models/unit.model.js';

import {
  UnitsService,
} from '../services/units.service.js';

@ApiTags('Units')
@ApiBearerAuth()
@Controller('units')
export class UnitsController {
  constructor(
    @Inject(UnitsService)
    private readonly units: UnitsService,
  ) {}

  // ==========================================
  // LISTAR UNIDADES
  // ==========================================

  @Get()
  @Roles('admin', 'porter')
  @ApiOperation({
    summary: 'Listar unidades autorizadas',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.units.list(
      user,
      parseUnitFilters(query),
    );
  }

  // ==========================================
  // CREAR UNIDAD
  // ==========================================

  @Post()
  @Roles('admin')
  @ApiOperation({
    summary: 'Crear unidad',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.units.create(
      user,
      parseUnitCreate(body),
    );
  }

  // ==========================================
  // CONSULTAR UNIDAD
  // ==========================================

  @Get(':id')
  @Roles('admin', 'porter')
  @ApiOperation({
    summary: 'Consultar unidad autorizada',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.units.get(
      user,
      readUuid(id, 'id'),
    );
  }

  // ==========================================
  // EDITAR UNIDAD
  // ==========================================

  @Patch(':id')
  @Roles('admin')
  @ApiOperation({
    summary: 'Editar o desactivar unidad',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.units.update(
      user,
      readUuid(id, 'id'),
      parseUnitUpdate(body),
    );
  }
}
