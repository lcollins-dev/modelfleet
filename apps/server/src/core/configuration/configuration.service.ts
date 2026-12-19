import { BadRequestException, Injectable } from '@nestjs/common';
import { omit, upperFirst } from 'lodash';
import { isMap, parse, parseDocument } from 'yaml';
import { z } from 'zod';

import {
  BackendId,
  CONFIGURATION_SCHEMA_VERSION,
  configurationSchema,
  declarationFor,
  definitionFor,
  FleetKey,
  supportsFleetKey,
  IInstancePins,
  PinsRefusal,
  PlacementAdmission,
  PlacementScope,
} from '@libs/backends';
import { ConfigurationDocument, FleetPlacement, fleetPlacement } from '@libs/dto';

import { configurationDocumentSchema } from './schema/document';
import { fleetSchema, splitByOwner } from './schema/fleet';
import { fieldRefusal, toValidationErrors } from '@/common/validation-errors';

const NO_PLACEMENT_MESSAGE = "Choose a node's CPU or one or more of its GPUs.";

const PRESET_PLACEMENT_MESSAGE = 'Presets cannot include placement. Choose devices for each deployment.';

const UNSUPPORTED_KEY_MESSAGE = 'This backend does not support this setting. Remove it.';

interface IConfigurationIssue {
  path: readonly PropertyKey[];
  message: string;
}

/** The three columns a stored configuration occupies. Only `derive` builds one, so they cannot disagree. */
export interface IStoredConfiguration {
  schemaVersion: number;
  document: string;
  configuration: ConfigurationDocument;
}

@Injectable()
export class ConfigurationService {
  /** Throws on any issue, so a write never lands half validated. */
  derive(document: string, backend: BackendId): IStoredConfiguration {
    const parsed = this.parseDocument(document);
    const halves = splitByOwner(parsed);

    const unsupported = this.unsupportedKeys(halves.fleet, backend);
    const fleetIssues = this.parseIssues(fleetSchema(), omit(halves.fleet, unsupported));
    const issues = [
      ...fleetIssues,
      ...(fleetIssues.length > 0 ? [] : this.placementIssues(halves.fleet, backend)),
      ...unsupported.map(key => ({ path: [key], message: UNSUPPORTED_KEY_MESSAGE })),
      ...this.parseIssues(configurationSchema(declarationFor(backend)), halves.backend),
    ];

    if (issues.length > 0) {
      throw fieldRefusal(toValidationErrors(issues));
    }

    return { schemaVersion: CONFIGURATION_SCHEMA_VERSION, document, configuration: parsed };
  }

  checkPlaced(configuration: ConfigurationDocument): void {
    if (!this.isPlaced(configuration)) {
      throw fieldRefusal(toValidationErrors([{ path: [FleetKey.PLACEMENT], message: NO_PLACEMENT_MESSAGE }]));
    }
  }

  checkUnplaced(configuration: ConfigurationDocument): void {
    if (Object.hasOwn(configuration, FleetKey.PLACEMENT)) {
      throw fieldRefusal(toValidationErrors([{ path: [FleetKey.PLACEMENT], message: PRESET_PLACEMENT_MESSAGE }]));
    }
  }

  /** Takes the effective configuration, since a field may come from the preset and the GPUs from the deployment. */
  checkPlacementRuns(configuration: ConfigurationDocument, backend: BackendId): void {
    const placement = fleetPlacement.nullish().safeParse(configuration[FleetKey.PLACEMENT]);

    if (!placement.success) {
      return;
    }

    const admission = new PlacementAdmission(definitionFor(backend));
    const refusal = [...this.pinsByNode(placement.data ?? null).values()]
      .map(pins => admission.refusal(pins, configuration))
      .find(found => found !== null);

    if (refusal !== undefined) {
      throw fieldRefusal(toValidationErrors([this.refusalIssue(refusal)]));
    }
  }

