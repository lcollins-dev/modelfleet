import { CONFIGURATION_SCHEMA_VERSION, BackendDeclaration, BackendFieldType } from '../../configuration';
import { ModelFormat } from '../../model';

/** The codes the `kokoro` package's pipeline accepts. */
const LANGUAGE_CODES = ['a', 'b', 'e', 'f', 'h', 'i', 'j', 'p', 'z'];

const LOG_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'SUCCESS', 'WARNING', 'ERROR', 'CRITICAL'];

const VOICE = 'voice';
const TEXT = 'text';
const SERVER = 'server';

export const kokoroDeclaration: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [ModelFormat.PYTORCH],
  groups: [
    { group: VOICE, label: 'Voice' },
    { group: TEXT, label: 'Text processing' },
    { group: SERVER, label: 'Server' },
  ],
  fields: [
    {
      name: 'defaultVoice',
      variable: 'DEFAULT_VOICE',
      label: 'Default voice',
      description:
        'Voice for requests that name none and for startup. Must be built into the image; an unknown voice prevents launch.',
      group: VOICE,
      type: BackendFieldType.TEXT,
      minLength: 1,
    },
    {
      name: 'defaultLanguage',
      variable: 'DEFAULT_VOICE_CODE',
      label: 'Default language',
      description:
        'Language code: a US English, b UK English, e Spanish, f French, h Hindi, i Italian, j Japanese, p Brazilian Portuguese, z Mandarin. Requests can override it with lang_code.',
      group: VOICE,
      type: BackendFieldType.CHOICE,
      choices: LANGUAGE_CODES,
    },
    {
      name: 'volumeMultiplier',
      variable: 'DEFAULT_VOLUME_MULTIPLIER',
      label: 'Volume multiplier',
      description: 'Audio gain, from 0 to 10.',
      group: VOICE,
      type: BackendFieldType.NUMBER,
      min: 0,
      max: 10,
    },
    {
      name: 'textNormalization',
      variable: 'ADVANCED_TEXT_NORMALIZATION',
      label: 'Text normalisation',
      description: 'Read numbers, URLs, emails and units as words. English only.',
      group: TEXT,
      type: BackendFieldType.BOOLEAN,
    },
    {
      name: 'logLevel',
      variable: 'API_LOG_LEVEL',
      label: 'Log level',
      description: "Logging detail. DEBUG logs every request's text.",
      group: SERVER,
      type: BackendFieldType.CHOICE,
      choices: LOG_LEVELS,
      default: 'INFO',
    },
  ],
};
