import {
  RequestMethod,
  VERSION_NEUTRAL,
  type INestApplication,
} from '@nestjs/common';
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
} from '@nestjs/core';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authHeader, issueTestToken } from './support/auth.js';
import { loadExampleEnv } from './support/example-env.js';
import { createTestApp } from './support/test-app.js';

const PATH_METADATA = 'path';
const METHOD_METADATA = 'method';
const VERSION_METADATA = '__version__';

function discoverRoutes(
  app: INestApplication,
): Array<{ method: string; path: string }> {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const routes: Array<{ method: string; path: string }> = [];
  for (const wrapper of discovery.getControllers()) {
    const instance = wrapper.instance as object | undefined;
    if (!instance || !wrapper.metatype) continue;
    const base = String(
      Reflect.getMetadata(PATH_METADATA, wrapper.metatype) ?? '',
    );
    const version = Reflect.getMetadata(VERSION_METADATA, wrapper.metatype) as
      string | typeof VERSION_NEUTRAL | undefined;
    const versionPrefix =
      typeof version === 'string' ? `v${version}` : undefined;
    const prototype = Object.getPrototypeOf(instance) as object;
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[name] as object;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as
        string | undefined;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as
        RequestMethod | undefined;
      if (path === undefined || method === undefined) continue;
      const fullPath =
        `/${[versionPrefix, base, path].filter((part) => part && part !== '/').join('/')}`
          .replace(/\/+/g, '/')
          .replace(/:[^/]+/g, 'x');
      routes.push({
        method: RequestMethod[method]!.toLowerCase(),
        path: fullPath,
      });
    }
  }
  return routes;
}

describe('authentication on every endpoint', () => {
  let app: INestApplication;
  const env = loadExampleEnv();

  beforeAll(async () => {
    app = await createTestApp({ imports: [DiscoveryModule] });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 401 on every controller route without a token', async () => {
    const routes = discoverRoutes(app);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    for (const route of routes) {
      const response = await (
        request(app.getHttpServer()) as unknown as Record<
          string,
          (path: string) => request.Test
        >
      )[route.method]!(route.path);
      expect({ route, status: response.status }).toEqual({
        route,
        status: 401,
      });
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.body.code).toBe('UNAUTHORIZED');
    }
  });

  it.each(['/docs', '/docs-json'])(
    'requires a bearer or basic token on Swagger route %s',
    async (path) => {
      const anonymous = await request(app.getHttpServer()).get(path);
      expect(anonymous.status).toBe(401);

      const bearer = await request(app.getHttpServer())
        .get(path)
        .set(authHeader());
      expect([200, 301]).toContain(bearer.status);

      const basic = await request(app.getHttpServer())
        .get(path)
        .set(
          'authorization',
          `Basic ${Buffer.from(`reviewer:${issueTestToken()}`).toString('base64')}`,
        );
      expect([200, 301]).toContain(basic.status);
    },
  );

  it('gives Swagger UI back the token from the Basic login', async () => {
    const token = issueTestToken();
    const anonymous = await request(app.getHttpServer()).get('/docs/token');
    expect(anonymous.status).toBe(401);

    const basic = await request(app.getHttpServer())
      .get('/docs/token')
      .set(
        'authorization',
        `Basic ${Buffer.from(`reviewer:${token}`).toString('base64')}`,
      );
    expect(basic.status).toBe(200);
    expect(basic.text).toBe(token);
    expect(basic.headers['cache-control']).toBe('no-store');
  });

  it('does not serve YAML docs', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-yaml')
      .set(authHeader());
    expect(response.status).toBe(404);
  });

  it('accepts a valid token', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .set(authHeader());
    expect(response.status).toBe(200);
  });

  const invalidTokens: Array<[string, () => string]> = [
    [
      'wrong secret',
      () => issueTestToken({ secret: 'another-secret-another-secret-0000' }),
    ],
    ['wrong issuer', () => issueTestToken({ issuer: 'someone-else' })],
    ['wrong audience', () => issueTestToken({ audience: 'other-api' })],
    ['expired', () => issueTestToken({ ttlSeconds: -60 })],
    [
      'no expiry',
      () =>
        jwt.sign({ sub: 'x' }, env.JWT_SECRET!, {
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
        }),
    ],
    [
      'alg none',
      () =>
        jwt.sign({ sub: 'x', exp: Math.floor(Date.now() / 1000) + 60 }, '', {
          algorithm: 'none',
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
        }),
    ],
    ['garbage', () => 'not-a-jwt'],
  ];

  it.each(invalidTokens)(
    'rejects a token with %s',
    async (_name, createToken) => {
      const response = await request(app.getHttpServer())
        .get('/health/live')
        .set(authHeader(createToken()));
      expect(response.status).toBe(401);
    },
  );

  it('rejects a non-bearer scheme on API routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .set(
        'authorization',
        `Basic ${Buffer.from(`u:${issueTestToken()}`).toString('base64')}`,
      );
    expect(response.status).toBe(401);
  });
});
