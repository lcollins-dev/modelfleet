import { flushPromises, mount, VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { BackendId } from '@libs/backends';
import type { DeploymentDto } from '@libs/dto';
import { ActivationPolicy } from '@libs/dto';

import { ValidationError } from '@/types/error';

import { useErrorStore } from '@/stores/error';
import { usePageStore } from '@/stores/page';
import { useToastStore } from '@/stores/toast';

import { MfConfigurationEditor, MfDeploymentIdentity } from '@/components/mf';
import { UiSpinner } from '@/components/ui';

import Create from './Create.vue';

const createDeployment = vi.fn();
const getDeployment = vi.fn();
const updateDeployment = vi.fn();

vi.mock('@/services/api/admin/DeploymentAdminService', () => ({
  useDeploymentAdminService: () => ({ createDeployment, getDeployment, updateDeployment }),
}));

vi.mock('@/services/api/admin/PresetAdminService', () => ({
  usePresetAdminService: () => ({
    getPresetList: vi.fn().mockResolvedValue({
      presetList: [
        { id: 4, name: 'vLLM BF16', backend: BackendId.VLLM, description: null, deployments: 0 },
        { id: 2, name: 'llama.cpp standard', backend: BackendId.LLAMA_CPP, description: null, deployments: 1 },
      ],
      pages: 1,
    }),
    getPreset: vi.fn().mockResolvedValue({ name: 'vLLM BF16', backend: BackendId.VLLM, configuration: {} }),
  }),
}));

vi.mock('@/services/api/admin/ModelAdminService', () => ({
  useModelAdminService: () => ({
    getModelList: vi.fn().mockResolvedValue({ modelList: [], pages: 1 }),
    getModel: vi.fn().mockReturnValue(new Promise(() => undefined)),
  }),
}));

vi.mock('@/services/api/admin/NodeAdminService', () => ({
  useNodeAdminService: () => ({ getNodeList: vi.fn().mockResolvedValue({ nodeList: [], pages: 1 }) }),
}));

vi.mock('@/services/api/admin/TelemetryAdminService', () => ({
  useTelemetryAdminService: () => ({ getNodeTelemetryStatus: vi.fn() }),
}));

vi.mock('@/services/api/admin/InstanceAdminService', () => ({
  useInstanceAdminService: () => ({ previewPlacement: vi.fn() }),
}));

const source = (extra: Partial<DeploymentDto> = {}): DeploymentDto => ({
  id: 5,
  name: 'llama-70b-chat',
  modelId: 9,
  modelName: 'Llama-3.1-70B',
  modelLicence: null,
  presetId: 2,
  presetName: 'llama.cpp standard',
  backend: BackendId.LLAMA_CPP,
  activationPolicy: ActivationPolicy.ON_DEMAND,
  enabled: false,
  placed: true,
  createdDate: new Date(),
  description: 'Large chat model for internal tools',
  schemaVersion: 1,
  document: '# Tuned for chat\nreplicas: 2\n',
  overrides: { replicas: 2 },
  updatedDate: new Date(),
  ...extra,
});

// Holds only settings vLLM accepts, since the server refuses the rest.
const VLLM_DOCUMENT = '# Keep\ngpuMemoryUtilization: 0.85 # leave room for the graphs\n';

const mountCreate = async (path = '/deployments/create') => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:path(.*)*', component: { template: '<div />' } }],
  });
  await router.push(path);

  const wrapper = mount(Create, { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();

  return { wrapper, router };
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();

  createDeployment.mockResolvedValue({ id: 7 });
  getDeployment.mockResolvedValue(source());
});

const create = async (wrapper: Awaited<ReturnType<typeof mountCreate>>['wrapper']) => {
  await wrapper
    .findAll('button')
    .find(button => button.text() === 'Create Deployment')
    ?.trigger('click');
  await flushPromises();
};

describe('New deployment page', () => {
  it('creates the deployment from the form and opens it', async () => {
    const { wrapper, router } = await mountCreate();

    await wrapper.get('input[placeholder="llama-70b-chat"]').setValue('chat');

    const create = wrapper.findAll('button').find(button => button.text() === 'Create Deployment');

    await create?.trigger('click');
    await flushPromises();

    expect(createDeployment).toHaveBeenCalledWith({
      name: 'chat',
      modelId: 0,
      presetId: undefined,
      backend: BackendId.LLAMA_CPP,
      activationPolicy: ActivationPolicy.ALWAYS,
      description: '',
      document: '',
    });
    expect(useToastStore().toasts.at(-1)?.title).toBe('Deployment created');
    expect(router.currentRoute.value.path).toBe('/deployments/7');

    wrapper.unmount();
  });

  it('creates on a preset alone, sending no backend of its own', async () => {
    const { wrapper } = await mountCreate();

    const presetSelect: VueWrapper | undefined = wrapper
      .findAllComponents({ name: 'Select' })
      .find(select => select.props('placeholder') === 'No preset');

    presetSelect?.vm.$emit('update:value', '4');
    await flushPromises();

    await wrapper
      .findAll('button')
      .find(button => button.text() === 'Create Deployment')
      ?.trigger('click');
    await flushPromises();

    expect(createDeployment).toHaveBeenCalledWith(expect.objectContaining({ presetId: 4, backend: undefined }));

    wrapper.unmount();
  });

  it('shows a refused serving name under its field', async () => {
    createDeployment.mockImplementation(() => {
      useErrorStore().setValidationError(
        new ValidationError(null, { name: { message: 'A deployment with this name already exists.' } })
      );

      return Promise.reject(new Error('refused'));
    });

    const { wrapper } = await mountCreate();

    await wrapper.get('input[placeholder="llama-70b-chat"]').setValue('chat');
    await create(wrapper);

    const servingName = wrapper
      .findAll('[data-testid="form-field"]')
      .find(field => field.text().includes('Serving name'));

    expect(servingName?.get('[data-testid="field-error"]').text()).toBe('A deployment with this name already exists.');
    expect(wrapper.get('input[placeholder="llama-70b-chat"]').attributes('aria-invalid')).toBe('true');

    wrapper.unmount();
  });

  it('cancels back to the list', async () => {
    const { wrapper, router } = await mountCreate();

    const cancel = wrapper.findAll('button').find(button => button.text() === 'Cancel');

    await cancel?.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/deployments');

    wrapper.unmount();
  });

  it('reads no deployment without a source to copy', async () => {
    const { wrapper } = await mountCreate();

    expect(getDeployment).not.toHaveBeenCalled();
    expect(usePageStore().pageAt('/deployments/create')?.title).toBe('New deployment');

    wrapper.unmount();
  });
});

