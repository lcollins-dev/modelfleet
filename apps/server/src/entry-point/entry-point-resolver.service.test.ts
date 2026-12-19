import { SetMetadata } from '@nestjs/common';
import { DiscoveryService, ModuleRef, Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import { ENTRY_POINT_METADATA_KEY, EntryPoint } from './entry-point.decorator';

import { EntryPointResolverService } from './entry-point-resolver.service';
import { EntryPointThrottleService } from './throttle/entry-point-throttle.service';

import { EntryPointOptions, IEntryPoint, IEntryPointThrottles, Listener } from './entry-point';

class ManagementEntryPoint implements IEntryPoint {
  readonly listener: Listener = Listener.MANAGEMENT;
  readonly authGuard = { canActivate: () => Promise.resolve(true) };
  readonly exceptionFilter = { catch: () => undefined };
  readonly throttles: IEntryPointThrottles = {
    beforeAuth: { name: 'default', ttl: 60_000, limit: 100 },
    afterAuth: { name: 'keyed', ttl: 60_000, limit: 10 },
  };
}

class GatewayEntryPoint extends ManagementEntryPoint {
  override readonly listener: Listener = Listener.GATEWAY;
}

class RequestScopedEntryPoint extends ManagementEntryPoint {}

@EntryPoint(ManagementEntryPoint)
class FirstController {}

@EntryPoint(ManagementEntryPoint)
class SecondController {}

@EntryPoint(RequestScopedEntryPoint)
class RequestScopedController {}

@SetMetadata(ENTRY_POINT_METADATA_KEY, 'gateway')
class StaleController {}

class UndeclaredController {}

const management = new ManagementEntryPoint();
const gateway = new GatewayEntryPoint();

const managementFields = {
  listener: management.listener,
  authGuard: management.authGuard,
  exceptionFilter: management.exceptionFilter,
  throttles: management.throttles,
};

/** `instance` stands in for `ManagementEntryPoint`, which is also the management listener's unrouted entry point. */
const resolvedWith = async (instance: unknown = management, controllers: object[] = [FirstController]) => {
  const prepare = vi.fn(() => Promise.resolve());

  const instances = new Map<unknown, unknown>([
    [ManagementEntryPoint, instance],
    [GatewayEntryPoint, gateway],
  ]);

  const moduleRef = {
    get: (token: unknown) => {
      if (!instances.has(token)) {
        // Nest's `get` throws for a request-scoped or transient provider.
        throw new Error('Not resolvable statically');
      }

      return instances.get(token);
    },
  };

  const resolver = new EntryPointResolverService(
    { getControllers: () => controllers.map(metatype => ({ metatype })) } as unknown as DiscoveryService,
    moduleRef as unknown as ModuleRef,
    new Reflector(),
    { prepare } as unknown as EntryPointThrottleService,
    new EntryPointOptions({ [Listener.MANAGEMENT]: ManagementEntryPoint, [Listener.GATEWAY]: GatewayEntryPoint })
  );

  await resolver.onModuleInit();

  return { resolver, prepare };
};

describe('EntryPointResolverService', () => {
  it("resolves each controller's declared class, and each listener's unrouted one, to its provider", async () => {
    const { resolver } = await resolvedWith();

    expect(resolver.entryPointOf(FirstController)).toBe(management);
    expect(resolver.unroutedOn(Listener.MANAGEMENT)).toBe(management);
    expect(resolver.unroutedOn(Listener.GATEWAY)).toBe(gateway);
  });

  it('prepares each budget once, however many controllers and listeners share the entry point', async () => {
    const { prepare } = await resolvedWith(management, [FirstController, SecondController]);

    expect(prepare.mock.calls).toEqual([
      [management.throttles.beforeAuth],
      [management.throttles.afterAuth],
      [gateway.throttles.beforeAuth],
      [gateway.throttles.afterAuth],
    ]);
  });

  it.each([
    ['a listener the server does not have', { ...managementFields, listener: 'elsewhere' }],
    ['an auth guard that cannot activate', { ...managementFields, authGuard: {} }],
    ['a filter that cannot catch', { ...managementFields, exceptionFilter: null }],
    ['no budgets', { ...managementFields, throttles: {} }],
  ])('resolves nothing for a provider with %s', async (_case, impostor) => {
    const { resolver } = await resolvedWith(impostor);

    expect(resolver.isDeclared(FirstController)).toBe(true);
    expect(resolver.entryPointOf(FirstController)).toBeUndefined();
    expect(resolver.unroutedOn(Listener.MANAGEMENT)).toBeUndefined();
  });

  it('resolves nothing for a class Nest cannot hand over at boot, such as a request-scoped provider', async () => {
    const { resolver } = await resolvedWith(management, [RequestScopedController]);

    expect(resolver.isDeclared(RequestScopedController)).toBe(true);
    expect(resolver.entryPointOf(RequestScopedController)).toBeUndefined();
  });

  it('resolves nothing for a declaration that is not a class', async () => {
    const { resolver } = await resolvedWith(management, [StaleController]);

    expect(resolver.isDeclared(StaleController)).toBe(true);
    expect(resolver.entryPointOf(StaleController)).toBeUndefined();
  });

  it('reports a controller with no declaration as undeclared', async () => {
    const { resolver } = await resolvedWith(management, [UndeclaredController]);

    expect(resolver.isDeclared(UndeclaredController)).toBe(false);
    expect(resolver.entryPointOf(UndeclaredController)).toBeUndefined();
  });
});
