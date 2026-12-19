import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { BackendId } from '@libs/backends';

import { useToastStore } from '@/stores/toast';

import Create from './Create.vue';

const createPreset = vi.fn();

vi.mock('@/services/api/admin/PresetAdminService', () => ({
  usePresetAdminService: () => ({ createPreset }),
}));

vi.mock('@/services/api/admin/ModelAdminService', () => ({
  useModelAdminService: () => ({ getModelList: vi.fn().mockResolvedValue({ modelList: [], pages: 1 }) }),
}));

const mountCreate = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:path(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/presets/create');

  const wrapper = mount(Create, { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();

  return { wrapper, router };
};

type CreateWrapper = Awaited<ReturnType<typeof mountCreate>>['wrapper'];

const clickButton = async (wrapper: CreateWrapper, label: string) => {
  await wrapper
    .findAll('button')
    .find(button => button.text() === label)
    ?.trigger('click');
  await flushPromises();
};

const typeYaml = async (wrapper: CreateWrapper, yaml: string) => {
  await clickButton(wrapper, 'YAML');
  await wrapper.get('textarea[aria-label="Preset YAML"]').setValue(yaml);
};

const chooseBackend = async (wrapper: CreateWrapper, backend: BackendId) => {
  const field = wrapper.findAll('[data-testid="form-field"]').find(candidate => candidate.text().startsWith('Backend'));

  await field?.get('[role="combobox"]').trigger('click');

  const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
    candidate => candidate.textContent.trim() === backend
  );

  if (option === undefined) {
    throw new Error(`No option reads ${backend}`);
  }

  option.click();
  await flushPromises();
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();

  createPreset.mockResolvedValue({ id: 4 });
});

describe('New preset page', () => {
  it('creates the preset from the form and opens it', async () => {
    const { wrapper, router } = await mountCreate();

    await wrapper.get('input[placeholder="vLLM BF16 throughput"]').setValue('standard');
    await wrapper.get('input[placeholder="Default: 1"]').setValue('2');
    await wrapper.get('input[placeholder="Default: 1"]').trigger('blur');

    await clickButton(wrapper, 'Create Preset');

    expect(createPreset).toHaveBeenCalledWith({
      name: 'standard',
      description: '',
      backend: BackendId.LLAMA_CPP,
      document: 'replicas: 2\n',
    });
    expect(useToastStore().toasts.at(-1)?.title).toBe('Preset created');
    expect(router.currentRoute.value.path).toBe('/presets/4');

    wrapper.unmount();
  });

  it('sends YAML typed in the YAML view as authored', async () => {
    const { wrapper } = await mountCreate();

    await wrapper.get('input[placeholder="vLLM BF16 throughput"]').setValue('standard');
    await typeYaml(wrapper, '# tuned for long prompts\ncontextSize: 32768\n');
    await clickButton(wrapper, 'Create Preset');

    expect(createPreset).toHaveBeenCalledWith(
      expect.objectContaining({ document: '# tuned for long prompts\ncontextSize: 32768\n' })
    );

    wrapper.unmount();
  });

  it("drops the old backend's own settings on a backend switch, keeping the ones both declare", async () => {
    const { wrapper } = await mountCreate();

    await typeYaml(wrapper, '# shared\nstartTimeoutSeconds: 600\ncontextSize: 32768\nreplicas: 2\ncustom: 1\n');
    await chooseBackend(wrapper, BackendId.VLLM);
    await clickButton(wrapper, 'Create Preset');

    expect(createPreset).toHaveBeenCalledWith(
      expect.objectContaining({ backend: BackendId.VLLM, document: '# shared\nstartTimeoutSeconds: 600\ncustom: 1\n' })
    );

    wrapper.unmount();
  });

  it('keeps YAML that is not a mapping through a backend switch', async () => {
    const { wrapper } = await mountCreate();

    await typeYaml(wrapper, '- not\n- a mapping\n');
    await chooseBackend(wrapper, BackendId.VLLM);

    expect(wrapper.get<HTMLTextAreaElement>('textarea[aria-label="Preset YAML"]').element.value).toBe(
      '- not\n- a mapping\n'
    );

    wrapper.unmount();
  });

  it('keeps YAML that does not parse through a backend switch', async () => {
    const { wrapper } = await mountCreate();

    await wrapper.get('input[placeholder="vLLM BF16 throughput"]').setValue('standard');
    await typeYaml(wrapper, 'contextSize: [\n');
    await chooseBackend(wrapper, BackendId.VLLM);
    await clickButton(wrapper, 'Create Preset');

    expect(createPreset).toHaveBeenCalledWith(
      expect.objectContaining({ backend: BackendId.VLLM, document: 'contextSize: [\n' })
    );

    wrapper.unmount();
  });

  it('offers the backend settings in a section rail, and cancels back to the list', async () => {
    const { wrapper, router } = await mountCreate();

    const settings = wrapper.get('[data-testid="preset-settings"]');

    expect(settings.get('nav[aria-label="Settings sections"]').text()).toContain('Backend');

    const cancel = wrapper.findAll('button').find(button => button.text() === 'Cancel');

    await cancel?.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/presets');

    wrapper.unmount();
  });
});
