import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';

/** llama.cpp refuses a repeat penalty of 0 or below at start, and the bounds take no exclusive minimum. */
const REPEAT_PENALTY_MIN = 0.01;

const GROUP = 'sampling';

export const samplingGroup: BackendGroup = { group: GROUP, label: 'Sampling' };

export const samplingFields: BackendField[] = [
  {
    name: 'temperature',
    flag: '--temp',
    aliases: ['--temperature'],
    label: 'Temperature',
    description: '0 picks the likeliest token. Requests can override this.',
    group: GROUP,
    type: BackendFieldType.NUMBER,
    min: 0,
  },
  {
    name: 'topK',
    flag: '--top-k',
    label: 'Top-k',
    description: 'Sample from this many likeliest tokens; 0 disables the limit. Requests can override this.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: 'topP',
    flag: '--top-p',
    label: 'Top-p',
    description: 'Cumulative token probability, from 0 to 1; 1 disables the limit. Requests can override this.',
    group: GROUP,
    type: BackendFieldType.NUMBER,
    min: 0,
    max: 1,
  },
  {
    name: 'minP',
    flag: '--min-p',
    label: 'Min-p',
    description:
      'Minimum probability relative to the likeliest token, from 0 to 1; 0 disables it. Requests can override this.',
    group: GROUP,
    type: BackendFieldType.NUMBER,
    min: 0,
    max: 1,
  },
  {
    name: 'repeatPenalty',
    flag: '--repeat-penalty',
    label: 'Repeat penalty',
    description: 'Penalty for repeated tokens; 1 disables it. Requests can override this.',
    group: GROUP,
    type: BackendFieldType.NUMBER,
    min: REPEAT_PENALTY_MIN,
  },
];
