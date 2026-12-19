import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendId } from '@libs/backends';
import type { DeploymentConfigurationDto } from '@libs/dto';
import { ActivationPolicy, ConfigurationSource } from '@libs/dto';

import { readDocument } from '@/utils/yaml';

import Editor from './Editor.vue';

vi.mock('@/services/api/admin/NodeAdminService', () => ({
  useNodeAdminService: () => ({ getNodeList: vi.fn().mockResolvedValue({ nodeList: [], pages: 1 }) }),
}));

vi.mock('@/services/api/admin/TelemetryAdminService', () => ({
  useTelemetryAdminService: () => ({ getNodeTelemetryStatus: vi.fn() }),
}));

vi.mock('@/services/api/admin/InstanceAdminService', () => ({
  useInstanceAdminService: () => ({ previewPlacement: vi.fn() }),
}));

vi.mock('@/services/api/admin/ModelAdminService', () => ({
  useModelAdminService: () => ({ getModelList: vi.fn().mockResolvedValue({ modelList: [], pages: 1 }) }),
}));

const EFFECTIVE: DeploymentConfigurationDto = {
  backend: BackendId.LLAMA_CPP,
  entries: [{ key: 'replicas', value: 2, source: ConfigurationSource.DEPLOYMENT, modelled: true }],
  configuration: { replicas: 2 },
  presetId: null,
  presetName: null,
};

const render = (props: Record<string, unknown> = {}) =>
  mount(Editor, {
    props: {
      modelValue: 'replicas: 2\n',
      activationPolicy: ActivationPolicy.ALWAYS,
      backend: BackendId.LLAMA_CPP,
      hasPreset: false,
      modelId: null,
      presetId: null,
      ...props,
    },
    attachTo: document.body,
  });

type EditorWrapper = ReturnType<typeof render>;

const views = (wrapper: EditorWrapper) => wrapper.findAll('[role="radiogroup"]')[0].findAll('[role="radio"]');

const pickView = async (wrapper: EditorWrapper, label: string) => {
  await views(wrapper)
    .find(view => view.text() === label)
    ?.trigger('click');
};

// Each select scans the document on every window click, so attached editors left mounted slow each later test.
enableAutoUnmount(afterEach);

describe('MfConfigurationEditor', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('offers the applied view only once the deployment has an effective configuration', async () => {
    const wrapper = render();

    expect(views(wrapper).map(view => view.text())).toEqual(['Form', 'YAML']);

    await wrapper.setProps({ effective: EFFECTIVE });

    expect(views(wrapper).map(view => view.text())).toEqual(['Form', 'YAML', 'Applied']);
  });

  it('reads the replicas out of the document and writes an edit back into it', async () => {
    const wrapper = render();
    await flushPromises();

    const replicas = wrapper.get('input[role="spinbutton"]');

    expect(replicas.element).toHaveProperty('value', '2');

    await replicas.setValue('3');

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['replicas: 3\n']);
  });

  it('hides a shared setting the backend does not support', () => {
    const wrapper = render({ backend: BackendId.VLLM, modelValue: '' });

    expect(wrapper.text()).not.toContain('Replicas');
    expect(wrapper.text()).toContain('Declared VRAM (GiB)');
  });

  it('edits the document as deployment YAML', async () => {
    const wrapper = render();

    await pickView(wrapper, 'YAML');
    await wrapper.get('textarea[aria-label="Deployment YAML"]').setValue('replicas: 4\n');

    expect(wrapper.emitted('update:modelValue')).toEqual([['replicas: 4\n']]);
  });

  it('clears a shared setting when the backend changes to one that does not support it', async () => {
    const wrapper = render({ modelValue: 'replicas: 2\nidleTimeout: 30m\n' });

    await wrapper.setProps({ backend: BackendId.VLLM });

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['idleTimeout: 30m\n']);
  });

  it('leaves the backend to the details card', () => {
    const wrapper = render();

    const labels = wrapper.findAll('[data-testid="form-field"]').map(field => field.text());

    expect(labels.some(label => label.startsWith('Backend'))).toBe(false);
  });

  it('shows the idle timeout only for an on-demand deployment', async () => {
    const wrapper = render();

    expect(wrapper.text()).not.toContain('Idle timeout');

    await wrapper.setProps({ activationPolicy: ActivationPolicy.ON_DEMAND });

    expect(wrapper.text()).toContain('Idle timeout');
  });

  describe('under a preset', () => {
    const INHERITED = { image: 'engine:gpu', replicas: 2, idleTimeout: '45m', vramGib: 12 };

    const renderInherited = (modelValue = '') =>
      render({
        modelValue,
        hasPreset: true,
        presetId: 1,
        presetName: 'Fast',
        inherited: INHERITED,
        activationPolicy: ActivationPolicy.ON_DEMAND,
      });

    const fieldLabelled = (wrapper: EditorWrapper, label: string) =>
      wrapper
        .findAll('[data-testid="form-field"], [data-testid="configuration-field"]')
        .find(field => field.text().startsWith(label));

    it('tags every lead field the preset sets', () => {
      const wrapper = renderInherited();

      for (const label of ['Replicas', 'Idle timeout', 'Declared VRAM (GiB)', 'Container image']) {
        expect(fieldLabelled(wrapper, label)?.text()).toContain('From preset');
      }
    });

    it('drops the tag from a lead field the deployment sets', () => {
      const wrapper = renderInherited('replicas: 3\n');

      expect(fieldLabelled(wrapper, 'Replicas')?.text()).not.toContain('From preset');
      expect(fieldLabelled(wrapper, 'Declared VRAM (GiB)')?.text()).toContain('From preset');
    });

    it('counts the lead keys of both layers in the rail', () => {
      const wrapper = renderInherited('replicas: 3\nplacement:\n  nodes: []\n');

      const deployment = wrapper.get('nav').findAll('button')[0];

      expect(deployment.findAll('.rounded-full > span').map(count => count.text())).toEqual(['3', '2']);
    });

    it('omits inherited keys from the document it saves', async () => {
      const wrapper = renderInherited();
      await flushPromises();

      await wrapper.get('input[role="spinbutton"]').setValue('3');

      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['replicas: 3\n']);

      await wrapper.setProps({ modelValue: 'replicas: 3\n' });
      await wrapper.get('input[role="spinbutton"]').setValue('');

      expect(readDocument(wrapper.emitted<[string]>('update:modelValue')!.at(-1)![0])).toEqual({});
    });
  });

  it('leaves the lead fields untagged without a preset', () => {
    const wrapper = render();

    expect(wrapper.text()).not.toContain('From preset');
  });

  it('shows the applied configuration in its own view', async () => {
    const wrapper = render({ effective: EFFECTIVE });

    await pickView(wrapper, 'Applied');

    expect(wrapper.get('[data-testid="effective-entry"]').text()).toContain('Replicas');
  });

  it('closes the card with the footer it is given', () => {
    const wrapper = mount(Editor, {
      props: {
        modelValue: '',
        activationPolicy: ActivationPolicy.ALWAYS,
        backend: BackendId.LLAMA_CPP,
        hasPreset: false,
        modelId: null,
        presetId: null,
      },
      slots: { footer: '<button>Save Changes</button>' },
    });

    expect(wrapper.text()).toContain('Save Changes');
  });
});
