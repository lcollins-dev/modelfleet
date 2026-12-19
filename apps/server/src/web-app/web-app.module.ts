import { Module, NotFoundException, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Express, NextFunction, Request, Response, Router, static as serveStatic } from 'express';

import { ConfigService } from '@/config/config.service';

import { IEntryPointRequest, Listener } from '@/entry-point/entry-point';

/** Left to the routes, so an unknown API path answers a JSON 404 rather than the web app. */
const ROUTED_PATHS = ['/api', '/v1', '/mcp'];

const INDEX_FILE = 'index.html';

/**
 * Serves the built web app, and falls back to its index for client-side routes, on the management listener alone.
 * Mounted from `onModuleInit`, which Nest calls after registering every route, so a route always wins.
 */
@Module({})
export class WebAppModule implements OnModuleInit {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpAdapterHost: HttpAdapterHost
  ) {}

  onModuleInit(): void {
    const root = this.configService.webRootPath;

    if (root === '') {
      return;
    }

    const router = Router();

    router.use(ROUTED_PATHS, (_request: Request, _response: Response, next: NextFunction) => {
      next('router');
    });
    router.use(serveStatic(root));
    router.get('{*path}', (_request: Request, response: Response, next: NextFunction) => {
      response.sendFile(INDEX_FILE, { root }, (error?: Error) => {
        if (error !== undefined) {
          next(new NotFoundException());
        }
      });
    });

    const app = this.httpAdapterHost.httpAdapter.getInstance<Express>();

    app.use((request: Request & IEntryPointRequest, response: Response, next: NextFunction) => {
      if (request.listener === Listener.MANAGEMENT) {
        router(request, response, next);

        return;
      }

      next();
    });
  }
}
