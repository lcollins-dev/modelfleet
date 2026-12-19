import ms, { type StringValue } from 'ms';
import { z } from 'zod';

import { FleetKey, START_TIMEOUT_FIELD } from '@libs/backends';
import { ConfigurationDocument, fleetPlacement } from '@libs/dto';
import { durationValue } from '@libs/runtime';

/** Reserved against a backend field name. */
export const FLEET_FIELDS: readonly string[] = Object.values(FleetKey);

/** Every key a document holds beyond these marks a deployment out of date when it changes. */
export const HOT_FIELDS: readonly string[] = [
  FleetKey.REPLICAS,
  FleetKey.IDLE_TIMEOUT,
  FleetKey.DECLARED_VRAM,
  START_TIMEOUT_FIELD,
];

const MAX_REPLICAS = 1024;

const MAX_DECLARED_VRAM_GIB = 4096;

/** Matches `LAST_USED_STAMP_INTERVAL_MS`: a shorter timeout would read a deployment called every request as idle. */
const MIN_IDLE_TIMEOUT: StringValue = '1m';

export interface IDocumentHalves {
  fleet: ConfigurationDocument;
  backend: ConfigurationDocument;
}

/** Loose, so a key the backend declares passes through untouched for the backend's own schema to validate. */
export function fleetSchema(): z.ZodType {
  return z.looseObject({
    [FleetKey.REPLICAS]: z.int({ error: 'must be a whole number' }).min(1).max(MAX_REPLICAS).optional(),
    [FleetKey.PLACEMENT]: fleetPlacement.nullish(),
    [FleetKey.IDLE_TIMEOUT]: durationValue()
      .refine(value => ms(value) >= ms(MIN_IDLE_TIMEOUT), {
        error: `must be ${MIN_IDLE_TIMEOUT} or longer, since a deployment's last use is stamped no more often`,
      })
      .optional(),
    [FleetKey.DECLARED_VRAM]: z
      .number({ error: 'must be a number of GiB' })
      .positive({ error: 'must be more than 0' })
      .max(MAX_DECLARED_VRAM_GIB)
      .optional(),
  });
}

export function splitByOwner(document: ConfigurationDocument): IDocumentHalves {
  const halves: IDocumentHalves = { fleet: {}, backend: {} };

  for (const [key, value] of Object.entries(document)) {
    if (FLEET_FIELDS.includes(key)) {
      halves.fleet[key] = value;
    } else {
      halves.backend[key] = value;
    }
  }

  return halves;
}
