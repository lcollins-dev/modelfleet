import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IconInventory from '~icons/material-symbols/inventory-2-outline-rounded';

import { BackendFieldType, BackendDeclaration, BackendId, declarationFor } from '@libs/backends';

import Document from './Document.vue';
import { IConfigurationLead } from './Fields.vue';

vi.mock('@/services/api/admin/ModelAdminService', () => ({
  useModelAdminService: () => ({ getModelList: vi.fn().mockResolvedValue({ modelList: [], pages: 1 }) }),
}));

const DECLARATION = {
  schemaVersion: 1,
  formats: [],
  groups: [{ group: 'context', label: 'Context' }],
  fields: [
    {
      name: 'contextSize',
      label: 'Context size',
      description: 'Tokens per request.',
      group: 'context',
      type: BackendFieldType.INTEGER,
      min: 1,
    },
  ],
} as unknown as BackendDeclaration;

const LEAD: IConfigurationLead = { label: 'Backend', icon: IconInventory, keys: ['replicas'] };

const render = (props: Record<string, unknown> = {}, slots: Record<string, string> = {}) =>
  mount(Document, {
    props: {
      modelValue: '# tuned\nreplicas: 2\ncontextSize: 4096\n',
      declaration: DECLARATION,
      lead: LEAD,
      subtitle: 'Edit the settings.',
      yamlLabel: 'Settings YAML',
      yamlPlaceholder: '# Settings',
      ...props,
    },
    slots,
    attachTo: document.body,
  });

type DocumentWrapper = ReturnType<typeof render>;

const views = (wrapper: DocumentWrapper) => wrapper.findAll('[role="radiogroup"]')[0].findAll('[role="radio"]');

const pickView = async (wrapper: DocumentWrapper, label: string) => {
  await views(wrapper)
    .find(view => view.text() === label)
    ?.trigger('click');
};

enableAutoUnmount(afterEach);

describe('MfConfigurationDocument', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('offers the applied view only when asked to and given its content', async () => {
    const wrapper = render({}, { applied: '<div data-testid="applied">applied</div>' });

    expect(views(wrapper).map(view => view.text())).toEqual(['Form', 'YAML']);

    await wrapper.setProps({ applied: true });

    expect(views(wrapper).map(view => view.text())).toEqual(['Form', 'YAML', 'Applied']);

    await pickView(wrapper, 'Applied');

    expect(wrapper.find('[data-testid="applied"]').exists()).toBe(true);
    expect(wrapper.emitted('update:view')).toEqual([['applied']]);
  });

  it('leaves the applied view out without its content', () => {
    const wrapper = render({ applied: true });

    expect(views(wrapper).map(view => view.text())).toEqual(['Form', 'YAML']);
  });

  it('edits the document as YAML', async () => {
    const wrapper = render();

    await pickView(wrapper, 'YAML');

    expect(wrapper.get('textarea').attributes('aria-label')).toBe('Settings YAML');

    await wrapper.get('textarea').setValue('replicas: 4\n');

    expect(wrapper.emitted('update:modelValue')).toEqual([['replicas: 4\n']]);
  });

  it('stands the form aside for a document that is not a mapping', () => {
    const wrapper = render({ modelValue: '- not\n- a mapping\n' });

    expect(wrapper.text()).toContain('Invalid YAML');
    expect(wrapper.find('input[role="spinbutton"]').exists()).toBe(false);
  });

  it('rewrites a field edit into the document, keeping its comment and key order', async () => {
    const wrapper = render();

    const contextSize = wrapper
      .findAll('[data-testid="configuration-field"]')
      .find(field => field.text().startsWith('Context size'))
      ?.get('input');

    expect(contextSize?.element).toHaveProperty('value', '4096');

    await contextSize?.setValue('8192');
    await contextSize?.trigger('blur');

    expect(wrapper.emitted<[string]>('update:modelValue')?.at(-1)).toEqual([
      '# tuned\nreplicas: 2\ncontextSize: 8192\n',
    ]);
  });

  it('clears a shared setting when the backend changes to one that does not support it', async () => {
    const wrapper = render({
      declaration: declarationFor(BackendId.LLAMA_CPP),
      modelValue: 'replicas: 2\nidleTimeout: 30m\n',
    });

    await wrapper.setProps({ declaration: declarationFor(BackendId.VLLM) });

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['idleTimeout: 30m\n']);
  });

  it('shows the empty text in place of the form until a backend is chosen', () => {
    const wrapper = render({ declaration: null, emptyText: 'Choose a backend.' });

    expect(wrapper.text()).toContain('Choose a backend.');
    expect(wrapper.find('nav').exists()).toBe(false);
  });
});
