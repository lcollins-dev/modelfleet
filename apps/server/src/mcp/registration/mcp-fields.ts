import { z } from 'zod';

import { configurationValue } from '@libs/dto';

import { REDACTED } from '../redaction/configuration-redactor';

/** Ids are int4 columns, so a larger number names no row. */
const INT4_MAX = 2_147_483_647;

const ID_MESSAGE = 'Give an id from a list tool.';
const PAGE_MESSAGE = 'Ask for page 1 or later.';
const SEARCH_MAX_LENGTH = 128;

export const PAGE_SIZE = 20;
export const PAGE_SIZE_MAX = 50;

export class McpFields {
  id(from: string) {
    return z
      .int({ error: ID_MESSAGE })
      .min(1, { error: ID_MESSAGE })
      .max(INT4_MAX, { error: ID_MESSAGE })
      .describe(`From ${from}.`);
  }

  page() {
    return z
      .int({ error: PAGE_MESSAGE })
      .min(1, { error: PAGE_MESSAGE })
      .max(INT4_MAX, { error: PAGE_MESSAGE })
      .default(1);
  }

  /** A tool whose rows run long takes a lower `max`, so a full page stays readable. */
  pageSize(max = PAGE_SIZE_MAX) {
    const message = `Ask for 1 to ${max}.`;

    return z
      .int({ error: message })
      .min(1, { error: message })
      .max(max, { error: message })
      .default(Math.min(PAGE_SIZE, max));
  }

  search(matches: string) {
    return z
      .string()
      .trim()
      .max(SEARCH_MAX_LENGTH, { error: `Search with at most ${SEARCH_MAX_LENGTH} characters.` })
      .optional()
      .describe(`Search ${matches}, ignoring case.`);
  }

  settings(shownBy: string) {
    return z
      .record(z.string(), configurationValue)
      .optional()
      .describe(
        `Top-level settings to set, keyed as ${shownBy} shows them. Each replaces its whole key, so send every environment ` +
          `variable to keep, ${REDACTED} keeping a stored value, and shortened values whole. null removes a key.`
      );
  }
}
