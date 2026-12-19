import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendField, BackendFieldType, ModelType } from '@libs/backends';

import { ConfigurationFormValue } from '@/utils/configuration/controls';
import { readFieldValues, writeFieldValues } from '@/utils/configuration/fields';

import { UiInput, UiNumberInput } from '@/components/ui';

import Field from './Field.vue';
import ModelReference from './ModelReference.vue';

vi.mock('@/services/api/admin/ModelAdminService', () => ({
  useModelAdminService: () => ({ getModelList: vi.fn().mockResolvedValue({ modelList: [], pages: 1 }) }),
}));

const FINGERPRINT = 'a'.repeat(64);

const field = (overrides: Partial<BackendField>): BackendField =>
  ({
    name: 'mmproj',
    label: 'Projector',
    description: 'The projector this model reads images with.',
    group: 'multimodal',
    type: BackendFieldType.MODEL_REFERENCE,
    modelType: ModelType.PROJECTOR,
    ...overrides,
  }) as BackendField;

const render = (given: BackendField, modelValue: string | number | boolean | null = null) =>
  mount(Field, {
    props: { field: given, modelValue },
  });

describe('MfConfigurationField', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('renders a model reference as the catalogue picker, not a text box', () => {
    const wrapper = render(field({}), FINGERPRINT);

    expect(wrapper.findComponent(ModelReference).exists()).toBe(true);
    expect(wrapper.findComponent(UiInput).exists()).toBe(false);
  });

  it('hands the picker the type the field declares', () => {
    const wrapper = render(field({}));

    expect(wrapper.findComponent(ModelReference).props('modelType')).toBe(ModelType.PROJECTOR);
  });

  it('shows the default text it is given in place of the declared default', () => {
    const wrapper = mount(Field, {
      props: {
        field: field({ name: 'image', type: BackendFieldType.TEXT }),
        modelValue: null,
        defaultText: 'engine:cuda on NVIDIA GPUs, engine:cpu on CPU only',
      },
    });

    expect(wrapper.findComponent(UiInput).props('placeholder')).toBe(
      'Default: engine:cuda on NVIDIA GPUs, engine:cpu on CPU only'
    );
  });

  it('leaves the other field types on the controls they already used', () => {
    const text = render(field({ name: 'chatTemplate', type: BackendFieldType.TEXT }));
    const integer = render(field({ name: 'threads', type: BackendFieldType.INTEGER }));
    const choice = render(field({ name: 'splitMode', type: BackendFieldType.CHOICE, choices: ['none', 'layer'] }));

    expect(text.findComponent(ModelReference).exists()).toBe(false);
    expect(text.findComponent(UiInput).exists()).toBe(true);
    expect(integer.findComponent(UiNumberInput).exists()).toBe(true);
    expect(choice.findComponent({ name: 'Select' }).exists()).toBe(true);
  });

  describe('a value from the preset', () => {
    const contextSize = field({ name: 'contextSize', type: BackendFieldType.INTEGER });
    const flashAttention = field({ name: 'flashAttention', type: BackendFieldType.BOOLEAN });
    const splitMode = field({ name: 'splitMode', type: BackendFieldType.CHOICE, choices: ['none', 'layer'] });

    const renderInherited = (
      given: BackendField,
      inherited: string | number | boolean | null,
      modelValue: string | number | boolean | null = null
    ) => mount(Field, { props: { field: given, inherited, modelValue } });

    it('tags the field and keeps the inherited value as the placeholder', () => {
      const wrapper = renderInherited(contextSize, 8192);

      expect(wrapper.text()).toContain('From preset');
      expect(wrapper.findComponent(UiNumberInput).props('placeholder')).toBe('Inherited: 8192');
      expect(wrapper.findComponent(UiNumberInput).props('value')).toBeNull();
    });

    it('leaves a field no preset sets untagged', () => {
      const wrapper = render(contextSize);

      expect(wrapper.text()).not.toContain('From preset');
      expect(wrapper.text()).not.toContain('Overridden');
    });

    it('swaps the tag for Overridden once the deployment sets the field', () => {
      const wrapper = renderInherited(contextSize, 8192, 4096);

      expect(wrapper.text()).toContain('Overridden');
      expect(wrapper.text()).not.toContain('From preset');
    });

    it('writes nothing into the form on its own', () => {
      const wrapper = renderInherited(contextSize, 8192);

      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('tags a boolean and clears an override back to the preset', async () => {
      const wrapper = renderInherited(flashAttention, false, true);

      expect(wrapper.text()).toContain('Overridden');

      await wrapper.get('[aria-label="Clear"]').trigger('click');

      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([null]);

      await wrapper.setProps({ modelValue: null });

      expect(wrapper.text()).toContain('From preset');
      expect(writeFieldValues([flashAttention], { flashAttention: null })).toEqual({ flashAttention: undefined });
    });

    it('tags a select and clears an override back to the preset', async () => {
      const wrapper = renderInherited(splitMode, 'layer', 'none');

      await wrapper.get('[aria-label="Clear"]').trigger('click');

      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([null]);

      await wrapper.setProps({ modelValue: null });

      expect(wrapper.text()).toContain('From preset');
      expect(wrapper.text()).not.toContain('Overridden');
    });

    it("says a deployment's environment variables add to the preset's rather than replacing them", () => {
      const environment = field({ name: 'environment', type: BackendFieldType.ENVIRONMENT });
      const wrapper = renderInherited(environment, 'A=1', 'B=2');

      expect(wrapper.text()).toContain('Adds to preset values');
      expect(wrapper.text()).toContain('Use only preset values');
      expect(wrapper.text()).not.toContain('Use preset value');
    });

    it('names the preset value plainly for any other field', () => {
      const wrapper = renderInherited(contextSize, 8192, 4096);

      expect(wrapper.text()).toContain('Preset value');
      expect(wrapper.text()).toContain('Use preset value');
    });
  });

  it('renders an environment as a text box of NAME=value lines', () => {
    const wrapper = render(field({ name: 'environment', type: BackendFieldType.ENVIRONMENT }), 'HF_TOKEN=secret');

    expect(wrapper.find('textarea').element.value).toBe('HF_TOKEN=secret');
    expect(wrapper.find('textarea').attributes('placeholder')).toBe('One NAME=value per line');
  });

  describe('a list field', () => {
    const tensorSplit = field({ name: 'tensorSplit', type: BackendFieldType.NUMBER_LIST });
    const tensorOverrides = field({ name: 'tensorOverrides', type: BackendFieldType.TEXT_LIST });

    /** Hands the update back the way the editor does, through the document, so it returns parsed. */
    const typeInto = async (wrapper: ReturnType<typeof render>, given: BackendField, text: string) => {
      const before = wrapper.emitted('update:modelValue')?.length ?? 0;

      await wrapper.find(given.type === BackendFieldType.TEXT_LIST ? 'textarea' : 'input').setValue(text);

      const emitted = wrapper.emitted<[ConfigurationFormValue]>('update:modelValue') ?? [];

      if (emitted.length === before) {
        return;
      }

      const next = emitted[emitted.length - 1][0];
      const saved = writeFieldValues([given], { [given.name]: next })[given.name];
      const document = saved === undefined ? {} : { [given.name]: saved };

      await wrapper.setProps({ modelValue: readFieldValues([given], document)[given.name] });
    };

    const control = (wrapper: ReturnType<typeof render>, selector: string): HTMLInputElement =>
      wrapper.find(selector).element as HTMLInputElement;

    it('reads as typed at every keystroke, saving the parsed list', async () => {
      const wrapper = render(tensorSplit);
      const typed = '0.9, 1, 1, 1';

      for (let i = 1; i <= typed.length; i++) {
        await typeInto(wrapper, tensorSplit, typed.slice(0, i));

        expect(control(wrapper, 'input').value).toBe(typed.slice(0, i));
      }

      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['0.9, 1, 1, 1']);
    });

    it('keeps a new line typed into a text list', async () => {
      const wrapper = render(tensorOverrides);

      await typeInto(wrapper, tensorOverrides, 'token_embd.weight=CPU\n');

      expect(control(wrapper, 'textarea').value).toBe('token_embd.weight=CPU\n');
    });

    it('rewrites the text as the parsed list on blur', async () => {
      const wrapper = render(tensorSplit);

      await typeInto(wrapper, tensorSplit, '0.9,1 ,1,');
      await wrapper.find('input').trigger('blur');

      expect(control(wrapper, 'input').value).toBe('0.9, 1, 1');
      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['0.9, 1, 1']);
    });

    it('drops blank lines from a text list on blur', async () => {
      const wrapper = render(tensorOverrides);

      await typeInto(wrapper, tensorOverrides, '  token_embd.weight=CPU\n\n');
      await wrapper.find('textarea').trigger('blur');

      expect(control(wrapper, 'textarea').value).toBe('token_embd.weight=CPU');
    });

    it('refuses a character a number list cannot hold', async () => {
      const wrapper = render(tensorSplit, '0.9');

      await typeInto(wrapper, tensorSplit, '0.9, a');

      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(control(wrapper, 'input').value).toBe('0.9');
    });

    it('takes a negative entry', async () => {
      const wrapper = render(tensorSplit);

      await typeInto(wrapper, tensorSplit, '-1, 2');

      expect(control(wrapper, 'input').value).toBe('-1, 2');
    });

    it('lets a non-number the YAML set be edited away, but not added to', async () => {
      const wrapper = render(tensorSplit, '0.5, auto');

      await typeInto(wrapper, tensorSplit, '0.5, autox');

      expect(control(wrapper, 'input').value).toBe('0.5, auto');

      await typeInto(wrapper, tensorSplit, '0.5, aut');

      expect(control(wrapper, 'input').value).toBe('0.5, aut');
    });

    it('keeps the typed text when the same list arrives from outside', async () => {
      const wrapper = render(tensorSplit);

      await typeInto(wrapper, tensorSplit, '1,');
      await wrapper.setProps({ modelValue: '1' });

      expect(control(wrapper, 'input').value).toBe('1,');
    });

    it('shows a value set from outside, such as a preset or a reset', async () => {
      const wrapper = render(tensorSplit);

      await typeInto(wrapper, tensorSplit, '1,');
      await wrapper.setProps({ modelValue: '0.5, 0.5' });

      expect(control(wrapper, 'input').value).toBe('0.5, 0.5');

      await wrapper.setProps({ modelValue: null });

      expect(control(wrapper, 'input').value).toBe('');
    });
  });
});
