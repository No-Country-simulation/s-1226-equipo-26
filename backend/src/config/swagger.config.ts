
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { sprint1Document } from './sprint1.openapi.js';
import {
  applyDeliveriesOpenApi,
} from './deliveries.openapi.js';
import {
  applyCoreOpenApi,
} from './core.openapi.js';

export function setupSwagger(app: INestApplication): void {

  // ==========================================
  // SWAGGER DE LA API IMPLEMENTADA
  // ==========================================

  const config = new DocumentBuilder()
    .setTitle('EdiFlow API')
    .setDescription(
      'API para la administración de edificios, residentes, visitas y accesos.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  applyCoreOpenApi(document);
  applyDeliveriesOpenApi(document);

  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: '/docs-json',
    swaggerOptions: {
      persistAuthorization: false,
    },
  });

  // ==========================================
  // CONTRATOS
  // ==========================================

  SwaggerModule.setup('docs-s1', app, sprint1Document, {
    jsonDocumentUrl: '/docs-s1-json',
    swaggerOptions: {
      persistAuthorization: false,
      supportedSubmitMethods: [],
    },
  });
}
