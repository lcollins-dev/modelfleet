import type { Component } from 'vue';
import IconCallSplit from '~icons/material-symbols/call-split-outline-rounded';
import IconCasino from '~icons/material-symbols/casino-outline-rounded';
import IconChat from '~icons/material-symbols/chat-outline-rounded';
import IconDeployedCode from '~icons/material-symbols/deployed-code-outline-rounded';
import IconDeveloperBoard from '~icons/material-symbols/developer-board-outline-rounded';
import IconDns from '~icons/material-symbols/dns-outline-rounded';
import IconFastForward from '~icons/material-symbols/fast-forward-outline-rounded';
import IconGraphicEq from '~icons/material-symbols/graphic-eq-outline-rounded';
import IconImage from '~icons/material-symbols/image-outline-rounded';
import IconInventory2 from '~icons/material-symbols/inventory-2-outline-rounded';
import IconLayers from '~icons/material-symbols/layers-outline-rounded';
import IconMemory from '~icons/material-symbols/memory-outline-rounded';
import IconRecordVoiceOver from '~icons/material-symbols/record-voice-over-outline-rounded';
import IconScatterPlot from '~icons/material-symbols/scatter-plot-outline-rounded';
import IconStorage from '~icons/material-symbols/storage-rounded';
import IconTerminal from '~icons/material-symbols/terminal-rounded';
import IconTextFields from '~icons/material-symbols/text-fields-outline-rounded';
import IconTune from '~icons/material-symbols/tune-rounded';
import IconVoiceSelection from '~icons/material-symbols/voice-selection-outline-rounded';

import { BackendField, BackendGroup, BackendHeading } from '@libs/backends';

export interface IHeadedFields {
  /** Null for the fields that name no heading. */
  heading: BackendHeading | null;

  fields: BackendField[];
}

const GROUP_ICONS: Record<string, Component | undefined> = {
  container: IconInventory2,
  context: IconLayers,
  gpu: IconMemory,
  memory: IconStorage,
  parallel: IconCallSplit,
  cpu: IconDeveloperBoard,
  multimodal: IconImage,
  speculative: IconFastForward,
  sampling: IconCasino,
  loading: IconDeployedCode,
  pooling: IconScatterPlot,
  chat: IconChat,
  decoding: IconGraphicEq,
  vad: IconVoiceSelection,
  voice: IconRecordVoiceOver,
  text: IconTextFields,
  server: IconDns,
  advanced: IconTerminal,
};

export const configurationGroupIcon = (group: string): Component => GROUP_ICONS[group] ?? IconTune;

/** The fields naming no heading first, then each heading's in the group's order, leaving out a block with none. */
export const headedFields = (group: BackendGroup, fields: BackendField[]): IHeadedFields[] =>
  [
    { heading: null, fields: fields.filter(field => field.heading === undefined) },
    ...(group.headings ?? []).map(heading => ({
      heading,
      fields: fields.filter(field => field.heading === heading.heading),
    })),
  ].filter(block => block.fields.length > 0);
