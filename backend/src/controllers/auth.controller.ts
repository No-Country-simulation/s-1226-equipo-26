
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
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

import type {
  AuthSession,
} from '../models/auth-session.model.js';

import {
  SessionService,
} from '../services/session.service.js';

@ApiTags('Auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(SessionService)
    private readonly sessionService: SessionService,
  ) {}

  @Post('session')
  @HttpCode(200)
  @Roles('admin', 'porter', 'resident')
  @ApiOperation({
    summary: 'Resolver sesion y ambito del usuario',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        buildingId: {
          type: 'string',
          format: 'uuid',
        },
      },
    },
  })
  @ApiOkResponse({
    description: 'Sesion autenticada',
    schema: {
      type: 'object',

      required: [
        'accountId',
        'personId',
        'orgId',
        'appRoles',
        'buildingIds',
        'activeBuildingId',
      ],

      properties: {
        accountId: {
          type: 'string',
          format: 'uuid',
        },

        personId: {
          type: 'string',
          format: 'uuid',
        },

        orgId: {
          type: 'string',
          format: 'uuid',
        },

        appRoles: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'admin',
              'porter',
              'resident',
            ],
          },
        },

        buildingIds: {
          type: 'array',
          items: {
            type: 'string',
            format: 'uuid',
          },
        },

        activeBuildingId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
        },
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Solicitud invalida',
  })
  @ApiUnauthorizedResponse({
    description: 'Token ausente o invalido',
  })
  @ApiForbiddenResponse({
    description: 'Usuario o edificio no autorizado',
  })
  async resolveSession(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<AuthSession> {
    const buildingId =
      this.parseBuildingId(body);

    return this.sessionService.resolve(
      user,
      buildingId,
    );
  }

  private parseBuildingId(
    body: unknown,
  ): string | undefined {
    if (body === undefined) {
      return undefined;
    }

    if (
      body === null ||
      typeof body !== 'object' ||
      Array.isArray(body)
    ) {
      throw new BadRequestException(
        'El cuerpo debe ser un objeto',
      );
    }

    const data = body as Record<string, unknown>;

    if (data.buildingId === undefined) {
      return undefined;
    }

    if (
      typeof data.buildingId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        data.buildingId,
      )
    ) {
      throw new BadRequestException(
        'buildingId debe ser un UUID valido',
      );
    }

    return data.buildingId.toLowerCase();
  }
}
