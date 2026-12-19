import { Injectable } from '@nestjs/common';

import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { ConfigService } from '@/config/config.service';
import { DeploymentService } from '@/core/deployment/deployment.service';

import { ConfigurationRedactor, REDACTED } from './configuration-redactor';
import { KnownSecrets } from './known-secrets';
import { SecretName } from './secret-name';

/** An environment value under an innocent name counts as a secret once it is this long and one unbroken word. */
const UNNAMED_SECRET_MIN_LENGTH = 16;
const UNNAMED_SECRET_PATTERN = /^[^\s/]+$/;

const URL_USERINFO = /\b([a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/)[^\s/@]{1,256}@/g;

/** The value must hold a character other than a letter, so a phrase such as `Basic configuration` stays. */
const SCHEME_CREDENTIAL = /\b(Bearer|Basic|Token)(\s+)(?=[A-Za-z]*[0-9_.~+/=-])[\w.~+/=-]{8,}/g;

/** A start only where no word character or dash comes before, so a run such as `sk-sk-sk-` is scanned once. */
const KNOWN_SHAPES = [
  /(?<![\w-])hf_[A-Za-z0-9]{20,}/g,
  /(?<![\w-])sk-(?:proj-|ant-)?[\w-]{16,}/g,
  /(?<![\w-])gh[pousr]_\w{20,}/g,
  /(?<![\w-])github_pat_\w+/g,
  /(?<![\w-])AKIA[0-9A-Z]{16}\b/g,
  /(?<![\w-])mfk_\w+/g,
  /(?<![\w-])eyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]{4,}/g,
];

const NAMED_HEAD = /(?<![\w.-])(["']?)([A-Za-z_][\w.-]{0,127})\1\s*[:=]\s*/g;

const FLAG_HEAD = /(?<![\w-])(--?[A-Za-z][\w.-]{0,127})(?:=|\s+)/g;

/** A secret name's value may carry a credential's scheme, which stays readable. */
const SCHEME_PREFIX = /^(?:Bearer|Basic|Token)\s+/i;

const NAMED_UNQUOTED_STOP = /[\s,;&'"}\]]/;
const FLAG_UNQUOTED_STOP = /[\s'"]/;

/** A count such as llama.cpp's `EOS token = 2` is no credential, and too short to be one. */
const COUNT_VALUE = /^\d{1,4}$/;

/** Where a value starts and ends; an unclosed quote or list runs to the end of the line. */
interface IValueSpan {
  start: number;
  end: number;
  closed: boolean;
}

/**
 * Takes secrets out of what a container writes: first the values this deployment and the server are known to hold,
 * then credentials recognised by their shape, then any value written under a name that looks secret. Every pattern runs
 * in time linear in the line, since each repetition is bounded or no two match starts share a run, and each value is
 * scanned once.
 */
@Injectable()
export class OutputScrubber {
  private readonly secretName = new SecretName();

  constructor(
    private readonly configService: ConfigService,
    private readonly deploymentService: DeploymentService,
    private readonly redactor: ConfigurationRedactor
  ) {}

  /** Needs the preset relation loaded where the deployment names one. Reads current settings only. */
  knownSecretsOf(deployment: Deployment): KnownSecrets {
    const effective = this.deploymentService.resolveConfiguration(deployment);
    const withheld = this.redactor
      .withheldValues(effective.backend, effective.entries)
      .filter(
        ({ value, secretName }) =>
          secretName || (value.length >= UNNAMED_SECRET_MIN_LENGTH && UNNAMED_SECRET_PATTERN.test(value))
      )
      .map(({ value }) => value);

    return new KnownSecrets([...withheld, ...this.configService.secretValues]);
  }

  scrub(text: string, secrets: KnownSecrets): string {
    let scrubbed = secrets.replaceIn(text, REDACTED);

    scrubbed = scrubbed.replace(URL_USERINFO, `$1${REDACTED}@`);
    scrubbed = scrubbed.replace(SCHEME_CREDENTIAL, `$1$2${REDACTED}`);

    for (const shape of KNOWN_SHAPES) {
      scrubbed = scrubbed.replace(shape, REDACTED);
    }

    scrubbed = this.redactNamedValues(scrubbed, NAMED_HEAD, NAMED_UNQUOTED_STOP, true);

    return this.redactNamedValues(scrubbed, FLAG_HEAD, FLAG_UNQUOTED_STOP, false);
  }

  /** Each head names its value's name in its last capture group. A non-secret value is skipped whole, never rescanned. */
  private redactNamedValues(text: string, pattern: RegExp, unquotedStop: RegExp, takesList: boolean): string {
    const head = new RegExp(pattern);
    let scrubbed = '';
    let copied = 0;

    for (let match = head.exec(text); match !== null; match = head.exec(text)) {
      const name = match[match.length - 1];
      const secret = this.secretName.matches(name);
      const scheme = secret ? (SCHEME_PREFIX.exec(text.slice(head.lastIndex, head.lastIndex + 16))?.[0] ?? '') : '';
      const value = this.valueAt(text, head.lastIndex + scheme.length, unquotedStop, takesList);

      if (value === null) {
        continue;
      }

      const written = text.slice(value.start, value.end);

      if (secret && !COUNT_VALUE.test(written)) {
        scrubbed += text.slice(copied, value.start) + this.redactedLike(written, value.closed);
        copied = value.end;
      }

      head.lastIndex = value.closed || secret ? value.end : value.start + 1;
    }

    return scrubbed + text.slice(copied);
  }

  private valueAt(text: string, start: number, unquotedStop: RegExp, takesList: boolean): IValueSpan | null {
    const first = text[start];

    if (first === '"' || first === "'") {
      return this.spanTo(text, start, first);
    }

    if (first === '[' && takesList) {
      return this.spanTo(text, start, ']');
    }

    let end = start;

    while (end < text.length && !unquotedStop.test(text[end])) {
      end++;
    }

    return end === start ? null : { start, end, closed: true };
  }

  private spanTo(text: string, start: number, closer: string): IValueSpan {
    let index = start + 1;

    while (index < text.length && text[index] !== '\n') {
      if (text[index] === closer) {
        return { start, end: index + 1, closed: true };
      }

      index += text[index] === '\\' && closer !== ']' ? 2 : 1;
    }

    return { start, end: Math.min(index, text.length), closed: false };
  }

  private redactedLike(value: string, closed: boolean): string {
    const quote = value[0];

    if (quote !== '"' && quote !== "'") {
      return REDACTED;
    }

    return closed ? `${quote}${REDACTED}${quote}` : `${quote}${REDACTED}`;
  }
}
