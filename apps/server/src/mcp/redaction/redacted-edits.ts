import { BackendFieldType, BackendId, backendField, declarationFor } from '@libs/backends';
import { ConfigurationDocument, ConfigurationValue, DocumentEdits } from '@libs/dto';

import { REDACTED } from './configuration-redactor';
import { IFieldIssue, fieldRefusal, toValidationErrors } from '@/common/validation-errors';

const REDACTED_REFUSED_MESSAGE = `Send the value itself or leave the key out. ${REDACTED} is not a value.`;
const NOTHING_TO_KEEP_MESSAGE = 'No stored value to keep. Send the value itself or leave the variable out.';

export type SettingsEdits = Record<string, ConfigurationValue>;

/**
 * Turns an agent's setting edits into document edits. An agent reads every environment value as `<redacted>`, so one
 * sent back keeps what is there. `<redacted>` anywhere else would store the placeholder, so it is refused.
 */
export class RedactedEdits {
  /**
   * `stored` holds the document's own keys and `inherited` the preset's it will apply, empty where there is none. A null
   * edit removes its key.
   */
  toDocumentEdits(
    backend: BackendId | null,
    settings: SettingsEdits,
    stored: ConfigurationDocument,
    inherited: ConfigurationDocument
  ): DocumentEdits {
    const edits: DocumentEdits = {};
    const issues: IFieldIssue[] = [];

    for (const [key, value] of Object.entries(settings)) {
      if (value === null) {
        edits[key] = undefined;
      } else if (this.isEnvironment(backend, key)) {
        this.environmentEdit(key, value, { stored: stored[key], inherited: inherited[key] }, edits, issues);
      } else {
        issues.push(...this.redactedIn([key], value));
        edits[key] = value;
      }
    }

    if (issues.length > 0) {
      throw fieldRefusal(toValidationErrors(issues));
    }

    return edits;
  }

  /**
   * Writes into `edits` and `issues`. A `<redacted>` variable takes its stored value, or is left out so the preset's
   * merges in, and is refused where neither holds it, since leaving it out would drop it unseen.
   */
  private environmentEdit(
    key: string,
    value: ConfigurationValue,
    current: { stored: ConfigurationValue | undefined; inherited: ConfigurationValue | undefined },
    edits: DocumentEdits,
    issues: IFieldIssue[]
  ): void {
    if (value === REDACTED) {
      return;
    }

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      issues.push(...this.redactedIn([key], value));
      edits[key] = value;

      return;
    }

    const storedVariables = this.variables(current.stored);
    const inheritedVariables = this.variables(current.inherited);
    const variables: Record<string, ConfigurationValue> = {};

    for (const [name, set] of Object.entries(value)) {
      if (set !== REDACTED) {
        issues.push(...this.redactedIn([key, name], set));
        variables[name] = set;
      } else if (Object.hasOwn(storedVariables, name)) {
        variables[name] = storedVariables[name];
      } else if (!Object.hasOwn(inheritedVariables, name)) {
        issues.push({ path: [key, name], message: NOTHING_TO_KEEP_MESSAGE });
      }
    }

    edits[key] = variables;
  }

  private variables(value: ConfigurationValue | undefined): Record<string, ConfigurationValue> {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
  }

  private redactedIn(path: string[], value: ConfigurationValue): IFieldIssue[] {
    if (typeof value === 'string') {
      return value.includes(REDACTED) ? [{ path, message: REDACTED_REFUSED_MESSAGE }] : [];
    }

    if (Array.isArray(value)) {
      return value.flatMap(item => this.redactedIn(path, item));
    }

    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).flatMap(([name, nested]) => this.redactedIn([...path, name], nested));
    }

    return [];
  }

  private isEnvironment(backend: BackendId | null, key: string): boolean {
    return backend !== null && backendField(declarationFor(backend), key)?.type === BackendFieldType.ENVIRONMENT;
  }
}
