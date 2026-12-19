<template>
  <ui-form @submit="emit('submit')">
    <ui-card title="Details">
      <div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <ui-form-field
          v-slot="{ input }"
          path="name"
          label="Name"
          help="Shown when you pick a preset for a deployment."
        >
          <ui-input v-bind="input" v-model:value="name" placeholder="vLLM BF16 throughput" />
        </ui-form-field>

        <ui-form-field v-slot="{ input }" path="backend" label="Backend" :help="backendHelp">
          <ui-input v-if="props.backendLocked" v-bind="input" :value="backend ?? ''" class="font-mono" disabled />

          <ui-select
            v-else
            v-bind="input"
            :value="backend"
            :options="backendOptions"
            placeholder="Pick one"
            @update:value="setBackend"
          />
        </ui-form-field>

        <ui-form-field
          v-slot="{ input }"
          path="description"
          label="Description"
          help="Optional. What the preset is tuned for."
          class="sm:col-span-2"
        >
          <ui-textarea
            v-bind="input"
            v-model:value="description"
            :rows="2"
            placeholder="Tuned for batch throughput on BF16 weights"
          />
        </ui-form-field>
      </div>

      <button type="submit" class="hidden" tabindex="-1" aria-hidden="true" />
    </ui-card>
  </ui-form>

  <mf-configuration-document
    v-model="document"
    v-model:view="view"
    :declaration="declaration"
    :subtitle="subtitle"
    :lead="BACKEND_LEAD"
    empty-text="Choose a backend to configure its settings."
    yaml-label="Preset YAML"
    yaml-placeholder="# Settings deployments using this preset start from."
    data-testid="preset-settings"
    @submit="emit('submit')"
  >
    <template #default="{ fields, values: fieldValues, setField, inherited: inheritedFor }">
      <mf-configuration-field
        v-if="fields[IMAGE_FIELD]"
        :field="fields[IMAGE_FIELD]"
        :inherited="inheritedFor(IMAGE_FIELD)"
        :default-text="imageDefault"
        :model-value="fieldValues[IMAGE_FIELD] ?? null"
        @update:model-value="setField(IMAGE_FIELD, $event)"
      />

      <ui-form-field
        v-if="declaration !== null && supportsFleetKey(declaration, FleetKey.REPLICAS)"
        v-slot="{ input }"
        :path="FleetKey.REPLICAS"
        label="Replicas"
        help="Set the instance count per selected node."
      >
        <ui-number-input
          v-bind="input"
          :value="replicas"
          :min="1"
          :precision="0"
          placeholder="Default: 1"
          clearable
          @update:value="setReplicas"
        />
      </ui-form-field>
    </template>

    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>
  </mf-configuration-document>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import IconInventory from '~icons/material-symbols/inventory-2-outline-rounded';

import { BackendId, declarationFor, definitionFor, FleetKey, IMAGE_FIELD, supportsFleetKey } from '@libs/backends';

import { describeImageDefault, holdsKey } from '@/utils/configuration/fields';
import { applyToDocument, readDocument } from '@/utils/yaml';

import {
  ISelectOption,
  UiCard,
  UiForm,
  UiFormField,
  UiInput,
  UiNumberInput,
  UiSelect,
  UiTextarea,
} from '@/components/ui';

import MfConfigurationDocument, { ConfigurationView } from '../configuration/Document.vue';
import MfConfigurationField from '../configuration/Field.vue';
import { IConfigurationLead } from '../configuration/Fields.vue';

const BACKEND_LEAD: IConfigurationLead = {
  label: 'Backend',
  icon: IconInventory,
  keys: [IMAGE_FIELD, FleetKey.REPLICAS],
  fields: [IMAGE_FIELD],
};

const emit = defineEmits<{ submit: [] }>();

const name = defineModel<string>('name', { required: true });
const description = defineModel<string>('description', { required: true });
const backend = defineModel<BackendId | null>('backend', { required: true });
const document = defineModel<string>('document', { required: true });

const props = defineProps({
  backendLocked: {
    type: Boolean,
    default: false,
  },
});

const view = ref<ConfigurationView>(ConfigurationView.FORM);

const backendOptions = computed<ISelectOption<BackendId>[]>(() =>
  Object.values(BackendId).map(id => ({ label: id, value: id }))
);

const backendHelp = computed(() =>
  props.backendLocked
    ? 'Set when the preset was created. Create a new preset for another backend.'
    : 'Choose the backend. You cannot change it later.'
);

const declaration = computed(() => (backend.value === null ? null : declarationFor(backend.value)));

const subtitle = computed(() =>
  view.value === ConfigurationView.YAML
    ? 'Edit settings for this preset. Saving preserves comments and key order.'
    : 'Deployments using this preset start from these values.'
);

const imageDefault = computed(() =>
  backend.value === null ? undefined : describeImageDefault(definitionFor(backend.value).images)
);

const replicas = computed(() => {
  const value = readDocument(document.value)?.[FleetKey.REPLICAS];

  return typeof value === 'number' ? value : null;
});

const setReplicas = (next: number | null) => {
  document.value = applyToDocument(document.value, { [FleetKey.REPLICAS]: next ?? undefined });
};

// Drops the old backend's fields before switching, so the fleet-key clean-up the switch triggers reads the edited document.
const setBackend = (next: BackendId | null) => {
  const own = readDocument(document.value);

  if (own !== null && declaration.value !== null && next !== null) {
    const kept = new Set(declarationFor(next).fields.map(field => field.name));
    const dropped = declaration.value.fields
      .map(field => field.name)
      .filter(name => !kept.has(name) && holdsKey(own, name));

    if (dropped.length > 0) {
      document.value = applyToDocument(document.value, Object.fromEntries(dropped.map(name => [name, undefined])));
    }
  }

  backend.value = next;
};
</script>
