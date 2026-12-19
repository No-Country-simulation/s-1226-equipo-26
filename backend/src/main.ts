import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { setupSwagger } from './config/swagger.config.js';

async function bootstrap() {
  const env = loadEnv();

  const app = await NestFactory.create(AppModule);

  app.enableShutdownHooks();
  const corsOriginsRaw = process.env.CORS_ORIGINS?.trim();
  const corsOrigins = corsOriginsRaw
    ? corsOriginsRaw.split(',').map((o) => o.trim()).filter(Boolean)
    : ['http://localhost:3000', 'http://127.0.0.1:3000'];

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  if (process.env.NODE_ENV !== 'production') {
    setupSwagger(app);
  }

  await app.listen(env.port);
}

await bootstrap();
