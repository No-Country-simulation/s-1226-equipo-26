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
  parseBuildingCreate,
  parseBuildingUpdate,
  parseTowerCreate,
} from '../models/building.model.js';

import {
  readPagination,
  readUuid,
} from '../models/core-validation.model.js';

import {
  BuildingsService,
} from '../services/buildings.service.js';

@ApiTags('Buildings')
@ApiBearerAuth()
@Roles('admin')
@Controller('buildings')
export class BuildingsController {
  constructor(
    @Inject(BuildingsService)
    private readonly buildings: BuildingsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Listar edificios',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.buildings.list(
      user,
      readPagination(query),
    );
  }

  @Post()
  @ApiOperation({
    summary: 'Crear edificio',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.buildings.create(
      user,
      parseBuildingCreate(body),
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Consultar edificio',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.buildings.get(
      user,
      readUuid(id, 'id'),
    );
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Editar edificio',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.buildings.update(
      user,
      readUuid(id, 'id'),
      parseBuildingUpdate(body),
    );
  }

  @Get(':id/towers')
  @ApiOperation({
    summary: 'Listar torres del edificio',
  })
  listTowers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.buildings.listTowers(
      user,
      readUuid(id, 'buildingId'),
    );
  }

  @Post(':id/towers')
  @ApiOperation({
    summary: 'Crear torre',
  })
  createTower(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = parseTowerCreate(body);

    return this.buildings.createTower(
      user,
      readUuid(id, 'buildingId'),
      input.name,
    );
  }
}
