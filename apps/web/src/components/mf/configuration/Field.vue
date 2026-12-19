<template>
  <ui-form-field :label="field.label" :path="field.name" data-testid="configuration-field">
    <template #label>
      <mf-configuration-field-label :label="field.label" :overridden="overridden" :from-preset="fromPreset" />
    </template>

    <template #help>
      {{ field.description }}
      <span class="font-mono">{{ field.name }}</span>
    </template>

    <template #default="{ input }">
      <ui-select
        v-if="control.input === FieldInput.SELECT"
        v-bind="input"
        :value="control.selectedOption(value)"
        :options="options"
        :placeholder="placeholder"
        clearable
        @update:value="setOption"
      />

      <mf-configuration-model-reference
        v-else-if="control.input === FieldInput.MODEL_REFERENCE && modelType !== undefined"
        v-bind="input"
        :model-value="stringValue"
        :model-type="modelType"
        :placeholder="placeholder"
        :inherited="inheritedReference"
        @update:model-value="setValue"
      />

      <ui-number-input
        v-else-if="control.input === FieldInput.NUMBER"
        v-bind="input"
        :value="numberValue"
        :placeholder="placeholder"
        :min="bounds?.min"
        :max="bounds?.max"
        :precision="bounds?.precision"
        clearable
        @update:value="setValue"
      />

      <ui-textarea
        v-else-if="control.input === FieldInput.TEXTAREA"
        v-bind="input"
        :value="listText ?? ''"
        :placeholder="listPlaceholder"
        :rows="4"
        code
        @update:value="setListText"
        @blur="tidyListInput"
      />

      <ui-input
        v-else-if="control.input === FieldInput.NUMBER_LIST"
        v-bind="input"
        :value="listText ?? ''"
        class="font-mono"
        :placeholder="listPlaceholder"
        :allow-input="allowsNumberListInput"
        clearable
        @update:value="setListText"
        @blur="tidyListInput"
      />

      <ui-input
        v-else-if="control.input === FieldInput.TEXT"
        v-bind="input"
        :value="stringValue ?? ''"
        :placeholder="placeholder"
        clearable
        @update:value="setText"
      />

      <div v-if="overridden" class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
        <span class="min-w-0 truncate">
          {{ control.presetLabel }}
          <span class="font-mono text-normal">{{ describeConfigurationValue(inherited ?? null) }}</span>
        </span>

        <ui-button type="text" @click="value = null">
          <template #icon>
            <icon-settings-backup-restore class="size-4" />
          </template>
          {{ control.restoreLabel }}
        </ui-button>
      </div>
    </template>
  </ui-form-field>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import IconSettingsBackupRestore from '~icons/material-symbols/settings-backup-restore-rounded';

import { BackendField } from '@libs/backends';
import type { ConfigurationValue } from '@libs/dto';

import { ConfigurationFormValue, FIELD_CONTROLS, FieldInput } from '@/utils/configuration/controls';
import { describeConfigurationValue, describeDefault, tidyListText } from '@/utils/configuration/fields';

import { UiButton, UiFormField, UiInput, UiNumberInput, UiSelect, UiTextarea } from '@/components/ui';

import MfConfigurationFieldLabel from './FieldLabel.vue';
import MfConfigurationModelReference from './ModelReference.vue';

const NUMBER_LIST_CHARACTERS = /[\d.,\s-]/g;

/** Vue casts an unbound prop whose type admits a boolean to false, so `inherited` needs its explicit default. */
const props = withDefaults(
  defineProps<{
    field: BackendField;

    /** Absent where no preset sets the key, which a null value does not mean. */
    inherited?: ConfigurationValue;

    defaultText?: string;
  }>(),
  { inherited: undefined, defaultText: undefined }
);

const value = defineModel<ConfigurationFormValue>({ required: true });

const control = computed(() => FIELD_CONTROLS.of(props.field));

const stringValue = computed(() => (typeof value.value === 'string' ? value.value : null));
const numberValue = computed(() => (typeof value.value === 'number' ? value.value : null));

const inherits = computed(() => props.inherited !== undefined);

const overridden = computed(() => inherits.value && value.value !== null);

const fromPreset = computed(() => inherits.value && !overridden.value);

const placeholder = computed(() =>
  fromPreset.value
    ? `Inherited: ${describeConfigurationValue(props.inherited ?? null)}`
    : `Default: ${props.defaultText ?? describeDefault(props.field)}`
);

const listPlaceholder = computed(() =>
  fromPreset.value ? placeholder.value : (control.value.listPlaceholder ?? placeholder.value)
);

const inheritedReference = computed(() => (typeof props.inherited === 'string' ? props.inherited : null));

const options = computed(() => control.value.options?.(props.field) ?? []);

const bounds = computed(() => control.value.bounds?.(props.field));

const modelType = computed(() => control.value.modelType?.(props.field));

const setValue = (next: ConfigurationFormValue) => {
  value.value = next;
};

const setText = (next: string) => {
  value.value = next === '' ? null : next;
};

/** The model value comes back parsed, which would strip a trailing `.`, `,` or newline from what is being typed. */
const listText = ref<string | null>(stringValue.value);

watch(stringValue, next => {
  if (tidyListText(props.field, next) !== tidyListText(props.field, listText.value)) {
    listText.value = next;
  }
});

/** Compares with the current text, so an entry such as `auto` or `1e-7` from the YAML can still be edited away. */
const allowsNumberListInput = (text: string): boolean => strayCharacters(text) <= strayCharacters(listText.value ?? '');

const strayCharacters = (text: string): number => text.replace(NUMBER_LIST_CHARACTERS, '').length;

const setListText = (next: string) => {
  listText.value = next;
  value.value = next;
};

const tidyListInput = () => {
  listText.value = tidyListText(props.field, listText.value);
  value.value = listText.value;
};

const setOption = (next: string | null) => {
  value.value = control.value.optionValue(next);
};
</script>
