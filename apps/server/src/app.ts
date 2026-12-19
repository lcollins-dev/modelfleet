import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Express, NextFunction, Request, Response, json } from 'express';
import helmet from 'helmet';
import { Logger as PinoLogger } from 'nestjs-pino';
import { IncomingMessage, Server, createServer } from 'node:http';
import { initializeTransactionalContext } from 'typeorm-transactional';

import { ConfigService } from './config/config.service';
import { GatewayListenerService } from './gateway/gateway-listener.service';

import { AppModule } from './app.module';

import { parseAgentMessage } from './core/agent/agent-message-parser';
import { AgentWsAdapter } from './core/agent/agent-ws.adapter';
import { IEntryPointRequest, Listener } from './entry-point/entry-point';

export const createApp = async (): Promise<NestExpressApplication> => {
  initializeTransactionalContext();

  // Nest exits the process itself on a provider that throws unless this is off, which would take
  // the bootstrap error handling in main.ts with it.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    abortOnError: false,
    // A shutdown waits on the listener closing, which an open event stream would otherwise hold off for good.
    forceCloseConnections: true,
  });
  app.useLogger(app.get(PinoLogger));

  app.useWebSocketAdapter(new AgentWsAdapter(app, { messageParser: parseAgentMessage }));

  return app;
};

export const applyGlobalMiddleware = (app: NestExpressApplication): void => {
  const configService = app.get(ConfigService);

  // The address throttles key on req.ip, which names the proxy rather than the client unless the proxy is trusted.
  app.set('trust proxy', configService.trustProxy);

  // Both listeners share this Express instance. `listenGateway` stamps its own requests before Express sees them.
  app.use((request: Request & IEntryPointRequest, _response: Response, next: NextFunction) => {
    request.listener ??= Listener.MANAGEMENT;

    next();
  });

  const gatewayJson = json({ limit: configService.gatewayRequestMaxSizeJson });

  // Registered before Nest's own parser, so a gateway body is read to the gateway's limit rather than the API's.
  app.use((request: Request & IEntryPointRequest, response: Response, next: NextFunction) => {
    if (request.listener === Listener.GATEWAY) {
      gatewayJson(request, response, next);

      return;
    }

    next();
  });

  app.use(helmet());
  app.useBodyParser('json', { limit: configService.requestMaxSizeJson });
};

/** A second socket over the same Express instance, stamping each request so a route can be refused on the wrong one. */
export const listenGateway = (app: NestExpressApplication, port: number): Promise<Server> => {
  const handler = app.get(HttpAdapterHost).httpAdapter.getInstance<Express>();

  const server = createServer((request: IncomingMessage & IEntryPointRequest, response) => {
    request.listener = Listener.GATEWAY;

    handler(request, response);
  });

  app.get(GatewayListenerService).hold(server);

  return new Promise<Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
};
