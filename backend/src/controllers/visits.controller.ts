import {
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Post,
} from '@nestjs/common';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type { VisitCreated } from '../models/visit-created.dto.js';
import { parseVisitCreate } from '../models/visit.dto.js';
import { VisitsService } from '../services/visits.service.js';

@Controller('visits')
export class VisitsController {
  constructor(
    @Inject(VisitsService)
    private readonly visitsService: VisitsService,
  ) {}

  @Post()
  @Roles('resident')
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<VisitCreated> {
    const input = parseVisitCreate(body, new Date());
    const result = await this.visitsService.create(user, input);

    // El mapeo deliberadamente ocurre después de que RlsContextService.run
    // terminó. Los errores de creación no se capturan: propagan y revierten.
    if (result.kind === 'forbidden') {
      throw new ForbiddenException();
    }
    return { items: result.items };
  }
}
