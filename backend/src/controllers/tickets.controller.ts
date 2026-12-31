import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { readUuid } from '../models/core-validation.model.js';
import {
  parseTicketAssign,
  parseTicketComment,
  parseTicketCreate,
  parseTicketFilters,
  parseTicketStatus,
} from '../models/ticket.model.js';
import { TicketsService } from '../services/tickets.service.js';

// Las anotaciones Swagger/OpenAPI de tickets son el alcance de T-08.
@Controller('tickets')
export class TicketsController {
  constructor(
    @Inject(TicketsService)
    private readonly tickets: TicketsService,
  ) {}

  @Post()
  @Roles('admin', 'resident', 'porter')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.tickets.create(user, parseTicketCreate(body));
  }

  @Get()
  @Roles('admin', 'resident')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.tickets.list(user, parseTicketFilters(query));
  }

  @Get(':id')
  @Roles('admin', 'resident')
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const ticket = await this.tickets.getById(
      user,
      readUuid(id, 'id'),
    );

    if (!ticket) {
      throw new NotFoundException('Ticket no encontrado');
    }

    return ticket;
  }

  @Patch(':id/assign')
  @HttpCode(200)
  @Roles('admin')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.assign(
      user,
      readUuid(id, 'id'),
      parseTicketAssign(body),
    );
  }

  @Patch(':id/status')
  @HttpCode(200)
  @Roles('admin')
  changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.changeStatus(
      user,
      readUuid(id, 'id'),
      parseTicketStatus(body),
    );
  }

  @Post(':id/comments')
  @Roles('admin', 'resident')
  addComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.tickets.addComment(
      user,
      readUuid(id, 'id'),
      parseTicketComment(body),
    );
  }
}
