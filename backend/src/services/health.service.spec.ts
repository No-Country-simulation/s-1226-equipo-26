import { Test } from '@nestjs/testing';
import { HealthService } from './health.service.js';
import { PrismaService } from './prisma.service.js';

describe('HealthService', () => {
  let service: HealthService;
  const prisma = { $queryRaw: vi.fn() };

  beforeEach(async () => {
    prisma.$queryRaw.mockReset();
    const moduleRef = await Test.createTestingModule({
      providers: [HealthService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = moduleRef.get(HealthService);
  });

  it('informa la base arriba cuando responde la consulta', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    await expect(service.isDatabaseUp()).resolves.toBe(true);
  });

  it('informa la base caída cuando la consulta falla', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('connection refused'));

    await expect(service.isDatabaseUp()).resolves.toBe(false);
  });
});
