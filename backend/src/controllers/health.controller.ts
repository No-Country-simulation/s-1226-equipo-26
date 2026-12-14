import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from '../services/health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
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
