import { BackendField, BackendImages, ImageVariant, sharedImage } from '@libs/backends';
import type { ConfigurationDocument, ConfigurationValue } from '@libs/dto';

import { DocumentEdits } from '../yaml';
import { type ConfigurationFormValue, FIELD_CONTROLS } from './controls';

export type ConfigurationFormValues = Record<string, ConfigurationFormValue>;

const IMAGE_VARIANT_LABELS: Record<ImageVariant, string> = {
  [ImageVariant.CUDA]: 'NVIDIA GPUs',
  [ImageVariant.ROCM]: 'AMD GPUs',
  [ImageVariant.CPU]: 'CPU only',
};

export const readFieldValues = (
  fields: readonly BackendField[],
  configuration: ConfigurationDocument
): ConfigurationFormValues =>
  Object.fromEntries(fields.map(field => [field.name, readFieldValue(field, configuration)]));

export const writeFieldValues = (fields: readonly BackendField[], values: ConfigurationFormValues): DocumentEdits =>
  Object.fromEntries(fields.map(field => [field.name, writeFieldValue(field, values[field.name] ?? null)]));

export const describeDefault = (field: BackendField): string => FIELD_CONTROLS.of(field).describeDefault(field);

export const describeImageDefault = (images: BackendImages): string | undefined => {
  if (sharedImage(images) !== undefined) {
    return undefined;
  }

  return Object.values(ImageVariant)
    .flatMap(variant => {
      const image = images[variant];

      return image === undefined ? [] : [`${image} on ${IMAGE_VARIANT_LABELS[variant]}`];
    })
    .join(', ');
};

/** Distinguishes a key set to null from one the document does not hold, which inherits instead. */
export const holdsKey = (configuration: ConfigurationDocument, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(configuration, key);

export const describeConfigurationValue = (value: ConfigurationValue): string => {
  if (value === null) {
    return 'null';
  }

  if (typeof value === 'boolean') {
    return value ? 'On' : 'Off';
  }

  if (Array.isArray(value)) {
    return value.map(describeConfigurationValue).join(', ');
  }

  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

export const tidyListText = (field: BackendField, text: string | null): string | null => {
  const saved = writeFieldValue(field, text);
  const tidied = readFieldValue(field, saved === undefined ? {} : { [field.name]: saved });

  return typeof tidied === 'string' ? tidied : null;
};

const readFieldValue = (field: BackendField, configuration: ConfigurationDocument): ConfigurationFormValue =>
  FIELD_CONTROLS.of(field).read(field, configuration[field.name]);

const writeFieldValue = (field: BackendField, value: ConfigurationFormValue): ConfigurationValue | undefined =>
  value === null ? undefined : FIELD_CONTROLS.of(field).write(field, value);
