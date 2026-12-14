import { Test, TestingModule } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from '../services/health.service.js';

describe('HealthController', () => {
  let controller: HealthController;
  const healthService = { isDatabaseUp: vi.fn() };

  beforeEach(async () => {
    healthService.isDatabaseUp.mockReset();
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('responde ok cuando la base de datos contesta', async () => {
    healthService.isDatabaseUp.mockResolvedValue(true);

    await expect(controller.check()).resolves.toEqual({
      status: 'ok',
      database: 'up',
    });
  });

  it('responde 503 cuando la base de datos no contesta', async () => {
    healthService.isDatabaseUp.mockResolvedValue(false);

    await expect(controller.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
