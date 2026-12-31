import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { parseTodayVisitsQuery } from '../models/porteria.dto.js';
import type { VisitResponse } from '../models/visit-created.dto.js';
import { PorteriaService } from '../services/porteria.service.js';

@Controller('porteria')
export class PorteriaController {
  constructor(
    @Inject(PorteriaService)
    private readonly porteria: PorteriaService,
  ) {}

  @Get('board')
  @Roles('porter')
  async getBoard(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    const { buildingId } = parseTodayVisitsQuery(query);
    const result = await this.porteria.getBoard(user, buildingId);
    if (result.kind === 'forbidden') throw new ForbiddenException();
    return result.board;
  }

  @Get('visits/today')
  @Roles('porter')
  async getTodayVisits(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ): Promise<VisitResponse[]> {
    const { buildingId } = parseTodayVisitsQuery(query);
    const result = await this.porteria.getTodayVisits(user, buildingId);

    // El mapeo HTTP queda fuera de RlsContextService.run.
    // 403 uniforme: edificio inexistente, de otra org, sin turno o turno vencido.
    if (result.kind === 'forbidden') {
      throw new ForbiddenException();
    }
    return result.visits;
  }
}
