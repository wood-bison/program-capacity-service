import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  docsAuthMiddleware,
  docsTokenHandler,
} from './auth/docs-auth.middleware.js';
import { TokenVerifier } from './auth/token-verifier.service.js';
import { ShutdownService } from './common/lifecycle/shutdown.service.js';
import { httpMetricsMiddleware } from './observability/metrics/http-metrics.middleware.js';
import { MetricsService } from './observability/metrics/metrics.service.js';

const DOCS_PATH = 'docs';
const DOCS_JSON_PATH = 'docs-json';
const DOCS_TOKEN_PATH = `/${DOCS_PATH}/token`;

// The browser already sent the token as the Basic password to open /docs.
// Swagger UI reads it back once and uses it for "Try it out".
// location.origin keeps the URL free of user:password, which fetch() rejects.
const AUTHORIZE_WITH_LOGIN_TOKEN = `
fetch(new URL('${DOCS_TOKEN_PATH}', location.origin), { cache: 'no-store' })
  .then((response) => (response.ok ? response.text() : ''))
  .then((token) => {
    if (!token) return;
    const authorize = () =>
      window.ui
        ? window.ui.preauthorizeApiKey('bearer', token)
        : setTimeout(authorize, 100);
    authorize();
  })
  .catch(() => {});
`;

export function configureHttp(app: NestExpressApplication): void {
  app.enableVersioning({ type: VersioningType.URI });
  app.disable('x-powered-by');
  app.use(app.get(ShutdownService).connectionCloseMiddleware);
  app.use(httpMetricsMiddleware(app.get(MetricsService)));
  setupSwagger(app);
}

function setupSwagger(app: NestExpressApplication): void {
  app.use(
    [DOCS_PATH, DOCS_JSON_PATH].map((path) => `/${path}`),
    docsAuthMiddleware(app.get(TokenVerifier)),
  );
  app.use(DOCS_TOKEN_PATH, docsTokenHandler);
  const config = new DocumentBuilder()
    .setTitle('Program Capacity Service')
    .setDescription(
      'Reserve and release program credit capacity. All amounts are decimal strings in major units.',
    )
    .setVersion('1')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();
  SwaggerModule.setup(
    DOCS_PATH,
    app,
    () =>
      SwaggerModule.createDocument(app, config, {
        operationIdFactory: (_controllerKey, methodKey) => methodKey,
      }),
    {
      jsonDocumentUrl: DOCS_JSON_PATH,
      raw: ['json'],
      customJsStr: AUTHORIZE_WITH_LOGIN_TOKEN,
    },
  );
}
