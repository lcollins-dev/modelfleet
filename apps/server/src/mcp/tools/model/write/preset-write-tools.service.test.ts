import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendId, ENVIRONMENT_FIELD } from '@libs/backends';
import { EventPartyType } from '@libs/dto';

import { Preset } from '@/core/preset/entities/preset.entity';

import { WriteThrottleService } from '../../../throttle/write-throttle.service';
import { ModelReadService } from '../model-read.service';
import { PresetWriteToolsService } from './preset-write-tools.service';
import { PresetWriteService } from './preset-write.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { ModelService } from '@/core/model/model.service';
import { NodeService } from '@/core/node/node.service';
import { PresetService } from '@/core/preset/preset.service';

import { McpFormat } from '../../../common/mcp-format';
import { ConfigurationRedactor, REDACTED } from '../../../redaction/configuration-redactor';
import { ModelUsageRegistry } from '@/core/model/model-usage.registry';
import { buildApiKey, TEST_API_KEY_ID } from '@/test/api-key.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { buildPreset, TEST_PRESET_ID } from '@/test/preset.factory';

const KEY_ACTOR = { actorType: EventPartyType.API_KEY, actorId: `${TEST_API_KEY_ID}` };
const STORED_SECRET = 'hf_stored_secret_value';
const IMPACT = {
  deployments: 3,
  affectedDeployments: 2,
  changedFields: [{ key: 'threads', inheritingDeployments: 2 }],
};

describe('PresetWriteToolsService', () => {
  let preset: Preset;
  let presetService: {
    findWithThrow: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let deploymentService: { countByPreset: ReturnType<typeof vi.fn>; findPresetImpact: ReturnType<typeof vi.fn> };
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    preset = buildPreset({
      document: `# Shared by the chat models\nthreads: 16\n${ENVIRONMENT_FIELD}:\n  HF_TOKEN: ${STORED_SECRET}\n`,
      configuration: { threads: 16, [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET } },
    });
    presetService = {
      findWithThrow: vi.fn(() => Promise.resolve(preset)),
      create: vi.fn(() => Promise.resolve(preset)),
      update: vi.fn().mockResolvedValue(undefined),
    };
    deploymentService = {
      countByPreset: vi.fn().mockResolvedValue(new Map([[TEST_PRESET_ID, 3]])),
      findPresetImpact: vi.fn().mockResolvedValue(IMPACT),
    };

    const format = new McpFormat();
    const modelReadService = new ModelReadService(
      format,
      new ConfigurationRedactor(format),
      {} as ModelService,
      {} as ModelUsageRegistry,
      presetService as unknown as PresetService,
      deploymentService as unknown as DeploymentService,
      {} as NodeService
    );
    const service = new PresetWriteToolsService(
      new PresetWriteService(
        modelReadService,
        presetService as unknown as PresetService,
        deploymentService as unknown as DeploymentService
      ),
      { count: vi.fn().mockResolvedValue(undefined) } as unknown as WriteThrottleService
    );

    mcp = await new McpTestClient().connectProviders([service], buildApiKey());
  });

  it('marks each tool as a change, destructive and idempotent as it is', async () => {
    const { tools } = await mcp.client.listTools();
    const hints = tools.map(tool => [tool.name, tool.annotations?.destructiveHint, tool.annotations?.idempotentHint]);

    expect(tools.every(tool => tool.annotations?.readOnlyHint === false)).toBe(true);
    expect(hints).toEqual([
      ['create_preset', false, false],
      ['update_preset', true, true],
    ]);
  });

  it('creates a preset from settings written as YAML, as the key, and answers it as get_preset does', async () => {
    const answer = await mcp.call('create_preset', {
      name: 'Single 4090',
      backend: BackendId.LLAMA_CPP,
      settings: { threads: 16 },
    });

    expect(presetService.create).toHaveBeenCalledWith(
      { name: 'Single 4090', backend: BackendId.LLAMA_CPP, description: '', document: 'threads: 16\n' },
      KEY_ACTOR
    );
    expect(answer.result).toMatchObject({ preset: { id: TEST_PRESET_ID, deployments: 3 } });
  });

  it('changes only what it is given, keeping comments and redacted secrets, and measures the impact before writing', async () => {
    const answer = await mcp.call('update_preset', {
      presetId: TEST_PRESET_ID,
      settings: { threads: 8, [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED } },
    });
    const document = `# Shared by the chat models\nthreads: 8\n${ENVIRONMENT_FIELD}:\n  HF_TOKEN: ${STORED_SECRET}\n`;

    expect(deploymentService.findPresetImpact).toHaveBeenCalledWith(TEST_PRESET_ID, document);
    expect(presetService.update).toHaveBeenCalledWith(
      TEST_PRESET_ID,
      { name: preset.name, description: '', document },
      KEY_ACTOR
    );
    expect(deploymentService.findPresetImpact.mock.invocationCallOrder[0]).toBeLessThan(
      presetService.update.mock.invocationCallOrder[0]
    );
    expect(answer.result).toMatchObject({ impact: { ...IMPACT, changedFieldsOmitted: 0 } });
  });

  it('keeps an update answer short however many settings it changes', async () => {
    deploymentService.findPresetImpact.mockResolvedValue({
      deployments: 3,
      affectedDeployments: 2,
      changedFields: Array.from({ length: 5_000 }, (_unused, index) => ({
        key: `k${index}${'x'.repeat(100)}`,
        inheritingDeployments: 2,
      })),
    });

    const answer = await mcp.call('update_preset', { presetId: TEST_PRESET_ID, name: 'Renamed' });

    expect(answer.result).toMatchObject({ impact: { changedFieldsOmitted: 4_950 } });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });

  it('never answers a stored secret', async () => {
    const answer = await mcp.call('update_preset', { presetId: TEST_PRESET_ID, name: 'Renamed' });

    expect(JSON.stringify(answer)).not.toContain(STORED_SECRET);
  });

  it("refuses a request field with the console's message, before writing", async () => {
    const answer = await mcp.call('update_preset', { presetId: TEST_PRESET_ID, name: '' });

    expect(answer.error).toContain('name: Enter between 1 and 128 characters.');
    expect(presetService.update).not.toHaveBeenCalled();
  });
});
