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
  StaffService,
} from '../services/staff.service.js';

@ApiTags('Staff')
@ApiBearerAuth()
@Roles('admin')
@Controller('staff')
export class StaffController {
  constructor(
    @Inject(StaffService)
    private readonly staffService: StaffService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Listar asignaciones de personal',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.staffService.list(user, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Crear asignación de personal',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.staffService.create(user, body);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Consultar asignación de personal',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.staffService.get(user, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Editar o desactivar personal',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.staffService.update(
      user,
      id,
      body,
    );
  }

  @Get(':id/shifts')
  @ApiOperation({
    summary: 'Consultar turnos del personal',
  })
  listShifts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.staffService.listShifts(
      user,
      id,
      query,
    );
  }

  @Post(':id/shifts')
  @ApiOperation({
    summary: 'Crear turno',
  })
  createShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.staffService.createShift(
      user,
      id,
      body,
    );
  }

  @Patch(':id/shifts/:shiftId')
  @ApiOperation({
    summary: 'Modificar turno',
  })
  updateShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('shiftId') shiftId: string,
    @Body() body: unknown,
  ) {
    return this.staffService.updateShift(
      user,
      id,
      shiftId,
      body,
    );
  }
}
