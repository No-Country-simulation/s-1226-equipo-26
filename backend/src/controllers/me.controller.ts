import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { MeService, type MyUnitResponse } from '../services/me.service.js';

@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(
    @Inject(MeService)
    private readonly me: MeService,
  ) {}

  @Get('units')
  @Roles('resident')
  @ApiOperation({ summary: 'Listar mis unidades vigentes' })
  listUnits(@CurrentUser() user: AuthenticatedUser): Promise<MyUnitResponse[]> {
    return this.me.listUnits(user);
  }
}
