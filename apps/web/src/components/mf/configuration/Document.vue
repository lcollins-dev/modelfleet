<template>
  <ui-card title="Settings" :subtitle="props.subtitle" flush>
    <template #header-extra>
      <ui-segmented-control v-model:value="view" :options="viewOptions" />
    </template>

    <template v-if="view === ConfigurationView.FORM">
      <div v-if="own === null" class="px-6 py-5">
        <ui-notice type="error" title="Invalid YAML">
          Your text is still in the YAML view. Fix the YAML to use the form.
        </ui-notice>
      </div>

      <ui-empty v-else-if="props.declaration === null && props.emptyText !== null">{{ props.emptyText }}</ui-empty>

      <mf-configuration-fields
        v-else
        v-model="fieldValues"
        :declaration="props.declaration"
        :inherited="props.inherited"
        :own="own"
        :inheriting="props.inheriting"
        :lead="props.lead"
        @submit="emit('submit')"
      >
        <template #default="scope">
          <slot v-bind="scope" />
        </template>
      </mf-configuration-fields>
    </template>

    <div v-else-if="view === ConfigurationView.YAML" class="px-6 py-5">
      <ui-textarea
        v-model:value="document"
        :rows="24"
        code
        :aria-label="props.yamlLabel"
        :placeholder="props.yamlPlaceholder"
      />
    </div>

    <slot v-else-if="offersApplied" name="applied" />

    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>
  </ui-card>
</template>

<script lang="ts">
export enum ConfigurationView {
  FORM = 'form',
  YAML = 'yaml',
  APPLIED = 'applied',
}
</script>

<script setup lang="ts">
import { computed, useSlots, watch } from 'vue';

import { BackendDeclaration, FleetKey, supportsFleetKey } from '@libs/backends';
import type { ConfigurationDocument } from '@libs/dto';

import { ConfigurationFormValues, holdsKey, readFieldValues, writeFieldValues } from '@/utils/configuration/fields';
import { DocumentEdits, applyToDocument, readDocument } from '@/utils/yaml';

import { ISegmentedControlOption, UiCard, UiEmpty, UiNotice, UiSegmentedControl, UiTextarea } from '@/components/ui';

import MfConfigurationFields, { IConfigurationLead } from './Fields.vue';

const props = withDefaults(
  defineProps<{
    /** Null before a backend is chosen, which leaves only the lead fields. */
    declaration: BackendDeclaration | null;

    subtitle: string;
    lead: IConfigurationLead;
    yamlLabel: string;
    yamlPlaceholder: string;

    inherited?: ConfigurationDocument;
    inheriting?: boolean;

    /** Replaces the form until a backend is chosen. Null shows the lead fields instead. */
    emptyText?: string | null;

    applied?: boolean;
  }>(),
  { inherited: () => ({}), inheriting: false, emptyText: null, applied: false }
);

const emit = defineEmits<{ submit: [] }>();

const document = defineModel<string>({ required: true });
const view = defineModel<ConfigurationView>('view', { default: ConfigurationView.FORM });

const slots = useSlots();

const offersApplied = computed(() => props.applied && slots.applied !== undefined);

const viewOptions = computed<ISegmentedControlOption<ConfigurationView>[]>(() => [
  { value: ConfigurationView.FORM, label: 'Form' },
  { value: ConfigurationView.YAML, label: 'YAML' },
  ...(offersApplied.value ? [{ value: ConfigurationView.APPLIED, label: 'Applied' }] : []),
]);

const own = computed(() => readDocument(document.value));

const supports = (key: string): boolean => props.declaration === null || supportsFleetKey(props.declaration, key);

// A setting the new backend hides would otherwise be saved unseen and refused under no visible field.
watch(
  () => props.declaration,
  () => {
    const unsupported = Object.values(FleetKey).filter(key => !supports(key) && holdsKey(own.value ?? {}, key));

    if (unsupported.length > 0) {
      applyEdits(Object.fromEntries(unsupported.map(key => [key, undefined])));
    }
  }
);

const fieldValues = computed<ConfigurationFormValues>({
  get: () => (props.declaration === null ? {} : readFieldValues(props.declaration.fields, own.value ?? {})),
  set: next => {
    if (props.declaration !== null) {
      applyEdits(writeFieldValues(props.declaration.fields, next));
    }
  },
});

const applyEdits = (edits: DocumentEdits) => {
  document.value = applyToDocument(document.value, edits);
};
</script>
