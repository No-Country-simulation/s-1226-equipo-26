import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { CurrentUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import {
  parseCheckInInput,
  parseCheckOutInput,
  type AccessEventResponse,
} from '../models/access-event.dto.js';
import type { QrPassRejection } from '../models/qr-pass.dto.js';
import {
  AccessEventsService,
  type CheckOutRejection,
} from '../services/access-events.service.js';

function mapCheckInRejection(rejection: QrPassRejection): never {
  if (rejection.reason === 'malformed') {
    throw new BadRequestException({
      statusCode: 400,
      message: rejection.reason,
      code: rejection.reason,
    });
  }
  if (rejection.reason === 'not_found') {
    throw new NotFoundException();
  }
  if (rejection.reason === 'no_active_shift') {
    throw new ForbiddenException();
  }
  if (rejection.reason === 'used') {
    throw new ConflictException({
      statusCode: 409,
      message: rejection.reason,
      code: rejection.reason,
      // consume solo adjunta estos detalles tras autorizar el ámbito.
      ...(rejection.usedAt ? { usedAt: rejection.usedAt.toISOString() } : {}),
      ...(rejection.validatedByStaffId
        ? { validatedByStaffId: rejection.validatedByStaffId }
        : {}),
    });
  }
  if (
    rejection.reason === 'tampered' ||
    rejection.reason === 'building_mismatch' ||
    rejection.reason === 'unit_mismatch' ||
    rejection.reason === 'expired' ||
    rejection.reason === 'not_yet_valid' ||
    rejection.reason === 'revoked'
  ) {
    throw new ConflictException({
      statusCode: 409,
      message: rejection.reason,
      code: rejection.reason,
    });
  }

  throw new Error('Rechazo de consumo desconocido');
}

function mapCheckOutRejection(rejection: CheckOutRejection): never {
  if (rejection.reason === 'not_found') {
    // El mismo 409 genérico para inexistente/ajeno/out/cerrado/perdedor.
    throw new ConflictException();
  }
  if (rejection.reason === 'no_active_shift') {
    throw new ForbiddenException();
  }
  throw new Error('Rechazo de cierre desconocido');
}

@Controller('access-events')
export class AccessEventsController {
  constructor(
    @Inject(AccessEventsService)
    private readonly accessEvents: AccessEventsService,
  ) {}

  @Post('check-in')
  @Roles('porter')
  async checkIn(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<AccessEventResponse> {
    const input = parseCheckInInput(body);
    const result = await this.accessEvents.checkIn(user, input, randomUUID());

    // El mapeo HTTP queda fuera de RlsContextService.run.
    if (result.kind === 'checked_in') {
      return result.entry;
    }
    return mapCheckInRejection(result);
  }

  @Post(':id/check-out')
  @HttpCode(200)
  @Roles('porter')
  async checkOut(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<{ entry: AccessEventResponse; exit: AccessEventResponse }> {
    const normalizedId = parseCheckOutInput(id, request.headers);
    const result = await this.accessEvents.checkOut(user, normalizedId);

    // Todo mapeo HTTP queda fuera de RlsContextService.run; los errores propagan.
    if (result.kind === 'checked_out') {
      return { entry: result.entry, exit: result.exit };
    }
    return mapCheckOutRejection(result);
  }
}
