import { BackendDeclaration, CONFIGURATION_SCHEMA_VERSION } from '../../../configuration';
import { ModelFormat } from '../../../model';
import { contextFields, contextGroup } from './groups/context';
import { cpuFields, cpuGroup } from './groups/cpu';
import { gpuFields, gpuGroup } from './groups/gpu';
import { memoryFields, memoryGroup } from './groups/memory';
import { multimodalFields, multimodalGroup } from './groups/multimodal';
import { samplingFields, samplingGroup } from './groups/sampling';
import { serverFields, serverGroup } from './groups/server';
import { speculativeFields, speculativeGroup } from './groups/speculative';
import { LlamaCppField } from './names';

export { LlamaCppField } from './names';

export const llamaCppDeclaration: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [ModelFormat.GGUF],
  groups: [
    contextGroup,
    gpuGroup,
    memoryGroup,
    cpuGroup,
    multimodalGroup,
    speculativeGroup,
    samplingGroup,
    serverGroup,
  ],
  fields: [
    ...contextFields,
    ...gpuFields,
    ...memoryFields,
    ...cpuFields,
    ...multimodalFields,
    ...speculativeFields,
    ...samplingFields,
    ...serverFields,
  ],
  referenceRequirements: [
    {
      choiceField: LlamaCppField.SPECULATIVE_TYPE,
      choices: ['draft-dflash', 'draft-dflash2', 'draft-lilicorr', 'draft-dspark'],
      referenceField: LlamaCppField.DRAFT_MODEL,
      architecture: 'dflash',
    },
  ],
};
