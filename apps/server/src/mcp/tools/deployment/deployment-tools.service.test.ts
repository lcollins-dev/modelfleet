import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceState } from '@libs/agent-protocol';
import { BackendId, ENVIRONMENT_FIELD, EXTRA_FLAGS_FIELD } from '@libs/backends';
import { ConfigurationSource } from '@libs/dto';

import { Deployment } from '@/core/deployment/entities/deployment.entity';
import { Instance } from '@/core/instance/entities/instance.entity';

import { DeploymentReadService } from './deployment-read.service';
import { DeploymentToolsService } from './deployment-tools.service';
import { IEffectiveConfigurationEntry } from '@/core/configuration/effective-configuration.service';
import { DeploymentSupervisorService } from '@/core/supervisor/deployment-supervisor.service';

import { REDACTED } from '../../redaction/configuration-redactor';
import { buildApiKey } from '@/test/api-key.factory';
import { buildDeployment, TEST_DEPLOYMENT_ID } from '@/test/deployment.factory';
import { buildInstance } from '@/test/instance.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { buildNode } from '@/test/node.factory';

const SENTINEL = 'hf_sentinel_secret_value';
const LONG = 'x'.repeat(5_000);

describe('DeploymentToolsService', () => {
  let deployments: Deployment[];
  let instances: Instance[];
  let entries: IEffectiveConfigurationEntry[];
  let mocks: McpReadMocks;
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    deployments = [
      buildDeployment(),
      buildDeployment({ id: 4, name: 'idle-embedder' }),
      buildDeployment({ id: 5, name: 'off', enabled: false }),
      buildDeployment({ id: 6, name: 'crashing', launchFailures: 2 }),
    ];
    instances = [buildInstance({ instanceState: InstanceState.READY, deployment: deployments[0], node: buildNode() })];
    entries = [
      { key: 'threads', value: 8, source: ConfigurationSource.DEPLOYMENT, presetValue: 16, modelled: true },
      {
        key: ENVIRONMENT_FIELD,
        value: { HF_TOKEN: SENTINEL },
        source: ConfigurationSource.PRESET,
        modelled: true,
      },
      {
        key: EXTRA_FLAGS_FIELD,
        value: [`--api-key ${SENTINEL}`],
        source: ConfigurationSource.DEPLOYMENT,
        modelled: true,
      },
    ];

    mocks = new McpReadMocks();

    mocks.deploymentService.findAll.mockImplementation(() => Promise.resolve(deployments));
    mocks.deploymentService.findWithThrow.mockImplementation(() => Promise.resolve(deployments[0]));
    mocks.deploymentService.resolveConfiguration.mockImplementation(() => ({
      backend: BackendId.LLAMA_CPP,
      entries,
      configuration: {},
    }));
    mocks.instanceService.findAll.mockImplementation(() => Promise.resolve(instances));
    mocks.instanceService.findByDeploymentId.mockImplementation(() => Promise.resolve(instances));

    const moduleRef = await mocks.compile([
      DeploymentReadService,
      DeploymentToolsService,
      {
        provide: DeploymentSupervisorService,
        useValue: { factsFor: vi.fn().mockReturnValue({ enabled: true, givenUp: false, inFlight: 2 }) },
      },
    ]);

    mcp = await new McpTestClient().connectProviders([moduleRef.get(DeploymentToolsService)], buildApiKey());
  });

  it('says what state each deployment is in, from its instances and launch failures', async () => {
    const { result } = await mcp.call('list_deployments');

    expect(result).toMatchObject({
      total: 4,
      rows: [
        { name: 'llama-chat', state: 'running', instances: { ready: 1 } },
        { name: 'idle-embedder', state: 'stopped' },
        { name: 'off', state: 'disabled' },
        { name: 'crashing', state: 'failing' },
      ],
    });
  });

  it('filters by state before paging', async () => {
    const { result } = await mcp.call('list_deployments', { state: ['failing', 'disabled'], pageSize: 1, page: 2 });

    expect(result).toMatchObject({ page: 2, pages: 2, total: 2, rows: [{ name: 'crashing' }] });
  });

  it("narrows to a preset's deployments in the query", async () => {
    await mcp.call('list_deployments', { presetId: 7 });

    expect(mocks.deploymentService.findAll).toHaveBeenCalledWith({ search: undefined, presetId: 7 });
  });

  it('refuses a state it does not know, naming the choices', async () => {
    expect((await mcp.call('list_deployments', { state: ['broken'] })).error).toContain('running');
  });

  it('reads a deployment with its settings, never their secrets nor the authored document', async () => {
    const answer = await mcp.call('get_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(answer.result).toMatchObject({
      name: 'llama-chat',
      inFlight: 2,
      instanceList: [{ state: 'ready' }],
      configuration: {
        entries: [
          { key: 'threads', value: 8, presetValue: 16, source: 'deployment' },
          { key: ENVIRONMENT_FIELD, value: { HF_TOKEN: REDACTED } },
          { key: EXTRA_FLAGS_FIELD, value: [`--api-key ${REDACTED}`] },
        ],
      },
    });
    expect(JSON.stringify(answer.result)).not.toContain(SENTINEL);
    expect(JSON.stringify(answer.result)).not.toContain('threads: 8\n');
  });

  it('tells the agent what a withheld setting looks like', async () => {
    const { tools } = await mcp.client.listTools();

    expect(tools.find(tool => tool.name === 'get_deployment')?.description).toContain(
      `${REDACTED} means set but withheld.`
    );
  });

  it("scrubs the deployment's secrets from the last failure's output and each instance's message", async () => {
    deployments[0] = buildDeployment({ lastLaunchFailure: `error: bad key ${SENTINEL}`, launchFailures: 1 });
    instances = [buildInstance({ message: `HF_TOKEN=${SENTINEL}`, deployment: deployments[0], node: buildNode() })];

    const answer = await mcp.call('get_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(answer.result).toMatchObject({
      lastLaunchFailure: `error: bad key ${REDACTED}`,
      instanceList: [{ message: `HF_TOKEN=${REDACTED}` }],
    });
    expect(JSON.stringify(answer.result)).not.toContain(SENTINEL);
  });

  it('keeps the largest deployment within what an agent can read', async () => {
    deployments[0] = buildDeployment({ name: 'd'.repeat(128), description: LONG, lastLaunchFailure: LONG });
    instances = Array.from({ length: 100 }, (_unused, index) =>
      buildInstance({ instanceKey: `${index}`, message: LONG, deployment: deployments[0], node: buildNode() })
    );
    entries = Array.from({ length: 1_000 }, (_unused, index) => ({
      key: `unmodelled${index}`,
      value: Array(100).fill(LONG),
      presetValue: { nested: Array(100).fill(LONG) },
      source: ConfigurationSource.DEPLOYMENT,
      modelled: false,
    }));

    const answer = await mcp.call('get_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(answer).toMatchObject({ result: { instancesOmitted: 80 } });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });

  it('keeps a full page of deployments within what an agent can read', async () => {
    deployments = Array.from({ length: 200 }, (_unused, index) =>
      buildDeployment({ id: index + 1, name: 'd'.repeat(128), description: LONG })
    );

    const answer = await mcp.call('list_deployments', { pageSize: 50 });

    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });
});
