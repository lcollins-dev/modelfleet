import { Controller, Injectable, Logger, SetMetadata, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ENTRY_POINT_METADATA_KEY, EntryPoint } from './entry-point.decorator';

import { EntryPointModule } from './entry-point.module';

import { IEntryPoint, IEntryPointThrottles, Listener } from './entry-point';

@Injectable()
class ManagementEntryPoint implements IEntryPoint {
  readonly listener: Listener = Listener.MANAGEMENT;
  readonly authGuard = { canActivate: () => Promise.resolve(true) };
  readonly exceptionFilter = { catch: () => undefined };
  readonly throttles: IEntryPointThrottles = {
    beforeAuth: { name: 'default', ttl: 60_000, limit: 100 },
    afterAuth: null,
  };
}

@Injectable()
class GatewayEntryPoint extends ManagementEntryPoint {
  override readonly listener: Listener = Listener.GATEWAY;
}

class UnprovidedEntryPoint extends ManagementEntryPoint {}

@Injectable()
class NotAnEntryPoint {}

@EntryPoint(ManagementEntryPoint)
@Controller('declared')
class DeclaredController {}

@Controller('forgotten')
class ForgottenController {}

@EntryPoint(UnprovidedEntryPoint)
@Controller('unprovided')
class UnprovidedController {}

@SetMetadata(ENTRY_POINT_METADATA_KEY, NotAnEntryPoint)
@Controller('impostor')
class ImpostorController {}

const UNROUTED = { [Listener.MANAGEMENT]: ManagementEntryPoint, [Listener.GATEWAY]: GatewayEntryPoint };

const booted = async (controllers: Type[], unrouted: Record<Listener, Type<IEntryPoint>> = UNROUTED): Promise<void> => {
  const testingModule = await Test.createTestingModule({
    imports: [EntryPointModule.forRoot({ unrouted })],
    controllers,
    providers: [ManagementEntryPoint, GatewayEntryPoint, NotAnEntryPoint],
  }).compile();

  const app = testingModule.createNestApplication({ logger: false });

  await app.init();
  await app.close();
};

describe('EntryPointCheckService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets an app start when every controller and listener resolves its entry point', async () => {
    await expect(booted([DeclaredController])).resolves.toBeUndefined();
  });

  it('stops the app starting, naming each controller that declares no entry point', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(booted([DeclaredController, ForgottenController])).rejects.toThrow(
      'No entry point declared on: ForgottenController'
    );
    expect(logged).toHaveBeenCalledWith(
      { problems: ['No entry point declared on: ForgottenController'] },
      expect.any(String)
    );
  });

  it('stops the app starting while a declared class is no entry point provider', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(booted([DeclaredController, UnprovidedController, ImpostorController])).rejects.toThrow(
      'Declared entry point is not a singleton provider implementing IEntryPoint on: UnprovidedController, ImpostorController'
    );
  });

  it("stops the app starting while a listener's unrouted entry point serves the other listener", async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(
      booted([DeclaredController], {
        [Listener.MANAGEMENT]: ManagementEntryPoint,
        [Listener.GATEWAY]: ManagementEntryPoint,
      })
    ).rejects.toThrow('Unrouted entry point ManagementEntryPoint serves the management listener, not gateway');
  });

  it("stops the app starting while a listener's unrouted entry point is not a provider", async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(
      booted([DeclaredController], {
        [Listener.MANAGEMENT]: UnprovidedEntryPoint,
        [Listener.GATEWAY]: GatewayEntryPoint,
      })
    ).rejects.toThrow(
      'Unrouted entry point UnprovidedEntryPoint for the management listener is not a singleton provider implementing IEntryPoint'
    );
  });
});
