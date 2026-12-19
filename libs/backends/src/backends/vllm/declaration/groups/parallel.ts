import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { VllmField } from '../names';

const GROUP = 'parallel';

export const parallelGroup: BackendGroup = { group: GROUP, label: 'Parallelism' };

export const parallelFields: BackendField[] = [
  {
    name: VllmField.PIPELINE_PARALLEL_SIZE,
    flag: '--pipeline-parallel-size',
    aliases: ['-pp'],
    label: 'Pipeline stages',
    description: 'Layer groups spread across the selected GPUs. Must divide the selected GPU count.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
];
