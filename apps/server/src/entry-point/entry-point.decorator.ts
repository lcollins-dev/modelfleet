import { SetMetadata, Type } from '@nestjs/common';

import { IEntryPoint } from './entry-point';

export const ENTRY_POINT_METADATA_KEY = 'entry-point';

/** Required on every controller, read from the class alone. The server refuses to start without it. */
export const EntryPoint = (entryPoint: Type<IEntryPoint>): ClassDecorator =>
  SetMetadata(ENTRY_POINT_METADATA_KEY, entryPoint);