describe('Duplicating a deployment', () => {
  it('fills the form from the deployment named in from, keeping its name', async () => {
    const { wrapper } = await mountCreate('/deployments/create?from=5');

    expect(getDeployment).toHaveBeenCalledWith(5);
    expect(wrapper.get<HTMLInputElement>('input[placeholder="llama-70b-chat"]').element.value).toBe('llama-70b-chat');
    expect(
      wrapper.get<HTMLTextAreaElement>('textarea[placeholder="Large chat model for internal tools"]').element.value
    ).toBe('Large chat model for internal tools');
    expect(wrapper.get<HTMLInputElement>('input[placeholder="Search the catalogue"]').element.value).toBe(
      'Llama-3.1-70B'
    );

    const page = usePageStore().pageAt('/deployments/create');

    expect(page?.title).toBe('Duplicate deployment');
    expect(page?.subtitle).toBe('Copied from llama-70b-chat. Give it its own serving name, then change what you need.');
    expect(page?.back).toBe('/deployments/5');

    wrapper.unmount();
  });

  it('judges the copy as a new deployment, not as its source', async () => {
    const { wrapper } = await mountCreate('/deployments/create?from=5');

    expect(wrapper.findComponent(MfConfigurationEditor).props('deploymentId')).toBeNull();

    wrapper.unmount();
  });

  it('saves the copy under its preset, sending no backend of its own', async () => {
    const { wrapper } = await mountCreate('/deployments/create?from=5');

    await create(wrapper);

    expect(createDeployment).toHaveBeenCalledWith({
      name: 'llama-70b-chat',
      modelId: 9,
      presetId: 2,
      backend: undefined,
      activationPolicy: ActivationPolicy.ON_DEMAND,
      description: 'Large chat model for internal tools',
      document: '# Tuned for chat\nreplicas: 2\n',
    });

    wrapper.unmount();
  });

  it('shows only the spinner while the deployment to copy is still being read', async () => {
    getDeployment.mockReturnValue(new Promise(() => undefined));

    const { wrapper } = await mountCreate('/deployments/create?from=5');

    expect(wrapper.findComponent(UiSpinner).exists()).toBe(true);
    expect(wrapper.findComponent(MfDeploymentIdentity).exists()).toBe(false);
    expect(wrapper.findComponent(MfConfigurationEditor).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Details');

    wrapper.unmount();
  });

  it('saves a copy without a preset with its backend and its document word for word', async () => {
    getDeployment.mockResolvedValue(
      source({ presetId: null, presetName: null, backend: BackendId.VLLM, document: VLLM_DOCUMENT, overrides: {} })
    );

    const { wrapper } = await mountCreate('/deployments/create?from=5');

    await create(wrapper);

    expect(createDeployment).toHaveBeenCalledWith(
      expect.objectContaining({ presetId: undefined, backend: BackendId.VLLM, document: VLLM_DOCUMENT })
    );

    wrapper.unmount();
  });

  it('creates the copy with the edits made before saving, leaving the source alone', async () => {
    const { wrapper } = await mountCreate('/deployments/create?from=5');

    await wrapper.get('input[placeholder="llama-70b-chat"]').setValue('llama-70b-chat-long');
    await wrapper.get('textarea[placeholder="Large chat model for internal tools"]').setValue('Long context');
    await create(wrapper);

    expect(createDeployment).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'llama-70b-chat-long', description: 'Long context' })
    );
    expect(updateDeployment).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('says so when the deployment to copy cannot be read', async () => {
    getDeployment.mockRejectedValue(new Error('gone'));

    const { wrapper } = await mountCreate('/deployments/create?from=5');

    expect(wrapper.text()).toContain('Could not load the deployment to duplicate.');
    expect(wrapper.findAll('button').some(button => button.text() === 'Create Deployment')).toBe(false);

    wrapper.unmount();
  });

  it('opens a blank form when from is not a deployment id', async () => {
    const { wrapper } = await mountCreate('/deployments/create?from=chat');

    expect(getDeployment).not.toHaveBeenCalled();
    expect(wrapper.get<HTMLInputElement>('input[placeholder="llama-70b-chat"]').element.value).toBe('');

    wrapper.unmount();
  });
});
