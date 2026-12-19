<template>
  <mf-configuration-document
    v-model="document"
    v-model:view="view"
    :declaration="declaration"
    :subtitle="subtitle"
    :lead="DEPLOYMENT_LEAD"
    :inherited="inherited"
    :inheriting="hasPreset"
    :applied="effective !== null"
    yaml-label="Deployment YAML"
    yaml-placeholder="# Settings for this deployment. Missing settings are inherited."
    data-testid="configuration-editor"
    @submit="emit('submit')"
  >
    <template #default="{ fields, values: leadValues, setField: setLeadField, inherited: inheritedFor }">
      <mf-configuration-field
        v-if="fields[IMAGE_FIELD]"
        :field="fields[IMAGE_FIELD]"
        :inherited="inheritedFor(IMAGE_FIELD)"
        :default-text="imageDefault"
        :model-value="leadValues[IMAGE_FIELD] ?? null"
        @update:model-value="setLeadField(IMAGE_FIELD, $event)"
      />

      <ui-form-field
        v-if="supports(FleetKey.REPLICAS)"
        :path="FleetKey.REPLICAS"
        label="Replicas"
        help="Set the instance count per selected node. Changing this does not restart existing instances."
      >
        <template #label>
          <mf-configuration-field-label label="Replicas" :from-preset="fromPreset(FleetKey.REPLICAS)" />
        </template>

        <template #default="{ input }">
          <ui-number-input
            v-bind="input"
            :value="replicasValue"
            :min="1"
            :precision="0"
            :placeholder="replicasPlaceholder"
            clearable
            @update:value="setReplicas"
          />
        </template>
      </ui-form-field>

      <ui-form-field
        v-slot="{ input }"
        path="activationPolicy"
        label="Activation policy"
        :help="describeActivationPolicy(activationPolicy)"
      >
        <ui-select
          v-bind="input"
          :value="activationPolicy"
          :options="activationOptions"
          @update:value="setActivationPolicy"
        />
      </ui-form-field>

      <ui-form-field
        v-if="activationPolicy === ActivationPolicy.ON_DEMAND && supports(FleetKey.IDLE_TIMEOUT)"
        :path="FleetKey.IDLE_TIMEOUT"
        label="Idle timeout"
        help="Set how long an unused deployment stays running, for example 30m. Minimum: 1 minute."
      >
        <template #label>
          <mf-configuration-field-label label="Idle timeout" :from-preset="fromPreset(FleetKey.IDLE_TIMEOUT)" />
        </template>

        <template #default="{ input }">
          <ui-input
            v-bind="input"
            :value="idleTimeoutValue ?? ''"
            class="font-mono"
            :placeholder="idleTimeoutPlaceholder"
            clearable
            @update:value="setIdleTimeout"
          />
        </template>
      </ui-form-field>

      <ui-form-field
        v-if="supports(FleetKey.DECLARED_VRAM)"
        :path="FleetKey.DECLARED_VRAM"
        label="Declared VRAM (GiB)"
        help="Set total VRAM use across the deployment's GPUs. This replaces the estimate."
      >
        <template #label>
          <mf-configuration-field-label label="Declared VRAM (GiB)" :from-preset="fromPreset(FleetKey.DECLARED_VRAM)" />
        </template>

        <template #default="{ input }">
          <ui-number-input
            v-bind="input"
            :value="declaredVramValue"
            :min="0.1"
            :max="4096"
            :step="0.5"
            :placeholder="declaredVramPlaceholder"
            clearable
            @update:value="setDeclaredVram"
          />
        </template>
      </ui-form-field>

      <mf-placement-field
        :model-value="placement"
        :document="document"
        :model-id="props.modelId"
        :preset-id="props.presetId"
        :backend="ownBackend"
        :activation-policy="activationPolicy"
        :deployment-id="props.deploymentId"
        :image-configured="imageConfigured"
        @update:model-value="setPlacement"
      />
    </template>

    <template #applied>
      <mf-effective-configuration
        v-if="effective !== null"
        :configuration="effective"
        :placement-nodes="placementNodes"
      />
    </template>

    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>
  </mf-configuration-document>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import IconRocketLaunch from '~icons/material-symbols/rocket-launch-outline-rounded';

import type { BackendId } from '@libs/backends';
import { declarationFor, definitionFor, FleetKey, IMAGE_FIELD, supportsFleetKey } from '@libs/backends';
import type { ConfigurationDocument, DeploymentConfigurationDto, PlacementNodeDto } from '@libs/dto';
import { ActivationPolicy } from '@libs/dto';

import { describeConfigurationValue, describeImageDefault, holdsKey } from '@/utils/configuration/fields';
import type { IPlacementSelection } from '@/utils/configuration/placement';
import { readPlacement, writePlacement } from '@/utils/configuration/placement';
import { describeActivationPolicy, formatActivationPolicy } from '@/utils/deployment';
import { DocumentEdits, applyToDocument, readDocument } from '@/utils/yaml';

import { ISelectOption, UiFormField, UiInput, UiNumberInput, UiSelect } from '@/components/ui';

import MfConfigurationDocument, { ConfigurationView } from './Document.vue';
import MfEffectiveConfiguration from './Effective.vue';
import MfConfigurationField from './Field.vue';
import MfConfigurationFieldLabel from './FieldLabel.vue';
import { IConfigurationLead } from './Fields.vue';
import MfPlacementField from './Placement.vue';

