/** A shorter value matches ordinary words, so it is left to the patterns. */
const VALUE_MIN_LENGTH = 4;

/** Longest first, so a value that holds another is replaced whole. */
export class KnownSecrets {
  private readonly values: string[];

  constructor(values: string[]) {
    this.values = [...new Set(values)]
      .filter(value => value.length >= VALUE_MIN_LENGTH)
      .toSorted((left, right) => right.length - left.length);
  }

  replaceIn(text: string, mark: string): string {
    return this.values.reduce((scrubbed, value) => scrubbed.replaceAll(value, mark), text);
  }
}
