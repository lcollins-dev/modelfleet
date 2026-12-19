import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import { EntryPointResolverService } from './entry-point-resolver.service';

import { EntryPointOptions, Listener } from './entry-point';

/** Refuses to start the server while any request could reach no entry point, or the wrong one. */
@Injectable()
export class EntryPointCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EntryPointCheckService.name);

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly entryPointResolver: EntryPointResolverService,
    private readonly options: EntryPointOptions
  ) {}

  onApplicationBootstrap(): void {
    const problems = [...this.controllerProblems(), ...this.unroutedProblems()];

    if (problems.length === 0) {
      return;
    }

    this.logger.error({ problems }, 'onApplicationBootstrap(): Entry points are not all resolvable');

    throw new Error(`Every request must reach its entry point. ${problems.join('. ')}`);
  }

  private controllerProblems(): string[] {
    const undeclared: string[] = [];
    const unresolved: string[] = [];

    for (const wrapper of this.discoveryService.getControllers()) {
      if (wrapper.metatype === null || !this.entryPointResolver.isDeclared(wrapper.metatype)) {
        undeclared.push(String(wrapper.name));
      } else if (this.entryPointResolver.entryPointOf(wrapper.metatype) === undefined) {
        unresolved.push(String(wrapper.name));
      }
    }

    return [
      ...(undeclared.length === 0 ? [] : [`No entry point declared on: ${undeclared.join(', ')}`]),
      ...(unresolved.length === 0
        ? []
        : [`Declared entry point is not a singleton provider implementing IEntryPoint on: ${unresolved.join(', ')}`]),
    ];
  }

  private unroutedProblems(): string[] {
    return Object.values(Listener).flatMap(listener => {
      const declared = this.options.unrouted[listener].name;
      const entryPoint = this.entryPointResolver.unroutedOn(listener);

      if (entryPoint === undefined) {
        return [
          `Unrouted entry point ${declared} for the ${listener} listener is not a singleton provider implementing IEntryPoint`,
        ];
      }

      if (entryPoint.listener !== listener) {
        return [`Unrouted entry point ${declared} serves the ${entryPoint.listener} listener, not ${listener}`];
      }

      return [];
    });
  }
}
