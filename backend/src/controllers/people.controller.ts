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
  parsePersonCreate,
  parsePersonFilters,
  parsePersonUpdate,
} from '../models/person.model.js';

import {
  PeopleService,
} from '../services/people.service.js';

@ApiTags('People')
@ApiBearerAuth()
@Roles('admin')
@Controller('people')
export class PeopleController {
  constructor(
    @Inject(PeopleService)
    private readonly people: PeopleService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Listar personas',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.people.list(
      user,
      parsePersonFilters(query),
    );
  }

  @Post()
  @ApiOperation({
    summary: 'Crear persona',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.people.create(
      user,
      parsePersonCreate(body),
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Consultar persona',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.people.get(
      user,
      readUuid(id, 'id'),
    );
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Editar o desactivar persona',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.people.update(
      user,
      readUuid(id, 'id'),
      parsePersonUpdate(body),
    );
  }
}
