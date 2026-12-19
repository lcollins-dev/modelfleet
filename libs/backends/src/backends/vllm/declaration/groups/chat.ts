import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { VllmField } from '../names';

const GROUP = 'chat';

export const chatGroup: BackendGroup = { group: GROUP, label: 'Chat' };

export const chatFields: BackendField[] = [
  {
    name: 'chatTemplate',
    flag: '--chat-template',
    label: 'Chat template',
    description: "Replace the model's template with a one-line Jinja template or a container path.",
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'defaultChatTemplateKwargs',
    flag: '--default-chat-template-kwargs',
    label: 'Chat template arguments',
    description: 'Arguments for every request as JSON, such as {"enable_thinking": false}. Requests can override them.',
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'chatTemplateContentFormat',
    flag: '--chat-template-content-format',
    label: 'Content format',
    description:
      'String passes text; openai passes a list of media parts; auto detects the format. Follow the model card: a wrong format garbles prompts without an error.',
    group: GROUP,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'string', 'openai'],
  },
  {
    name: VllmField.TOOL_CALL_PARSER,
    label: 'Tool-call parser',
    description:
      "Enables automatic tool choice using the model's tool-call format. A parser missing from the image prevents launch.",
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'excludeToolsWhenToolChoiceNone',
    flag: '--exclude-tools-when-tool-choice-none',
    aliases: ['--no-exclude-tools-when-tool-choice-none'],
    label: 'Hide tools when none chosen',
    description: 'Omit tool definitions when the request sets tool choice to none.',
    group: GROUP,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'reasoningParser',
    flag: '--reasoning-parser',
    label: 'Reasoning parser',
    description: 'Separate reasoning from the answer. A parser missing from the image prevents launch.',
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
];