const DEPLOYMENT_LEAD: IConfigurationLead = {
  label: 'Deployment',
  icon: IconRocketLaunch,
  keys: [
    IMAGE_FIELD,
    FleetKey.REPLICAS,
    'activationPolicy',
    FleetKey.IDLE_TIMEOUT,
    FleetKey.DECLARED_VRAM,
    FleetKey.PLACEMENT,
  ],
  fields: [IMAGE_FIELD],
};

const activationOptions: ISelectOption<ActivationPolicy>[] = Object.values(ActivationPolicy).map(policy => ({
  label: formatActivationPolicy(policy),
  value: policy,
}));

const props = withDefaults(
  defineProps<{
    /** Null until a preset or a backend names one, which leaves only the deployment's own fields. */
    backend: BackendId | null;

    hasPreset: boolean;

    modelId: number | null;
    presetId: number | null;

    /** Empty where the deployment holds its whole configuration. */
    inherited?: ConfigurationDocument;

    presetName?: string | null;

    /** As saved, not as edited. Absent before the deployment exists. */
    effective?: DeploymentConfigurationDto | null;

    placementNodes?: PlacementNodeDto[];

    deploymentId?: number | null;
  }>(),
  { inherited: () => ({}), presetName: null, effective: null, placementNodes: () => [], deploymentId: null }
);

const emit = defineEmits<{ submit: [] }>();

const document = defineModel<string>({ required: true });
const activationPolicy = defineModel<ActivationPolicy>('activationPolicy', { required: true });

const view = ref<ConfigurationView>(ConfigurationView.FORM);

/** Null under a preset, as the API refuses a preset and a backend together. */
const ownBackend = computed(() => (props.hasPreset ? null : props.backend));

const declaration = computed(() => (props.backend === null ? null : declarationFor(props.backend)));

const supports = (key: string): boolean => declaration.value === null || supportsFleetKey(declaration.value, key);

const imageDefault = computed(() =>
  props.backend === null ? undefined : describeImageDefault(definitionFor(props.backend).images)
);

const own = computed(() => readDocument(document.value));

const subtitle = computed(() => {
  if (view.value === ConfigurationView.YAML) {
    return 'Edit settings for this deployment. Saving preserves comments and key order.';
  }

  if (view.value === ConfigurationView.APPLIED) {
    return 'View each saved value and where it was set.';
  }

  if (props.presetName !== null) {
    return `Unset fields inherit their values from ${props.presetName}.`;
  }

  return declaration.value === null
    ? 'Choose a preset or backend to configure its settings.'
    : "Edit this deployment's settings.";
});

const replicasValue = computed(() => {
  const replicas = own.value?.[FleetKey.REPLICAS];

  return typeof replicas === 'number' ? replicas : null;
});

const placement = computed(() => readPlacement(own.value ?? {}));

/** The deployment's own key replaces the preset's whole, as the server resolves it. */
const imageConfigured = computed(() => {
  const ownDocument = own.value ?? {};
  const image = holdsKey(ownDocument, IMAGE_FIELD) ? ownDocument[IMAGE_FIELD] : props.inherited[IMAGE_FIELD];

  return typeof image === 'string' && image.length > 0;
});

const replicasPlaceholder = computed(() => describeInherited(FleetKey.REPLICAS, 'Default: 1'));

const idleTimeoutValue = computed(() => {
  const idleTimeout = own.value?.[FleetKey.IDLE_TIMEOUT];

  return typeof idleTimeout === 'string' ? idleTimeout : null;
});

const idleTimeoutPlaceholder = computed(() =>
  describeInherited(FleetKey.IDLE_TIMEOUT, "Default: the fleet's own timeout")
);

const declaredVramValue = computed(() => {
  const declared = own.value?.[FleetKey.DECLARED_VRAM];

  return typeof declared === 'number' ? declared : null;
});

const declaredVramPlaceholder = computed(() => describeInherited(FleetKey.DECLARED_VRAM, 'Default: estimated'));

const describeInherited = (key: string, fallback: string): string =>
  holdsKey(props.inherited, key) ? `Inherited: ${describeConfigurationValue(props.inherited[key])}` : fallback;

const fromPreset = (key: string): boolean => holdsKey(props.inherited, key) && (own.value?.[key] ?? null) === null;

const applyEdits = (edits: DocumentEdits) => {
  document.value = applyToDocument(document.value, edits);
};

const setActivationPolicy = (next: ActivationPolicy | null) => {
  if (next !== null) {
    activationPolicy.value = next;
  }
};

const setReplicas = (next: number | null) => {
  applyEdits({ [FleetKey.REPLICAS]: next ?? undefined });
};

const setIdleTimeout = (next: string) => {
  applyEdits({ [FleetKey.IDLE_TIMEOUT]: next.trim().length === 0 ? undefined : next.trim() });
};

const setDeclaredVram = (next: number | null) => {
  applyEdits({ [FleetKey.DECLARED_VRAM]: next ?? undefined });
};

const setPlacement = (next: IPlacementSelection) => {
  applyEdits({ [FleetKey.PLACEMENT]: writePlacement(own.value ?? {}, next) });
};
</script>
