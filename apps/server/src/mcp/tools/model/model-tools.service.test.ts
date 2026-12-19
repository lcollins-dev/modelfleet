import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendId, ENVIRONMENT_FIELD } from '@libs/backends';
import { NodeState } from '@libs/dto';

import { Model } from '@/core/model/entities/model.entity';
import { Preset } from '@/core/preset/entities/preset.entity';

import { ModelReadService } from './model-read.service';
import { ModelToolsService } from './model-tools.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { ModelService } from '@/core/model/model.service';
import { NodeService } from '@/core/node/node.service';
import { PresetService } from '@/core/preset/preset.service';

import { McpFormat } from '../../common/mcp-format';
import { ConfigurationRedactor, REDACTED } from '../../redaction/configuration-redactor';
import { ModelUsageRegistry } from '@/core/model/model-usage.registry';
import { buildApiKey } from '@/test/api-key.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { buildAvailability, buildModel, TEST_MODEL_ID } from '@/test/model.factory';
import { buildNode, TEST_NODE_ID } from '@/test/node.factory';
import { buildPreset, TEST_PRESET_ID } from '@/test/preset.factory';

const SENTINEL = 'hf_sentinel_secret_value';
const LONG = 'x'.repeat(5_000);

describe('ModelToolsService', () => {
  let models: Model[];
  let presets: Preset[];
  let usage: { kind: string; name: string }[];
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    models = [buildModel({ availability: [buildAvailability({ node: buildNode() })] })];
    presets = [buildPreset({ configuration: { threads: 16, [ENVIRONMENT_FIELD]: { HF_TOKEN: SENTINEL } } })];
    usage = [{ kind: 'deployment', name: 'llama-chat' }];

    const service = new ModelToolsService(
      new ModelReadService(
        new McpFormat(),
        new ConfigurationRedactor(new McpFormat()),
        {
          findAndCount: vi.fn((_criteria, skip: number, take: number) =>
            Promise.resolve([models.slice(skip, skip + take), models.length])
          ),
          findWithThrow: vi.fn(() => Promise.resolve(models[0])),
        } as unknown as ModelService,
        { findUsage: vi.fn(() => Promise.resolve(usage)) } as unknown as ModelUsageRegistry,
        {
          findAndCount: vi.fn((_criteria, skip: number, take: number) =>
            Promise.resolve([presets.slice(skip, skip + take), presets.length])
          ),
          findWithThrow: vi.fn(() => Promise.resolve(presets[0])),
        } as unknown as PresetService,
        { countByPreset: vi.fn().mockResolvedValue(new Map([[TEST_PRESET_ID, 3]])) } as unknown as DeploymentService,
        { getState: vi.fn().mockReturnValue(NodeState.ONLINE) } as unknown as NodeService
      )
    );

    mcp = await new McpTestClient().connectProviders([service], buildApiKey());
  });

  it('pages the models, with how many nodes hold each', async () => {
    const { result } = await mcp.call('list_models');

    expect(result).toMatchObject({
      total: 1,
      rows: [{ id: TEST_MODEL_ID, name: 'Llama 3 8B', sizeGiB: 4.6, nodeCount: 1 }],
    });
  });

  it('reads a model with where it is held and what uses it', async () => {
    const { result } = await mcp.call('get_model', { modelId: TEST_MODEL_ID });

    expect(result).toMatchObject({
      availability: [{ nodeId: TEST_NODE_ID, nodeName: 'rig-01', nodeState: NodeState.ONLINE }],
      usedBy: [{ kind: 'deployment', name: 'llama-chat' }],
    });
  });

  it('pages the presets without their settings, and reads one with its secrets withheld', async () => {
    const list = await mcp.call('list_presets', { backend: [BackendId.LLAMA_CPP] });
    const preset = await mcp.call('get_preset', { presetId: TEST_PRESET_ID });

    expect(list.result).toMatchObject({ rows: [{ id: TEST_PRESET_ID, deployments: 3 }] });
    expect(JSON.stringify(list.result)).not.toContain('threads');
    expect(preset.result).toMatchObject({
      deployments: 3,
      configuration: {
        entries: [
          { key: 'threads', value: 16 },
          { key: ENVIRONMENT_FIELD, value: { HF_TOKEN: REDACTED } },
        ],
      },
    });
    expect(JSON.stringify(preset.result)).not.toContain(SENTINEL);
  });

  it('tells the agent what a withheld preset setting looks like', async () => {
    const { tools } = await mcp.client.listTools();

    expect(tools.find(tool => tool.name === 'get_preset')?.description).toContain(
      `${REDACTED} means set but withheld.`
    );
  });

  it('keeps the largest answers within what an agent can read', async () => {
    const availability = Array.from({ length: 500 }, (_unused, index) =>
      buildAvailability({ nodeId: index, path: LONG, node: buildNode({ name: 'n'.repeat(128) }) })
    );

    models = Array.from({ length: 100 }, (_unused, index) =>
      buildModel({ id: index + 1, name: 'm'.repeat(512), availability })
    );
    usage = Array.from({ length: 500 }, () => ({ kind: 'deployment', name: 'd'.repeat(128) }));
    presets = Array.from({ length: 100 }, (_unused, index) =>
      buildPreset({
        id: index + 1,
        name: 'p'.repeat(128),
        description: LONG,
        configuration: Object.fromEntries(Array.from({ length: 1_000 }, (_unused2, key) => [`key${key}`, LONG])),
      })
    );

    for (const [name, args] of [
      ['list_models', { pageSize: 50 }],
      ['get_model', { modelId: 1 }],
      ['list_presets', { pageSize: 50 }],
      ['get_preset', { presetId: 1 }],
    ] as const) {
      const answer = await mcp.call(name, args);

      expect(answer.error).toBeUndefined();
      expect(answer.length, name).toBeLessThan(ANSWER_MAX_LENGTH);
    }
  });
});
