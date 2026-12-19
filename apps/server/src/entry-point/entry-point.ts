import { ExceptionFilter, ExecutionContext, Type } from '@nestjs/common';
import { ThrottlerModuleOptions, ThrottlerOptions } from '@nestjs/throttler';

export enum Listener {
  MANAGEMENT = 'management',
  GATEWAY = 'gateway',
}

type ThrottlerErrorMessage = Extract<ThrottlerModuleOptions, { throttlers: ThrottlerOptions[] }>['errorMessage'];

/** One budget. `name` keys its storage and suffixes its headers, so renaming one resets every caller's count. */
export interface IEntryPointThrottle extends Pick<ThrottlerOptions, 'getTracker'> {
  name: string;
  ttl: number;
  limit: number;
  errorMessage?: ThrottlerErrorMessage;
}

export interface IEntryPointThrottles {
  beforeAuth: IEntryPointThrottle;

  /** Runs after auth, so its tracker may read the verified credential. */
  afterAuth: IEntryPointThrottle | null;
}

export interface IEntryPointAuthGuard {
  canActivate(context: ExecutionContext): Promise<boolean>;
}

/** Must be a provider, which the server resolves by the class a controller names in `@EntryPoint`. */
export interface IEntryPoint {
  readonly listener: Listener;
  readonly authGuard: IEntryPointAuthGuard;
  readonly exceptionFilter: ExceptionFilter;
  readonly throttles: IEntryPointThrottles;
}

/**
 * `listener` is set before routing, by the gateway's socket or else the first middleware. `entryPoint` is set only once
 * the listener check has passed.
 */
export interface IEntryPointRequest {
  listener?: Listener;
  entryPoint?: IEntryPoint;
}

/** Each listener's entry point for a request no controller took, such as a refused body or an unknown path. */
export class EntryPointOptions {
  constructor(readonly unrouted: Readonly<Record<Listener, Type<IEntryPoint>>>) {}
}
