import {
  ArgumentsHost,
  Controller,
  ExceptionFilter,
  ExecutionContext,
  Get,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EntryPoint } from './entry-point.decorator';

import { EntryPointModule } from './entry-point.module';

import { IEntryPoint, IEntryPointRequest, IEntryPointThrottles, Listener } from './entry-point';

class ShapeFilter implements ExceptionFilter {
  constructor(private readonly shape: string) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const message = exception instanceof HttpException ? exception.message : '';

    host.switchToHttp().getResponse<Response>().status(status).json({ shape: this.shape, message });
  }
}

class RefusingGuard {
  canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.switchToHttp().getRequest<Request>().headers['x-refuse'] !== undefined) {
      throw new UnauthorizedException('Refused');
    }

    return Promise.resolve(true);
  }
}

@Injectable()
class ManagementEntryPoint implements IEntryPoint {
  readonly listener = Listener.MANAGEMENT;
  readonly authGuard = new RefusingGuard();
  readonly exceptionFilter = new ShapeFilter('management');
  readonly throttles: IEntryPointThrottles = {
    beforeAuth: { name: 'default', ttl: 60_000, limit: 100 },
    afterAuth: null,
  };
}

@Injectable()
class GatewayEntryPoint implements IEntryPoint {
  readonly listener = Listener.GATEWAY;
  readonly authGuard = new RefusingGuard();
  readonly exceptionFilter = new ShapeFilter('gateway');
  readonly throttles: IEntryPointThrottles = {
    beforeAuth: { name: 'gateway-address', ttl: 60_000, limit: 100 },
    afterAuth: { name: 'gateway', ttl: 60_000, limit: 2 },
  };
}

/** Shares the management listener without being its unrouted entry point, so its shape shows the route's own was used. */
@Injectable()
class KeyedEntryPoint implements IEntryPoint {
  readonly listener = Listener.MANAGEMENT;
  readonly authGuard = new RefusingGuard();
  readonly exceptionFilter = new ShapeFilter('keyed');
  readonly throttles: IEntryPointThrottles = {
    beforeAuth: { name: 'keyed-address', ttl: 60_000, limit: 100 },
    afterAuth: { name: 'keyed', ttl: 60_000, limit: 1 },
  };
}

@EntryPoint(ManagementEntryPoint)
@Controller('managed')
class ManagedController {
  @Get()
  get(): { served: string } {
    return { served: 'managed' };
  }
}

@EntryPoint(GatewayEntryPoint)
@Controller('inference')
class InferenceController {
  @Get()
  get(): { served: string } {
    return { served: 'inference' };
  }
}

@EntryPoint(KeyedEntryPoint)
@Controller('keyed')
class KeyedController {
  @Get()
  get(): { served: string } {
    return { served: 'keyed' };
  }
}

describe('EntryPointModule', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [
        EntryPointModule.forRoot({
          unrouted: { [Listener.MANAGEMENT]: ManagementEntryPoint, [Listener.GATEWAY]: GatewayEntryPoint },
        }),
      ],
      controllers: [ManagedController, InferenceController, KeyedController],
      providers: [ManagementEntryPoint, GatewayEntryPoint, KeyedEntryPoint],
    }).compile();

    app = testingModule.createNestApplication<NestExpressApplication>({ logger: false });

    // Stands in for the stamp each listener sets in the running server.
    app.use((req: Request & IEntryPointRequest, _res: Response, next: NextFunction) => {
      req.listener = req.headers['x-listener'] === Listener.GATEWAY ? Listener.GATEWAY : Listener.MANAGEMENT;
      next();
    });

    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves a route on the listener its entry point names', async () => {
    const response = await request(app.getHttpServer()).get('/managed').expect(200);

    expect(response.body).toEqual({ served: 'managed' });
  });

  it('answers a route on the other listener as an unknown path, in the shape of the listener that took it', async () => {
    const response = await request(app.getHttpServer()).get('/inference?page=2').expect(404);

    expect(response.body).toEqual({ shape: 'management', message: 'Cannot GET /inference?page=2' });
  });

  it('answers a path no route matched in the shape of the listener that took it', async () => {
    const response = await request(app.getHttpServer()).get('/unknown').set('x-listener', Listener.GATEWAY).expect(404);

    expect(response.body).toMatchObject({ shape: 'gateway' });
  });

  it("answers a refusal from a route's auth in its own entry point's shape, not the listener's", async () => {
    const response = await request(app.getHttpServer()).get('/keyed').set('x-refuse', 'yes').expect(401);

    expect(response.body).toEqual({ shape: 'keyed', message: 'Refused' });
  });

  it("answers a spent budget in the route's own entry point's shape, not the listener's", async () => {
    const server = app.getHttpServer();

    await request(server).get('/keyed').expect(200);

    const refused = await request(server).get('/keyed').expect(429);

    expect(refused.body).toMatchObject({ shape: 'keyed' });
    expect(refused.headers['retry-after-keyed']).toBeDefined();
  });
});
