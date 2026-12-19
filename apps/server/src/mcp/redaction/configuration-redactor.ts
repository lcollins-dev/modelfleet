import { Injectable } from '@nestjs/common';

import { BackendFieldType, BackendId, FlagEntry, backendField, declarationFor } from '@libs/backends';
import { ConfigurationDocument, ConfigurationSource, ConfigurationValue } from '@libs/dto';

import { IEffectiveConfigurationEntry } from '@/core/configuration/effective-configuration.service';

import { McpFormat } from '../common/mcp-format';
import type { McpConfiguration, McpConfigurationEntry } from './schemas/mcp-configuration';
import { SecretName } from './secret-name';
import { IWithheldValue } from './types/withheld-value';

export const REDACTED = '<redacted>';

const VALUE_MAX_LENGTH = 200;
const LIST_MAX_ENTRIES = 50;
const ENTRY_MAX_LENGTH = 2_000;
const CONFIGURATION_MAX_LENGTH = 40_000;
const NESTING_MAX_DEPTH = 4;

interface IReadEntry {
  key: string;
  value: ConfigurationValue;
  source?: ConfigurationSource;
  presetValue?: ConfigurationValue;
}

interface IShownValue {
  value: ConfigurationValue;
  shortened: boolean;
}

interface IReading {
  shortened: boolean;
}

interface IFlagArgument {
  shown: string;

  /** The value a secret flag carries, after it or after its `=`. */
  withheld: string | null;
}

/**
 * Keeps every secret a configuration may carry on the server. An environment variable keeps its name and loses its
 * value, an extra flag whose name looks secret loses its value, and so does any key whose name looks secret, however
 * deep. Every other value is cut to a size an agent can read.
 */
@Injectable()
export class ConfigurationRedactor {
  private readonly secretName = new SecretName();

  constructor(private readonly format: McpFormat) {}

  entries(backend: BackendId, entries: IEffectiveConfigurationEntry[]): McpConfiguration {
    return this.withinBudget(entries.map(entry => () => this.entry(backend, entry)));
  }

  document(backend: BackendId, document: ConfigurationDocument): McpConfiguration {
    return this.withinBudget(
      Object.keys(document).map(key => () => this.entry(backend, { key, value: document[key] }))
    );
  }

  /** Every string redaction withholds from these entries, found by the same walk. */
  withheldValues(backend: BackendId, entries: IEffectiveConfigurationEntry[]): IWithheldValue[] {
    return entries.flatMap(entry => [
      ...this.withheldIn(backend, entry.key, entry.value),
      ...(entry.presetValue === undefined ? [] : this.withheldIn(backend, entry.key, entry.presetValue)),
    ]);
  }

  private withinBudget(entries: (() => McpConfigurationEntry)[]): McpConfiguration {
    const kept: McpConfigurationEntry[] = [];
    let length = 0;

    for (const shape of entries) {
      const entry = shape();

      length += JSON.stringify(entry).length;

      if (length > CONFIGURATION_MAX_LENGTH) {
        break;
      }

      kept.push(entry);
    }

    return { entries: kept, entriesOmitted: entries.length - kept.length };
  }

  /** An entry too long to read whole is answered as its redacted JSON, cut. */
  private entry(backend: BackendId, entry: IReadEntry): McpConfigurationEntry {
    const value = this.shown(backend, entry.key, entry.value);
    const presetValue = entry.presetValue === undefined ? null : this.shown(backend, entry.key, entry.presetValue);
    const whole = this.shaped(entry, value, presetValue);

    if (JSON.stringify(whole).length <= ENTRY_MAX_LENGTH) {
      return whole;
    }

    return this.shaped(entry, this.asJson(value), presetValue === null ? null : this.asJson(presetValue));
  }

  private shaped(entry: IReadEntry, value: IShownValue, presetValue: IShownValue | null): McpConfigurationEntry {
    return {
      key: entry.key,
      value: value.value,
      ...(value.shortened ? { shortened: true } : {}),
      ...(entry.source === undefined ? {} : { source: entry.source }),
      ...(presetValue === null ? {} : { presetValue: presetValue.value }),
      ...(presetValue?.shortened === true ? { presetValueShortened: true } : {}),
    };
  }

  /** Marked shortened even when whole, since sent back it would store a string in place of the value. */
  private asJson(shown: IShownValue): IShownValue {
    const cut = this.format.text(JSON.stringify(shown.value), ENTRY_MAX_LENGTH / 2) ?? '';

    return { value: cut, shortened: true };
  }

  private shown(backend: BackendId, key: string, value: ConfigurationValue): IShownValue {
    const reading: IReading = { shortened: false };
    const shown = this.value(backend, key, value, reading);

    return { value: shown, shortened: reading.shortened };
  }

  /** Sets `reading.shortened` where it cuts any part short. */
  private value(backend: BackendId, key: string, value: ConfigurationValue, reading: IReading): ConfigurationValue {
    const field = backendField(declarationFor(backend), key);

    if (field?.type === BackendFieldType.ENVIRONMENT) {
      return this.environment(value);
    }

    if (field?.type === BackendFieldType.FLAGS) {
      return Array.isArray(value)
        ? this.listed(value, flag => (typeof flag === 'string' ? this.flags(flag, reading) : REDACTED), reading)
        : REDACTED;
    }

    return this.redacted(key, value, 0, reading);
  }

