import { Document, isMap, parseDocument } from 'yaml';

import type { ConfigurationValue } from '.';

/** A key mapped to `undefined` is removed from the document. */
export type DocumentEdits = Record<string, ConfigurationValue | undefined>;

export class AuthoredDocument {
  constructor(private readonly text: string) {}

  /** Rewrites in place, so comments, key order and unnamed keys survive. A document that is not a mapping is replaced. */
  withEdits(edits: DocumentEdits): string {
    const parsed: Document = parseDocument(this.text);

    if (!isMap(parsed.contents)) {
      parsed.contents = parsed.createNode({});
    }

    // An emptied document serialises as a flow `{}`, which every key added after it would otherwise inherit.
    if (isMap(parsed.contents) && parsed.contents.items.length === 0) {
      parsed.contents.flow = false;
    }

    for (const [key, value] of Object.entries(edits)) {
      if (value === undefined) {
        parsed.delete(key);
      } else {
        parsed.set(key, value);
      }
    }

    return String(parsed);
  }
}
