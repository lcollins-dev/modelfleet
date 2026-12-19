import { ArgumentsHost, Logger, NotFoundException } from '@nestjs/common';
import { Mock, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryPointResolverService } from '../entry-point-resolver.service';

import { IEntryPoint, IEntryPointRequest, Listener } from '../entry-point';
import { EntryPointExceptionFilter } from './entry-point-exception.filter';

interface IFakeEntryPoint {
  entryPoint: IEntryPoint;
  caught: Mock;
}

const fakeOn = (listener: Listener): IFakeEntryPoint => {
  const caught = vi.fn();

  return {
    caught,
    entryPoint: {
      listener,
      authGuard: { canActivate: vi.fn() },
      exceptionFilter: { catch: caught },
      throttles: { beforeAuth: { name: 'default', ttl: 60_000, limit: 10 }, afterAuth: null },
    },
  };
};

const hostFor = (request: IEntryPointRequest): ArgumentsHost =>
  ({
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }),
  }) as unknown as ArgumentsHost;

const filterWith = (unrouted: Partial<Record<Listener, IFakeEntryPoint>>) =>
  new EntryPointExceptionFilter({
    unroutedOn: (listener: Listener) => unrouted[listener]?.entryPoint,
  } as unknown as EntryPointResolverService);

describe('EntryPointExceptionFilter', () => {
  let management: IFakeEntryPoint;
  let gateway: IFakeEntryPoint;
  let filter: EntryPointExceptionFilter;

  beforeEach(() => {
    management = fakeOn(Listener.MANAGEMENT);
    gateway = fakeOn(Listener.GATEWAY);
    filter = filterWith({ [Listener.MANAGEMENT]: management, [Listener.GATEWAY]: gateway });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers anything a route took in the shape of the entry point it passed', () => {
    const routed = fakeOn(Listener.MANAGEMENT);
    const host = hostFor({ listener: Listener.MANAGEMENT, entryPoint: routed.entryPoint });
    const exception = new NotFoundException();

    filter.catch(exception, host);

    expect(routed.caught).toHaveBeenCalledWith(exception, host);
    expect(management.caught).not.toHaveBeenCalled();
  });

  it('answers a request no route took in the shape of the listener that accepted it', () => {
    filter.catch(new NotFoundException(), hostFor({ listener: Listener.GATEWAY }));

    expect(gateway.caught).toHaveBeenCalledTimes(1);
    expect(management.caught).not.toHaveBeenCalled();

    filter.catch(new NotFoundException(), hostFor({ listener: Listener.MANAGEMENT }));

    expect(management.caught).toHaveBeenCalledTimes(1);
    expect(gateway.caught).toHaveBeenCalledTimes(1);
  });

  it('answers an unstamped request in the management listener shape', () => {
    filter.catch(new NotFoundException(), hostFor({}));

    expect(management.caught).toHaveBeenCalledTimes(1);
  });

  it('logs and passes on an exception on a listener with no unrouted entry point', () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const exception = new NotFoundException();

    expect(() => filterWith({}).catch(exception, hostFor({ listener: Listener.GATEWAY }))).toThrow(exception);
    expect(logged).toHaveBeenCalledWith({ listener: Listener.GATEWAY, error: exception }, expect.any(String));
  });
});