  private withheldIn(backend: BackendId, key: string, value: ConfigurationValue): IWithheldValue[] {
    const field = backendField(declarationFor(backend), key);

    if (field?.type === BackendFieldType.ENVIRONMENT) {
      if (typeof value === 'string') {
        return [{ value, secretName: true }];
      }

      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? Object.entries(value).flatMap(([name, set]) =>
            typeof set === 'string' ? [{ value: set, secretName: this.secretName.matches(name) }] : []
          )
        : [];
    }

    if (field?.type === BackendFieldType.FLAGS) {
      if (!Array.isArray(value)) {
        return typeof value === 'string' ? [{ value, secretName: true }] : [];
      }

      return value.flatMap(flag =>
        typeof flag === 'string'
          ? this.flagArguments(flag).flatMap(({ withheld }) =>
              withheld === null ? [] : [{ value: withheld, secretName: true }]
            )
          : []
      );
    }

    return this.secretLeaves(key, value, this.secretName.matches(key));
  }

  private secretLeaves(key: string, value: ConfigurationValue, underSecret: boolean): IWithheldValue[] {
    const secret = underSecret || this.secretName.matches(key);

    if (typeof value === 'string' || typeof value === 'number') {
      return secret ? [{ value: `${value}`, secretName: true }] : [];
    }

    if (Array.isArray(value)) {
      return value.flatMap(item => this.secretLeaves(key, item, secret));
    }

    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).flatMap(([name, nested]) => this.secretLeaves(name, nested, secret));
    }

    return [];
  }

  /** Every value is withheld, a null one aside, which unsets a preset's variable and so holds nothing. */
  private environment(value: ConfigurationValue): ConfigurationValue {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return value === null ? null : REDACTED;
    }

    return Object.fromEntries(Object.entries(value).map(([name, set]) => [name, set === null ? null : REDACTED]));
  }

  private flags(entry: string, reading: IReading): string {
    const read = this.flagArguments(entry);

    if (read.every(({ withheld }) => withheld === null)) {
      return this.text(entry, reading);
    }

    return read
      .map(({ shown, withheld }) =>
        withheld === null ? this.quoted(this.text(shown, reading)) : `${shown}${REDACTED}`
      )
      .join(' ');
  }

  /** Quotes an argument the launch would otherwise split or drop, so the shown entry parses the same way. */
  private quoted(argument: string): string {
    if (argument !== '' && !/\s/.test(argument)) {
      return argument;
    }

    return argument.includes('"') ? `'${argument}'` : `"${argument}"`;
  }

  /**
   * Read as the launch splits it, so the value after a secret flag is withheld whichever way it is spelled, and even
   * where it starts with a dash.
   */
  private flagArguments(entry: string): IFlagArgument[] {
    const read: IFlagArgument[] = [];
    let withholdNext = false;

    for (const argument of new FlagEntry(entry).arguments()) {
      if (withholdNext) {
        read.push({ shown: '', withheld: argument });
        withholdNext = false;

        continue;
      }

      const [name] = argument.split('=');
      const isFlag = argument.startsWith('-') && argument.length > 1;

      if (!isFlag || !this.secretName.matches(name)) {
        read.push({ shown: argument, withheld: null });
      } else if (argument.includes('=')) {
        read.push({ shown: `${name}=`, withheld: argument.slice(name.length + 1) });
      } else {
        read.push({ shown: argument, withheld: null });
        withholdNext = true;
      }
    }

    return read;
  }

  private redacted(key: string, value: ConfigurationValue, depth: number, reading: IReading): ConfigurationValue {
    if (value === null || typeof value === 'boolean') {
      return value;
    }

    if (this.secretName.matches(key) || depth > NESTING_MAX_DEPTH) {
      return REDACTED;
    }

    if (typeof value === 'number') {
      return value;
    }

    if (typeof value === 'string') {
      return this.text(value, reading);
    }

    if (Array.isArray(value)) {
      return this.listed(value, item => this.redacted(key, item, depth + 1, reading), reading);
    }

    const members = Object.entries(value);

    reading.shortened ||= members.length > LIST_MAX_ENTRIES;

    return Object.fromEntries(
      members
        .slice(0, LIST_MAX_ENTRIES)
        .map(([name, nested]) => [name, this.redacted(name, nested, depth + 1, reading)])
    );
  }

  private listed(
    list: ConfigurationValue[],
    show: (item: ConfigurationValue) => ConfigurationValue,
    reading: IReading
  ): ConfigurationValue[] {
    reading.shortened ||= list.length > LIST_MAX_ENTRIES;

    return list.slice(0, LIST_MAX_ENTRIES).map(show);
  }

  private text(text: string, reading: IReading): string {
    reading.shortened ||= text.length > VALUE_MAX_LENGTH;

    return this.format.text(text, VALUE_MAX_LENGTH) ?? '';
  }
}
