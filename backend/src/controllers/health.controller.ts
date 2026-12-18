
import {
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import { HealthService } from '../services/health.service.js';

import { Public } from '../decorators/public.decorator.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Consultar el estado de la API',
    description: 'Verifica la disponibilidad de PostgreSQL.',
  })
  @ApiOkResponse({
    description: 'API y base de datos disponibles',
    schema: {
      type: 'object',
      required: ['status', 'database'],
      properties: {
        status: {
          type: 'string',
          enum: ['ok'],
          example: 'ok',
        },
        database: {
          type: 'string',
          enum: ['up'],
          example: 'up',
        },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'Base de datos no disponible',
    schema: {
      type: 'object',
      required: ['status', 'database'],
      properties: {
        status: {
          type: 'string',
          enum: ['error'],
          example: 'error',
        },
        database: {
          type: 'string',
          enum: ['down'],
          example: 'down',
        },
      },
    },
  })
  async check() {
    if (await this.healthService.isDatabaseUp()) {
      return { status: 'ok', database: 'up' };
    }

    throw new ServiceUnavailableException({
      status: 'error',
      database: 'down',
    });
  }
}
