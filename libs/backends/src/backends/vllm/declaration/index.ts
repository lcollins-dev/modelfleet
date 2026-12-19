import { BackendDeclaration, CONFIGURATION_SCHEMA_VERSION, FleetKey } from '../../../configuration';
import { ModelFormat } from '../../../model';
import { chatFields, chatGroup } from './groups/chat';
import { loadingFields, loadingGroup } from './groups/loading';
import { memoryFields, memoryGroup } from './groups/memory';
import { multimodalFields, multimodalGroup } from './groups/multimodal';
import { parallelFields, parallelGroup } from './groups/parallel';
import { poolingFields, poolingGroup } from './groups/pooling';
import { samplingFields, samplingGroup } from './groups/sampling';
import { speculativeFields, speculativeGroup } from './groups/speculative';

export { VllmField } from './names';

export const vllmDeclaration: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [ModelFormat.SAFETENSORS],
  groups: [
    memoryGroup,
    parallelGroup,
    speculativeGroup,
    loadingGroup,
    multimodalGroup,
    chatGroup,
    samplingGroup,
    poolingGroup,
  ],
  fields: [
    ...memoryFields,
    ...parallelFields,
    ...speculativeFields,
    ...loadingFields,
    ...multimodalFields,
    ...chatFields,
    ...samplingFields,
    ...poolingFields,
  ],

  // Each replica on a node takes the same cards, and each claims its share of every one of them.
  unsupportedFleetKeys: [FleetKey.REPLICAS],
};
