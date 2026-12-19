<template>
  <ui-page-container>
    <ui-page-heading />

    <ui-form :name="FORM_NAME" @submit="doCreateApiKey">
      <ui-card>
        <ui-form-field v-slot="{ input }" label="Name" help="Helps you recognise the key in the list." path="name">
          <ui-input
            v-model:value="name"
            v-bind="input"
            name="api-key-name"
            autocomplete="off"
            placeholder="nightly-eval"
            :disabled="loading"
          />
        </ui-form-field>

        <ui-form-field
          v-slot="{ input }"
          label="Type"
          help="Choose deployment calls or fleet access over MCP."
          path="type"
        >
          <ui-select
            v-bind="input"
            v-model:value="keyType"
            :options="TYPE_OPTIONS"
            name="api-key-type"
            :disabled="loading"
            data-testid="api-key-type"
          />
        </ui-form-field>

        <template #footer>
          <div class="flex gap-2">
            <ui-button :disabled="loading" @click="goBack()">Cancel</ui-button>

            <ui-button type="primary" native-type="submit" :loading="loading">Create Key</ui-button>
          </div>
        </template>
      </ui-card>
    </ui-form>

    <ui-modal v-model:show="showToken" class="max-w-md" title="Copy your key now">
      <template #icon>
        <ui-disc-icon :icon="IconPriorityHigh" :size="20" class="bg-warning text-surface" />
      </template>

      <template v-if="created">
        <p class="mb-4 mt-0">The key is shown only once. If you lose it, revoke it and create another.</p>

        <ui-copy-values>
          <ui-copy-value :value="created.token" label="Key" value-test-id="api-key-token" />
        </ui-copy-values>

        <template v-if="setupPrompt !== null">
          <p class="mb-2 mt-4">Paste this into your agent or MCP client:</p>

          <div
            class="whitespace-pre-wrap break-words rounded-lg border border-divider bg-inset px-3 py-2.5 font-mono text-xs text-highlight"
            data-testid="api-key-setup-prompt"
            v-text="setupPrompt"
          ></div>

          <ui-copy-button :value="setupPrompt" label="Copy prompt" bordered class="mt-2" />
        </template>

        <div class="mt-5 flex justify-end">
          <ui-button type="primary" @click="showToken = false">Done</ui-button>
        </div>
      </template>
    </ui-modal>
  </ui-page-container>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import IconPriorityHigh from '~icons/material-symbols/priority-high-rounded';

import type { CreateApiKeyResponseDto } from '@libs/dto';
import { ApiKeyType } from '@libs/dto';

import { formatApiKeyType } from '@/utils/apiKey';

import { useLogService } from '@/services/LogService';
import { useApiKeyAdminService } from '@/services/api/admin/ApiKeyAdminService';
import { useToastStore } from '@/stores/toast';

import {
  ISelectOption,
  UiButton,
  UiCard,
  UiCopyButton,
  UiCopyValue,
  UiCopyValues,
  UiDiscIcon,
  UiForm,
  UiFormField,
  UiInput,
  UiModal,
  UiPageContainer,
  UiPageHeading,
  UiSelect,
} from '@/components/ui';

import { useGoBack } from '@/composables/useGoBack';
import { usePage } from '@/composables/usePage';

usePage({
  title: 'New API key',
  subtitle: 'The key is shown only once, after creation.',
  back: '/api-keys',
  transient: true,
});

const FORM_NAME = 'create-api-key';

const TYPE_DESCRIPTIONS: Record<ApiKeyType, string> = {
  [ApiKeyType.INFERENCE]: 'Call deployments with any OpenAI-compatible client.',
  [ApiKeyType.FLEET_READ]: 'Read the fleet over MCP.',
  [ApiKeyType.FLEET_WRITE]: 'Read the fleet, and change deployments and presets, over MCP.',
};

const AGENT_TYPES: ReadonlySet<ApiKeyType> = new Set([ApiKeyType.FLEET_READ, ApiKeyType.FLEET_WRITE]);

const TYPE_OPTIONS: ISelectOption<ApiKeyType>[] = Object.values(ApiKeyType).map(value => ({
  value,
  label: formatApiKeyType(value),
  description: TYPE_DESCRIPTIONS[value],
}));

const logService = useLogService();
const logger = logService.createLogger('pages/loggedin/api-keys/Create');

const router = useRouter();
const { goBack } = useGoBack();

const apiKeyAdminService = useApiKeyAdminService();
const toastStore = useToastStore();

const name = ref('');
const keyType = ref<ApiKeyType>(ApiKeyType.INFERENCE);
const loading = ref(false);

const created = ref<CreateApiKeyResponseDto | null>(null);
const showToken = ref(false);

/** Names no particular agent, so it reads the same pasted into any agent or MCP client. */
const setupPrompt = computed(() => {
  if (created.value === null || !AGENT_TYPES.has(created.value.apiKey.type)) {
    return null;
  }

  return [
    "Add Modelfleet's MCP server to your client config:",
    '',
    `- URL: ${window.location.origin}/mcp`,
    '- Transport: Streamable HTTP',
    `- Header: Authorization: Bearer ${created.value.token}`,
  ].join('\n');
});

const doCreateApiKey = () => {
  if (loading.value) {
    return;
  }

  loading.value = true;

  apiKeyAdminService
    .createApiKey({ name: name.value.trim(), type: keyType.value }, FORM_NAME)
    .then(response => {
      created.value = response;
      showToken.value = true;
    })
    .finally(() => {
      loading.value = false;
    })
    .catch((error: unknown) => {
      logger.error({ error }, 'doCreateApiKey(): Failed to create API key');
    });
};

/** Leaving discards the token, which nothing stores. */
watch(showToken, shown => {
  if (shown || created.value === null) {
    return;
  }

  toastStore.addToast('Key created');

  router.push('/api-keys').catch((error: unknown) => {
    logger.error({ error }, 'watch(showToken): Failed to return to the key list');
  });
});
</script>
