import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { NextFunction, Request, Response } from 'express';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConfigService } from '@/config/config.service';

import { WebAppModule } from './web-app.module';

import { IEntryPointRequest, Listener } from '@/entry-point/entry-point';

const INDEX_HTML = '<!doctype html><title>Modelfleet</title>';

const appServing = async (webRootPath: string): Promise<NestExpressApplication> => {
  const testingModule = await Test.createTestingModule({ imports: [WebAppModule] })
    .useMocker(token => (token === ConfigService ? { webRootPath } : undefined))
    .compile();

  const app = testingModule.createNestApplication<NestExpressApplication>({ logger: false });

  // Stands in for the stamp each listener sets in the running server.
  app.use((req: Request & IEntryPointRequest, _res: Response, next: NextFunction) => {
    req.listener = req.headers['x-listener'] === Listener.GATEWAY ? Listener.GATEWAY : Listener.MANAGEMENT;
    next();
  });

  await app.init();

  return app;
};

describe('WebAppModule', () => {
  let webRootPath: string;
  let app: NestExpressApplication;

  beforeAll(async () => {
    webRootPath = mkdtempSync(join(tmpdir(), 'modelfleet-web-'));
    writeFileSync(join(webRootPath, 'index.html'), INDEX_HTML);

    app = await appServing(webRootPath);
  });

  afterAll(async () => {
    await app.close();

    rmSync(webRootPath, { recursive: true, force: true });
  });

  it('serves the web app on the management listener', async () => {
    const response = await request(app.getHttpServer()).get('/sign-in').expect(200);

    expect(response.text).toBe(INDEX_HTML);
  });

  it.each(['/', '/sign-in', '/index.html'])('never serves %s on the gateway listener', async path => {
    const response = await request(app.getHttpServer()).get(path).set('x-listener', Listener.GATEWAY).expect(404);

    expect(response.text).not.toBe(INDEX_HTML);
  });

  it.each(['/api/v1/unknown', '/v1/unknown', '/mcp/unknown'])('leaves %s to the routes', async path => {
    const response = await request(app.getHttpServer()).get(path).expect(404);

    expect(response.text).not.toBe(INDEX_HTML);
  });
});

describe('WebAppModule without a built web app', () => {
  it('serves nothing when no web root is configured', async () => {
    const app = await appServing('');

    await request(app.getHttpServer()).get('/sign-in').expect(404);

    await app.close();
  });

  it('answers a client-side route 404 when the web root holds no index', async () => {
    const webRootPath = mkdtempSync(join(tmpdir(), 'modelfleet-web-'));
    const app = await appServing(webRootPath);

    await request(app.getHttpServer()).get('/sign-in').expect(404);

    await app.close();
    rmSync(webRootPath, { recursive: true, force: true });
  });
});
