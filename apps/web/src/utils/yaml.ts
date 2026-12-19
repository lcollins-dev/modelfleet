import { parse } from 'yaml';

import { AuthoredDocument } from '@libs/dto';
import type { ConfigurationDocument, ConfigurationValue, DocumentEdits, IConfigurationObject } from '@libs/dto';

export type { DocumentEdits };

export const applyToDocument = (document: string, edits: DocumentEdits): string =>
  new AuthoredDocument(document).withEdits(edits);

/** `null` where the text is not a mapping. */
export const readDocument = (document: string): ConfigurationDocument | null => {
  let parsed: unknown;

  try {
    parsed = parse(document);
  } catch {
    return null;
  }

  if (parsed === null || parsed === undefined) {
    return {};
  }

  return isRecord(parsed) ? readRecord(parsed) : null;
};

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !isList(value);

const readRecord = (value: Record<string, unknown>): IConfigurationObject => {
  const document: IConfigurationObject = {};

  for (const [key, entry] of Object.entries(value)) {
    document[key] = readValue(entry);
  }

  return document;
};

/** Anything YAML produces that a configuration value cannot hold reads as null. */
const readValue = (value: unknown): ConfigurationValue => {
  if (isList(value)) {
    return value.map(readValue);
  }

  if (isRecord(value)) {
    return readRecord(value);
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  return null;
};
