import { ArgumentsHost, Catch, ExceptionFilter, Injectable, Logger } from '@nestjs/common';

import { EntryPointResolverService } from '../entry-point-resolver.service';

import { IEntryPointRequest, Listener } from '../entry-point';

/**
 * The only global filter. It also sees what no controller filter can - a body the parser refused, a path no route
 * matched, a route refused on the wrong listener - and answers those in the shape of the listener that accepted them.
 */
@Catch()
@Injectable()
export class EntryPointExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(EntryPointExceptionFilter.name);

  constructor(private readonly entryPointResolver: EntryPointResolverService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<IEntryPointRequest>();
    const listener = request.listener ?? Listener.MANAGEMENT;
    const entryPoint = request.entryPoint ?? this.entryPointResolver.unroutedOn(listener);

    if (entryPoint === undefined) {
      this.logger.error({ listener, error: exception }, 'catch(): Listener resolves no unrouted entry point');

      throw exception;
    }

    entryPoint.exceptionFilter.catch(exception, host);
  }
}