  isPlaced(configuration: ConfigurationDocument): boolean {
    const placement = fleetPlacement.nullish().safeParse(configuration[FleetKey.PLACEMENT]);

    if (!placement.success) {
      return false;
    }

    return (placement.data?.nodeIds?.length ?? 0) > 0 || (placement.data?.gpus?.length ?? 0) > 0;
  }

  /** Rewrites the authored YAML, so the comments and key order around the removed keys survive. */
  withoutKeys(document: string, keys: string[]): string {
    if (keys.length === 0) {
      return document;
    }

    const parsed = parseDocument(document);

    if (!isMap(parsed.contents)) {
      return document;
    }

    for (const key of keys) {
      parsed.delete(key);
    }

    return String(parsed);
  }

  parseDocument(document: string): ConfigurationDocument {
    let parsed: unknown;

    try {
      parsed = parse(document);
    } catch (error) {
      throw new BadRequestException(`Invalid YAML: ${this.parseErrorMessage(error)}`);
    }

    if (parsed === null || parsed === undefined) {
      return {};
    }

    const result = configurationDocumentSchema.safeParse(parsed);

    if (!result.success) {
      throw new BadRequestException('Settings must be key-value pairs');
    }

    return result.data;
  }

  private placementIssues(fleet: ConfigurationDocument, backend: BackendId): IConfigurationIssue[] {
    if (!Object.hasOwn(fleet, FleetKey.PLACEMENT)) {
      return [];
    }

    const placement = fleetPlacement.nullish().parse(fleet[FleetKey.PLACEMENT]) ?? null;
    const admission = new PlacementAdmission(definitionFor(backend));
    const refusals = [...this.pinsByNode(placement).values()]
      .map(pins => admission.pinsRefusal(pins))
      .filter(refusal => refusal !== null);
    const issues = new Map(refusals.map(refusal => [refusal.reason, this.refusalIssue(refusal)]));

    return [...issues.values()];
  }

  private refusalIssue(refusal: PinsRefusal): IConfigurationIssue {
    const path = 'field' in refusal ? refusal.field.name : FleetKey.PLACEMENT;

    return { path: [path], message: `${refusal.message(PlacementScope.EACH_NODE)}.` };
  }

  private pinsByNode(placement: FleetPlacement | null): Map<number, IInstancePins> {
    const pinsByNode = new Map<number, IInstancePins>();

    for (const nodeId of placement?.nodeIds ?? []) {
      pinsByNode.set(nodeId, { cpu: true, gpus: [] });
    }

    for (const gpu of placement?.gpus ?? []) {
      const pins = pinsByNode.get(gpu.nodeId) ?? { cpu: false, gpus: [] };

      pinsByNode.set(gpu.nodeId, { ...pins, gpus: [...pins.gpus, gpu.deviceKey] });
    }

    return pinsByNode;
  }

  private unsupportedKeys(fleet: ConfigurationDocument, backend: BackendId): string[] {
    const declaration = declarationFor(backend);

    return Object.keys(fleet).filter(key => !supportsFleetKey(declaration, key));
  }

  private parseErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message.split('\n')[0] : 'it could not be read';
  }

  private parseIssues(schema: z.ZodType, document: ConfigurationDocument): IConfigurationIssue[] {
    const result = schema.safeParse(document);

    if (result.success) {
      return [];
    }

    return result.error.issues.map(issue => ({
      path: issue.path,
      message: this.issueMessage(issue.path, issue.message),
    }));
  }

  private issueMessage(path: readonly PropertyKey[], message: string): string {
    const inside = this.pathLabel(path.slice(1));

    return inside === '' ? `${upperFirst(message)}.` : `${inside} ${message}.`;
  }

  private pathLabel(path: readonly PropertyKey[]): string {
    return path
      .map((segment, index) =>
        typeof segment === 'number' ? `[${segment}]` : `${index === 0 ? '' : '.'}${String(segment)}`
      )
      .join('');
  }
}
