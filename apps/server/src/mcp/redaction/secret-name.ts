const SECRET_WORDS = new Set([
  'token',
  'key',
  'keys',
  'apikey',
  'secret',
  'secrets',
  'pass',
  'password',
  'passwords',
  'passwd',
  'pwd',
  'passphrase',
  'auth',
  'authorization',
  'bearer',
  'credential',
  'credentials',
  'cookie',
  'cookies',
]);

/** Matched at a word's end, so `apitoken` and `clientsecret` count and `tokenizer` does not. */
const SECRET_ENDINGS = ['token', 'key', 'secret', 'password', 'passwd', 'passphrase'];

/** `tokens` alone counts things, as in `--max-num-batched-tokens`; after one of these it names credentials. */
const TOKENS_QUALIFIERS = new Set(['api', 'auth', 'access', 'bearer', 'refresh', 'session', 'hf', 'secret']);

const TOKENS_WORD = 'tokens';

/** A name ending in one of these counts or identifies, as `bos_token_id` and `num_key_value_heads` do. */
const NON_SECRET_LAST_WORDS = new Set(['id', 'ids', 'heads']);

const NAME_PART_SEPARATOR = /[^a-zA-Z0-9]+/;

/** `HFToken` reads as `HF` and `Token`, `apiKey` as `api` and `Key`, and `TOKEN2` as `TOKEN` and `2`. */
const NAME_WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g;

export class SecretName {
  matches(name: string): boolean {
    const words = this.wordsOf(name);

    if (NON_SECRET_LAST_WORDS.has(words.at(-1) ?? '')) {
      return false;
    }

    return words.some(
      (word, index) =>
        SECRET_WORDS.has(word) ||
        SECRET_ENDINGS.some(ending => word.endsWith(ending)) ||
        (word === TOKENS_WORD && index > 0 && TOKENS_QUALIFIERS.has(words[index - 1]))
    );
  }

  private wordsOf(name: string): string[] {
    return name
      .split(NAME_PART_SEPARATOR)
      .flatMap(part => part.match(NAME_WORD) ?? [])
      .map(word => word.toLowerCase());
  }
}
