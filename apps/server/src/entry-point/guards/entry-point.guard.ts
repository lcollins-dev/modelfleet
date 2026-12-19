import {
  CanActivate,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Request } from 'express';

import { EntryPointResolverService } from '../entry-point-resolver.service';
import { EntryPointThrottleService } from '../throttle/entry-point-throttle.service';

import { IEntryPointRequest } from '../entry-point';

/**
 * The only global guard, so its steps run in the order written: the listener, the budget before auth, auth, then the
 * budget after it. A route on a listener its entry point does not serve answers 404 in the words Nest answers an
 * unknown path with, so a listener does not reveal the other's routes.
 */
@Injectable()
export class EntryPointGuard implements CanActivate {
  private readonly logger = new Logger(EntryPointGuard.name);

  constructor(
    private readonly entryPointResolver: EntryPointResolverService,
    private readonly throttleService: EntryPointThrottleService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const entryPoint = this.entryPointResolver.entryPointOf(context.getClass());

    if (entryPoint === undefined) {
      this.logger.error({ controller: context.getClass().name }, 'canActivate(): Controller resolves no entry point');

      throw new InternalServerErrorException();
    }

    const request = context.switchToHttp().getRequest<Request & IEntryPointRequest>();

    if (request.listener !== entryPoint.listener) {
      throw new NotFoundException(`Cannot ${request.method} ${request.originalUrl}`);
    }

    request.entryPoint = entryPoint;

    const { beforeAuth, afterAuth } = entryPoint.throttles;

    await this.throttleService.spend(beforeAuth, context);

    if (!(await entryPoint.authGuard.canActivate(context))) {
      return false;
    }

    if (afterAuth !== null) {
      await this.throttleService.spend(afterAuth, context);
    }

    return true;
  }
}
