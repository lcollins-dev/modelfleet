import { Injectable, OnModuleInit } from '@nestjs/common';
import { DiscoveryService, ModuleRef, Reflector } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';

import { ENTRY_POINT_METADATA_KEY } from './entry-point.decorator';

import { EntryPointThrottleService } from './throttle/entry-point-throttle.service';

import { EntryPointOptions, IEntryPoint, Listener } from './entry-point';

type ControllerClass = NonNullable<InstanceWrapper['metatype']>;

@Injectable()
export class EntryPointResolverService implements OnModuleInit {
  private readonly listeners: readonly unknown[] = Object.values(Listener);
  private readonly controllers = new Map<ControllerClass, IEntryPoint>();
  private readonly unrouted = new Map<Listener, IEntryPoint>();

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly moduleRef: ModuleRef,
    private readonly reflector: Reflector,
    private readonly throttleService: EntryPointThrottleService,
    private readonly options: EntryPointOptions
  ) {}

  async onModuleInit(): Promise<void> {
    for (const { metatype } of this.discoveryService.getControllers()) {
      const entryPoint = metatype === null ? undefined : this.resolve(this.declaredOn(metatype));

      if (metatype !== null && entryPoint !== undefined) {
        this.controllers.set(metatype, entryPoint);
      }
    }

    for (const listener of Object.values(Listener)) {
      const entryPoint = this.resolve(this.options.unrouted[listener]);

      if (entryPoint !== undefined) {
        this.unrouted.set(listener, entryPoint);
      }
    }

    for (const entryPoint of new Set([...this.controllers.values(), ...this.unrouted.values()])) {
      await this.throttleService.prepare(entryPoint.throttles.beforeAuth);

      if (entryPoint.throttles.afterAuth !== null) {
        await this.throttleService.prepare(entryPoint.throttles.afterAuth);
      }
    }
  }

  isDeclared(controller: ControllerClass): boolean {
    return this.declaredOn(controller) !== undefined;
  }

  /** Empty until `onModuleInit`, and for a declared class that is not an entry point provider. */
  entryPointOf(controller: ControllerClass): IEntryPoint | undefined {
    return this.controllers.get(controller);
  }

  unroutedOn(listener: Listener): IEntryPoint | undefined {
    return this.unrouted.get(listener);
  }

  private declaredOn(controller: ControllerClass): unknown {
    return this.reflector.get<unknown>(ENTRY_POINT_METADATA_KEY, controller);
  }

  private resolve(declared: unknown): IEntryPoint | undefined {
    if (typeof declared !== 'function') {
      return undefined;
    }

    try {
      const instance = this.moduleRef.get<unknown>(declared, { strict: false });

      return this.isEntryPoint(instance) ? instance : undefined;
    } catch {
      return undefined;
    }
  }

  private isEntryPoint(value: unknown): value is IEntryPoint {
    return (
      typeof value === 'object' &&
      value !== null &&
      'listener' in value &&
      this.listeners.includes(value.listener) &&
      'authGuard' in value &&
      this.hasMethod(value.authGuard, 'canActivate') &&
      'exceptionFilter' in value &&
      this.hasMethod(value.exceptionFilter, 'catch') &&
      'throttles' in value &&
      typeof value.throttles === 'object' &&
      value.throttles !== null &&
      'beforeAuth' in value.throttles &&
      'afterAuth' in value.throttles
    );
  }

  private hasMethod(value: unknown, method: 'canActivate' | 'catch'): boolean {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, method) === 'function';
  }
}
