import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { setupSwagger } from './config/swagger.config.js';

async function bootstrap() {
  const env = loadEnv();

  const app = await NestFactory.create(AppModule);

  app.enableShutdownHooks();

  if (process.env.NODE_ENV !== 'production') {
    setupSwagger(app);
  }

  await app.listen(env.port);
}

await bootstrap();
