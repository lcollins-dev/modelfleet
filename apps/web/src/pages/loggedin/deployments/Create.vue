<template>
  <ui-page-container wide>
    <ui-page-heading />

    <div v-if="loadingSource" class="flex justify-center py-8">
      <ui-spinner />
    </div>

    <ui-card v-else-if="sourceId !== null && !source">
      <ui-empty>Could not load the deployment to duplicate.</ui-empty>
    </ui-card>

    <template v-else>
      <mf-deployment-identity
        v-model:name="form.name"
        v-model:description="form.description"
        v-model:model-id="form.modelId"
        v-model:preset-id="form.presetId"
        v-model:backend="form.backend"
        :preset-name="presetName"
        :model-name="source?.modelName"
        @submit="doCreateDeployment"
      />

      <mf-configuration-editor
        v-model="form.document"
        v-model:activation-policy="form.activationPolicy"
        :backend="form.backend"
        :has-preset="form.presetId !== null"
        :model-id="form.modelId"
        :preset-id="form.presetId"
        :inherited="inherited"
        :preset-name="presetName"
        @submit="doCreateDeployment"
      >
        <template #footer>
          <div class="flex gap-2">
            <ui-button @click="goBack()">Cancel</ui-button>

            <ui-button type="primary" :loading="saving" @click="doCreateDeployment">Create Deployment</ui-button>
          </div>
        </template>
      </mf-configuration-editor>
    </template>
  </ui-page-container>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { BackendId } from '@libs/backends';
import type { ConfigurationDocument, CreateDeploymentRequestDto, DeploymentDto } from '@libs/dto';
import { ActivationPolicy } from '@libs/dto';

import { useLogService } from '@/services/LogService';
import { useDeploymentAdminService } from '@/services/api/admin/DeploymentAdminService';
import { usePresetAdminService } from '@/services/api/admin/PresetAdminService';
import { useToastStore } from '@/stores/toast';

import { MfConfigurationEditor, MfDeploymentIdentity } from '@/components/mf';
import { UiButton, UiCard, UiEmpty, UiPageContainer, UiPageHeading, UiSpinner } from '@/components/ui';

import { useGoBack } from '@/composables/useGoBack';
import { usePage } from '@/composables/usePage';

interface ICreateDeploymentForm {
  name: string;
  description: string;
  modelId: number | null;
  presetId: number | null;
  backend: BackendId | null;
  activationPolicy: ActivationPolicy;
  document: string;
}

const logService = useLogService();
const logger = logService.createLogger('pages/loggedin/deployments/Create');

const route = useRoute();
const router = useRouter();
const { goBack } = useGoBack();

const toastStore = useToastStore();
const deploymentAdminService = useDeploymentAdminService();
const presetAdminService = usePresetAdminService();

const form = reactive<ICreateDeploymentForm>({
  name: '',
  description: '',
  modelId: null,
  presetId: null,
  backend: BackendId.LLAMA_CPP,
  activationPolicy: ActivationPolicy.ALWAYS,
  document: '',
});

const sourceId =
  typeof route.query.from === 'string' && /^\d+$/.test(route.query.from) ? parseInt(route.query.from, 10) : null;

const source = ref<DeploymentDto | null>(null);
// Holds the form back until the source is read, so the editor's backend check never runs against the default backend.
const loadingSource = ref(sourceId !== null);

const preset = ref<{ name: string; configuration: ConfigurationDocument } | null>(null);

const saving = ref(false);

const ownBackend = computed(() => (form.presetId === null ? form.backend : null));

const presetName = computed(() => (form.presetId === null ? null : (preset.value?.name ?? null)));

usePage({
  title: () => (sourceId === null ? 'New deployment' : 'Duplicate deployment'),
  subtitle: () => {
    if (sourceId === null) {
      return 'Name it, pick a preset or a backend and a model, then change only what you need.';
    }

    return source.value === null
      ? undefined
      : `Copied from ${source.value.name}. Give it its own serving name, then change what you need.`;
  },
  back: sourceId === null ? '/deployments' : `/deployments/${sourceId}`,
  transient: true,
});

const inherited = computed<ConfigurationDocument>(() =>
  form.presetId === null ? {} : (preset.value?.configuration ?? {})
);

const doGetPreset = (presetId: number) => {
  presetAdminService
    .getPreset(presetId)
    .then(loaded => {
      preset.value = { name: loaded.name, configuration: loaded.configuration };
    })
    .catch((error: unknown) => {
      logger.error({ error }, 'doGetPreset(): Failed to read the preset this deployment inherits from');
    });
};

// Copies the document as written, not the effective configuration, so the copy keeps inheriting from its preset.
const seedFrom = (loaded: DeploymentDto) => {
  form.name = loaded.name;
  form.description = loaded.description ?? '';
  form.modelId = loaded.modelId;
  form.presetId = loaded.presetId;
  form.backend = loaded.backend;
  form.activationPolicy = loaded.activationPolicy;
  form.document = loaded.document;
};

const doGetSource = (requested: number) => {
  deploymentAdminService
    .getDeployment(requested)
    .then(loaded => {
      source.value = loaded;
      seedFrom(loaded);
    })
    .finally(() => {
      loadingSource.value = false;
    })
    .catch((error: unknown) => {
      logger.error({ error }, 'doGetSource(): Failed to read the deployment to duplicate');
    });
};

const createRequest = (): CreateDeploymentRequestDto => ({
  name: form.name,
  modelId: form.modelId ?? 0,
  presetId: form.presetId ?? undefined,
  backend: ownBackend.value ?? undefined,
  activationPolicy: form.activationPolicy,
  description: form.description,
  document: form.document,
});

const doCreateDeployment = () => {
  saving.value = true;
  deploymentAdminService
    .createDeployment(createRequest())
    .then(created => {
      toastStore.addToast(
        'Deployment created',
        form.activationPolicy === ActivationPolicy.ALWAYS ? 'Starting automatically.' : 'Starts on the first request.'
      );

      router.push(`/deployments/${created.id}`).catch((error: unknown) => {
        logger.error({ error }, 'doCreateDeployment(): Failed to navigate to deployment');
      });
    })
    .finally(() => {
      saving.value = false;
    })
    .catch((error: unknown) => {
      logger.error({ error }, 'doCreateDeployment(): Failed to create deployment');
    });
};

watch(
  () => form.presetId,
  presetId => {
    preset.value = null;

    if (presetId !== null) {
      doGetPreset(presetId);
    }
  }
);

if (sourceId !== null) {
  doGetSource(sourceId);
}
</script>
