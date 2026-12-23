import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type {
  Page,
  PassPresentation,
  PassResponse,
  VisitCreated,
  VisitResponse,
} from '../models/visit-created.dto.js';
import {
  parsePageQuery,
  parseUuidParam,
  parseVisitCreate,
  parseVisitListQuery,
} from '../models/visit.dto.js';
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

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('resident', 'admin')
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<VisitResponse> {
    const result = await this.visitsService.cancel(
      user,
      parseUuidParam(id, 'id'),
    );

    // El mapeo ocurre después de que la tx terminó: un rechazo tipado igual
    // confirma los eventos de lo que sí ocurrió.
    if (result.kind === 'not_visible') {
      throw new NotFoundException();
    }
    if (result.kind === 'forbidden') {
      throw new ForbiddenException();
    }
    if (result.kind === 'conflict') {
      throw new ConflictException(
        result.reason === 'used_pass'
          ? 'La visita tiene un pase usado'
          : 'La visita ya no admite cancelación',
      );
    }
    return result.visit;
  }

  @Get()
  @Roles('resident')
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ): Promise<Page<VisitResponse>> {
    return this.visitsService.list(user, parseVisitListQuery(query));
  }

  @Get(':id/passes')
  @Roles('resident')
  async listPasses(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<Page<PassResponse>> {
    const result = await this.visitsService.listPasses(
      user,
      parseUuidParam(id, 'id'),
      parsePageQuery(query),
    );
    if (!result) {
      throw new NotFoundException();
    }
    return result;
  }

  @Get(':id/passes/:passId')
  @Roles('resident')
  async getPassPresentation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('passId') passId: string,
  ): Promise<PassPresentation> {
    const result = await this.visitsService.reconsultPass(
      user,
      parseUuidParam(id, 'id'),
      parseUuidParam(passId, 'passId'),
    );
    if (result.kind === 'no_visible') {
      throw new NotFoundException();
    }
    if (result.kind === 'no_vigente') {
      const message = {
        used: 'El pase ya fue utilizado',
        revoked: 'El pase fue revocado',
        expired: 'El pase está vencido',
        not_yet_valid: 'El pase aún no está vigente',
      }[result.reason];
      throw new ConflictException(message);
    }
    return result.presentation;
  }

  @Get(':id')
  @Roles('resident')
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<VisitResponse> {
    const result = await this.visitsService.getById(
      user,
      parseUuidParam(id, 'id'),
    );
    if (!result) {
      throw new NotFoundException();
    }
    return result;
  }
}
