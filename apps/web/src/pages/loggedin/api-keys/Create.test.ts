import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { ApiKeyType } from '@libs/dto';

import { useToastStore } from '@/stores/toast';

import Create from './Create.vue';

const createApiKey = vi.fn();

vi.mock('@/services/api/admin/ApiKeyAdminService', () => ({
  useApiKeyAdminService: () => ({ createApiKey }),
}));

const CREATED = {
  apiKey: {
    id: 3,
    keyId: '0123456789abcdef01234567',
    name: 'nightly-eval',
    type: ApiKeyType.INFERENCE,
    ownerId: 1,
    ownerName: 'Ada Whitfield',
    lastUsedDate: null,
    revokedDate: null,
    createdDate: new Date(),
  },
  token: 'mfk_0123456789abcdef01234567_s3cret',
};

const mountCreate = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:path(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/api-keys/create');

  const wrapper = mount(Create, { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();

  return { wrapper, router };
};

const create = async (wrapper: Awaited<ReturnType<typeof mountCreate>>['wrapper']) => {
  await wrapper.get('input').setValue(' nightly-eval ');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};

const chooseType = async (wrapper: Awaited<ReturnType<typeof mountCreate>>['wrapper'], label: string) => {
  await wrapper.get('[data-testid="api-key-type"]').trigger('click');

  const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(candidate =>
    candidate.textContent.includes(label)
  );

  if (option === undefined) {
    throw new Error(`No option reads ${label}`);
  }

  option.click();
  await flushPromises();
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();

  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });

  createApiKey.mockResolvedValue(CREATED);
});

describe('New API key page', () => {
  it('creates the key under its form and shows the token once', async () => {
    const { wrapper } = await mountCreate();

    expect(wrapper.get('[data-testid="api-key-type"]').text()).toBe('Inference');
    expect(wrapper.text()).toContain('Choose deployment calls or fleet access over MCP.');

    await create(wrapper);

    expect(createApiKey).toHaveBeenCalledWith({ name: 'nightly-eval', type: ApiKeyType.INFERENCE }, 'create-api-key');

    const dialog = wrapper.get('dialog');

    expect(dialog.text()).toContain('Copy your key now');
    expect(dialog.text()).toContain('The key is shown only once.');
    expect(dialog.get('[data-testid="api-key-token"]').text()).toBe(CREATED.token);
    expect(dialog.find('[data-testid="api-key-setup-prompt"]').exists()).toBe(false);
    expect(dialog.text()).not.toContain('Never expires');

    wrapper.unmount();
  });

  it.each([
    [ApiKeyType.FLEET_READ, 'Agent read access', 'Read the fleet over MCP.'],
    [ApiKeyType.FLEET_WRITE, 'Agent write access', 'Read the fleet, and change deployments and presets, over MCP.'],
  ])(
    'creates a %s key and gives a prompt that connects any agent to the MCP server',
    async (type, label, description) => {
      createApiKey.mockResolvedValue({ ...CREATED, apiKey: { ...CREATED.apiKey, type } });

      const { wrapper } = await mountCreate();

      await chooseType(wrapper, label);

      expect(wrapper.get('[data-testid="api-key-type"]').text()).toBe(label);
      expect(wrapper.text()).not.toContain(description);

      await create(wrapper);

      expect(createApiKey).toHaveBeenCalledWith({ name: 'nightly-eval', type }, 'create-api-key');

      const dialog = wrapper.get('dialog');

      const prompt = dialog.get('[data-testid="api-key-setup-prompt"]').text();

      expect(dialog.get('[data-testid="api-key-token"]').text()).toBe(CREATED.token);
      expect(prompt).toContain(`- URL: ${window.location.origin}/mcp`);
      expect(prompt).toContain('- Transport: Streamable HTTP');
      expect(prompt).toContain(`- Header: Authorization: Bearer ${CREATED.token}`);
      expect(prompt).not.toContain('claude');
      expect(dialog.findAll('button').some(button => button.text() === 'Copy prompt')).toBe(true);
      expect(dialog.text()).not.toContain('Cannot send inference');

      wrapper.unmount();
    }
  );

  it('returns to the list with a toast once done', async () => {
    const { wrapper, router } = await mountCreate();

    await create(wrapper);

    const done = wrapper.findAll('button').find(button => button.text() === 'Done');

    await done?.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/api-keys');
    expect(useToastStore().toasts.at(-1)?.title).toBe('Key created');

    wrapper.unmount();
  });

  it('stays on the form when the key is refused', async () => {
    createApiKey.mockRejectedValue(new Error('Validation failed'));

    const { wrapper, router } = await mountCreate();

    await create(wrapper);

    expect(wrapper.get('dialog').attributes('open')).toBeUndefined();
    expect(router.currentRoute.value.path).toBe('/api-keys/create');

    wrapper.unmount();
  });
});
