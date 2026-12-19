const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
const WHITESPACE = /\s/;
const VALUE_SEPARATOR = '=';
const NEGATIVE_NUMBER = /^-\d/;

interface IArgument {
  text: string;

  /** Opened with a quote, so it is a value even where it starts with a dash. */
  quoted: boolean;
}

export class FlagEntry {
  constructor(private readonly text: string) {}

  /** Whitespace outside quotes separates one argument from the next. A quoted run keeps its spaces and loses its quotes. */
  arguments(): string[] {
    return this.split().map(argument => argument.text);
  }

  /** Every argument read as a flag, cut at its first `=` so `--flag=value` names the same flag as `--flag value`. */
  flagNames(): string[] {
    return this.split()
      .filter(({ text, quoted }) => !quoted && text.length > 1 && text.startsWith('-') && !NEGATIVE_NUMBER.test(text))
      .map(({ text }) => text.split(VALUE_SEPARATOR)[0]);
  }

  private split(): IArgument[] {
    const args: IArgument[] = [];

    let current: IArgument | undefined;
    let quote: string | undefined;

    for (const character of this.text) {
      if (character === quote) {
        quote = undefined;
      } else if (quote !== undefined) {
        current = this.extended(current, character);
      } else if (character === SINGLE_QUOTE || character === DOUBLE_QUOTE) {
        quote = character;
        current = current ?? { text: '', quoted: true };
      } else if (WHITESPACE.test(character)) {
        if (current !== undefined) {
          args.push(current);
        }

        current = undefined;
      } else {
        current = this.extended(current, character);
      }
    }

    return current === undefined ? args : [...args, current];
  }

  private extended(current: IArgument | undefined, character: string): IArgument {
    return current === undefined ? { text: character, quoted: false } : { ...current, text: current.text + character };
  }
}
