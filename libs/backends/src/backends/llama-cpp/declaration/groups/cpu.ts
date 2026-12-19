import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';

const GROUP = 'cpu';

export const cpuGroup: BackendGroup = { group: GROUP, label: 'CPU' };

export const cpuFields: BackendField[] = [
  {
    name: 'threads',
    flag: '--threads',
    aliases: ['-t'],
    label: 'Threads',
    description: 'Threads for token generation.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'threadsBatch',
    flag: '--threads-batch',
    aliases: ['-tb'],
    label: 'Batch threads',
    description: 'Threads for prompt processing.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'numa',
    flag: '--numa',
    label: 'NUMA strategy',
    description: 'Thread placement across CPU sockets. Takes effect only with a host with several CPU sockets.',
    group: GROUP,
    type: BackendFieldType.CHOICE,
    choices: ['distribute', 'isolate', 'numactl'],
  },
];
