import { Injectable } from '@nestjs/common';

import {
  BackendId,
  backendField,
  BackendField,
  BackendDeclaration,
  FIELD_KINDS,
  FLAG_TARGET,
  supportsFleetKey,
} from '@libs/backends';
import { ConfigurationDocument, ConfigurationSource, ConfigurationValue, configurationValue } from '@libs/dto';

import { ConfigurationValueService } from './configuration-value.service';

import { FLEET_FIELDS } from './schema/fleet';

export interface IEffectiveConfigurationEntry {
  key: string;
  value: ConfigurationValue;
  source: ConfigurationSource;

  presetValue?: ConfigurationValue;

  modelled: boolean;
}

export interface IEffectiveConfiguration {
  backend: BackendId;

  /** Fleet keys first, then the backend's declared fields in declaration order, then unmodelled keys by name. */
  entries: IEffectiveConfigurationEntry[];

  /** Declared defaults are excluded, so nothing downstream resolves a default twice. */
  configuration: ConfigurationDocument;
}

@Injectable()
export class EffectiveConfigurationService {
  constructor(private readonly configurationValueService: ConfigurationValueService) {}

  /**
   * A key present in the overrides replaces the preset's value whole, bar a field whose kind merges the two; a key
   * absent inherits, so `null` stays usable as a value. Pass an empty preset document for a deployment naming no preset.
   */
  resolve(
    backend: BackendId,
    declaration: BackendDeclaration,
    preset: ConfigurationDocument,
    overrides: ConfigurationDocument
  ): IEffectiveConfiguration {
    const documentKeys = [...Object.keys(preset), ...Object.keys(overrides)];
    const keys = this.orderKeys(declaration, [...documentKeys, ...this.declaredKeys(declaration, documentKeys)]);
    const entries = keys.map(key => this.entryFor(declaration, key, preset, overrides));

    const document = entries.filter(entry => entry.source !== ConfigurationSource.DECLARATION);

    return {
      backend,
      entries,
      configuration: Object.fromEntries(document.map(entry => [entry.key, entry.value])),
    };
  }

  /**
   * The override keys `from` models and `to` does not, and the shared settings `from` supports and `to` does not. A
   * key neither models is an escape hatch and stays.
   */
  orphanedKeys(from: BackendDeclaration, to: BackendDeclaration, overrides: ConfigurationDocument): string[] {
    return Object.keys(overrides).filter(
      key =>
        (this.isModelled(from, key) && !this.isModelled(to, key)) ||
        (supportsFleetKey(from, key) && !supportsFleetKey(to, key))
    );
  }

  inheritsChange(
    declaration: BackendDeclaration,
    key: string,
    change: { before: ConfigurationDocument; after: ConfigurationDocument },
    overrides: ConfigurationDocument
  ): boolean {
    if (!Object.hasOwn(overrides, key)) {
      return true;
    }

    const before = this.overlay(declaration, key, change.before[key], overrides[key]);
    const after = this.overlay(declaration, key, change.after[key], overrides[key]);

    return !this.configurationValueService.isEqual(before, after);
  }

  /**
   * Every key whose value differs, keys added and keys removed included, ordered by name. `jsonb` reads a stored
   * document back in its own key order, so authored order is not available to keep.
   */
  changedKeys(before: ConfigurationDocument, after: ConfigurationDocument): string[] {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);

    return [...keys].filter(key => !this.configurationValueService.isEqual(before[key], after[key])).sort();
  }

  /** The fields no document sets that carry a default, which an instance is launched with all the same. */
  private declaredKeys(declaration: BackendDeclaration, documentKeys: string[]): string[] {
    const held = new Set(documentKeys);

    return declaration.fields
      .filter(field => field.default !== undefined && !held.has(field.name))
      .filter(field => !FLAG_TARGET.writesNothing(field, field.default))
      .map(field => field.name);
  }

  private entryFor(
    declaration: BackendDeclaration,
    key: string,
    preset: ConfigurationDocument,
    overrides: ConfigurationDocument
  ): IEffectiveConfigurationEntry {
    const overridden = Object.hasOwn(overrides, key);
    const inherited = Object.hasOwn(preset, key);

    if (!overridden && !inherited) {
      return this.declaredEntry(declaration, key);
    }

    // An inherited value overlays nothing, so the environment drops the variables a preset unsets.
    const entry: IEffectiveConfigurationEntry = {
      key,
      value: overridden
        ? this.overlay(declaration, key, preset[key], overrides[key])
        : this.overlay(declaration, key, undefined, preset[key]),
      source: overridden ? ConfigurationSource.DEPLOYMENT : ConfigurationSource.PRESET,
      modelled: this.isModelled(declaration, key),
    };

    if (overridden && inherited) {
      entry.presetValue = preset[key];
    }

    return entry;
  }

  /** The kind merges values the dto already holds, so its result parses back without loss. */
  private overlay(
    declaration: BackendDeclaration,
    key: string,
    inherited: ConfigurationValue | undefined,
    own: ConfigurationValue
  ): ConfigurationValue {
    const field = backendField(declaration, key);

    return field === undefined ? own : configurationValue.parse(FIELD_KINDS.of(field).overlay(inherited, own));
  }

  private declaredEntry(declaration: BackendDeclaration, key: string): IEffectiveConfigurationEntry {
    return {
      key,
      value: this.declaredDefault(backendField(declaration, key)),
      source: ConfigurationSource.DECLARATION,
      modelled: true,
    };
  }

  /** A declared default is read only, so a list is copied into the document's own list type. */
  private declaredDefault(field: BackendField | undefined): ConfigurationValue {
    const value = field?.default;

    if (value === undefined) {
      return null;
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }

    return [...value];
  }

  private orderKeys(declaration: BackendDeclaration, keys: string[]): string[] {
    const present = new Set(keys);

    const fleet = FLEET_FIELDS.filter(key => present.has(key));
    const declared = declaration.fields.map(field => field.name).filter(key => present.has(key));

    const ordered = new Set([...fleet, ...declared]);
    const unmodelled = [...present].filter(key => !ordered.has(key)).sort();

    return [...fleet, ...declared, ...unmodelled];
  }

  private isModelled(declaration: BackendDeclaration, key: string): boolean {
    return FLEET_FIELDS.includes(key) || backendField(declaration, key) !== undefined;
  }
}
