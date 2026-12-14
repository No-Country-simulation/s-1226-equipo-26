import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';

async function bootstrap() {
  // Falla rápido y con un mensaje claro si falta alguna variable requerida.
  const env = loadEnv();

  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(env.port);
}
await bootstrap();
