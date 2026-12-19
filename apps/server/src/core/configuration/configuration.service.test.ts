import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';

import { backendDefinitions, BackendId, CONFIGURATION_SCHEMA_VERSION } from '@libs/backends';

import { ConfigurationService } from '@/core/configuration/configuration.service';

import { FLEET_FIELDS } from '@/core/configuration/schema/fleet';
import { issuePathsFrom, issuesFrom } from '@/test/validation';

const BASE_DOCUMENT = `# The image every replica runs
image: ghcr.io/ggml-org/llama.cpp:server
contextSize: 8192
threads: 16
`;

describe('ConfigurationService', () => {
  let configurationService: ConfigurationService;

  const derive = (document: string) => configurationService.derive(document, BackendId.LLAMA_CPP);

  beforeEach(() => {
    configurationService = new ConfigurationService();
  });

  describe('derive', () => {
    it('keeps the document as authored and derives the structured form from it', () => {
      const stored = derive(BASE_DOCUMENT);

      expect(stored.document).toBe(BASE_DOCUMENT);
      expect(stored.configuration).toEqual({
        image: 'ghcr.io/ggml-org/llama.cpp:server',
        contextSize: 8192,
        threads: 16,
      });
    });

    it('stamps the schema version the document was written at', () => {
      expect(derive(BASE_DOCUMENT).schemaVersion).toBe(CONFIGURATION_SCHEMA_VERSION);
    });

    it('keeps a key the declaration does not model rather than dropping it', () => {
      const stored = derive(`image: llama:latest\nsomeFutureFlag: on\n`);

      expect(stored.configuration.someFutureFlag).toBe('on');
    });

    it('refuses an unmodelled key holding a value the column cannot store', () => {
      expect(() => derive(`image: llama:latest\nsomeFutureFlag: .nan\n`)).toThrow(BadRequestException);
      expect(() => derive(`image: llama:latest\nsomeFutureFlag: .inf\n`)).toThrow(BadRequestException);
      expect(() => derive(`image: llama:latest\nsomeFutureFlag: !!binary R0lGODlh\n`)).toThrow(BadRequestException);
    });

    it('reads an empty document as a configuration holding nothing', () => {
      expect(derive('').configuration).toEqual({});
    });

    it('refuses a document that is not valid YAML', () => {
      expect(() => derive('image: [unclosed\n')).toThrow(BadRequestException);
    });

    it('refuses a document that is not a mapping', () => {
      expect(() => derive('- image\n')).toThrow('Settings must be key-value pairs');
    });

    it('refuses a value of the wrong type for a declared field', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\ncontextSize: plenty\n`))).resolves.toEqual([
        'contextSize',
      ]);
    });

    it('refuses a value outside a declared bound', async () => {
      const issues = await issuesFrom(() => derive(`image: llama:latest\nthreads: 0\n`));

      expect(issues.map(issue => issue.path)).toEqual(['threads']);
      expect(issues[0]).toEqual({ path: 'threads', name: 'Threads', message: 'Must be at least 1.' });
    });

    it('refuses a choice the declaration does not list', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nsplitMode: sideways\n`))).resolves.toEqual([
        'splitMode',
      ]);
    });

    it('names every offending key in one refusal, so the form can mark them all', async () => {
      const properties = await issuePathsFrom(() => derive(`image: llama:latest\nthreads: 0\ncontextSize: plenty\n`));

      expect(properties).toEqual(expect.arrayContaining(['threads', 'contextSize']));
    });

    it('refuses an environment variable the definition sets, naming it under the environment field', async () => {
      const issues = await issuesFrom(() =>
        configurationService.derive('environment:\n  HF_TOKEN: secret\n  HF_HUB_OFFLINE: "0"\n', BackendId.VLLM)
      );

      expect(issues.map(({ path, message }) => ({ path, message }))).toEqual([
        { path: 'environment.HF_HUB_OFFLINE', message: 'HF_HUB_OFFLINE is reserved by Modelfleet for this backend.' },
      ]);
    });

    it('takes null as a real value for a field the backend leaves unset', () => {
      expect(derive(`image: llama:latest\nthreads: null\n`).configuration.threads).toBeNull();
    });
  });

  describe('fleet keys', () => {
    it("leaves the image out, so the backend's tested one stands", () => {
      expect(derive('contextSize: 4096\n').configuration).toEqual({ contextSize: 4096 });
    });

    it('refuses an image that names nothing', async () => {
      await expect(issuePathsFrom(() => derive("image: ''\n"))).resolves.toEqual(['image']);
    });

    it('reads replicas as a fleet-wide total', () => {
      expect(derive(`image: llama:latest\nreplicas: 3\n`).configuration.replicas).toBe(3);
    });

    it('refuses fewer than one replica', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nreplicas: 0\n`))).resolves.toEqual(['replicas']);
    });

    it('reads a declared VRAM figure as GiB, and refuses one of nothing', async () => {
      expect(derive(`image: llama:latest\nvramGib: 7.5\n`).configuration.vramGib).toBe(7.5);
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nvramGib: 0\n`))).resolves.toEqual(['vramGib']);
    });

    it('reads an idle timeout as the duration it was written as', () => {
      expect(derive(`image: llama:latest\nidleTimeout: 30m\n`).configuration.idleTimeout).toBe('30m');
    });

    it('refuses an idle timeout shorter than the last-used stamp, which would read a busy deployment as idle', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nidleTimeout: 30s\n`))).resolves.toEqual([
        'idleTimeout',
      ]);
    });

    it('refuses an idle timeout of zero rather than reading it as never', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nidleTimeout: 0s\n`))).resolves.toEqual([
        'idleTimeout',
      ]);
    });

    it('refuses an idle timeout that is not a duration', async () => {
      await expect(issuePathsFrom(() => derive(`image: llama:latest\nidleTimeout: soon\n`))).resolves.toEqual([
        'idleTimeout',
      ]);
    });

    it('reads placement constraints, pinning a GPU by node and device key', () => {
      const stored = derive(`
image: llama:latest
placement:
  nodeIds: [1, 2]
  gpus:
    - nodeId: 1
      deviceKey: GPU-2f4c9a
`);

      expect(stored.configuration.placement).toEqual({
        nodeIds: [1, 2],
        gpus: [{ nodeId: 1, deviceKey: 'GPU-2f4c9a' }],
      });
    });

    it('refuses a placement key it does not model, such as the retired spreadAcrossNodes', async () => {
      await expect(
        issuePathsFrom(() => derive('placement:\n  nodeIds: [1]\n  spreadAcrossNodes: true\n'))
      ).resolves.toEqual(['placement']);
    });

    it('names a nested placement issue by its dotted path, worded for the placement field', async () => {
      const issues = await issuesFrom(() =>
        derive(`
image: llama:latest
placement:
  gpus:
    - nodeId: 1
      deviceOrdinal: 0
`)
      );

      expect(issues.map(issue => issue.path)).toEqual(['placement.gpus.deviceKey', 'placement.gpus']);
      expect(issues.map(issue => issue.message)).toEqual([
        expect.stringMatching(/^gpus\[0\]\.deviceKey /),
        expect.stringMatching(/^gpus\[0\] /),
      ]);
    });
  });

  describe('pins a backend cannot run on', () => {
    const deriveFor = (backend: BackendId, placement: string) =>
      configurationService.derive(`placement:\n${placement}`, backend);

    it('refuses several GPUs on one node for a backend that runs on one', async () => {
      const issues = await issuesFrom(() =>
        deriveFor(
          BackendId.WHISPER_CPP,
          '  gpus:\n    - { nodeId: 1, deviceKey: GPU-a }\n    - { nodeId: 1, deviceKey: GPU-b }\n'
        )
      );

      expect(issues).toEqual([
        expect.objectContaining({
          path: 'placement',
          message: 'This backend supports only one GPU per node. Select a single GPU on each node.',
        }),
      ]);
    });

    it("refuses a node's CPU beside its GPU for a backend that cannot offload", async () => {
      const issues = await issuesFrom(() =>
        deriveFor(BackendId.KOKORO, '  nodeIds: [1]\n  gpus:\n    - { nodeId: 1, deviceKey: GPU-a }\n')
      );

      expect(issues.map(issue => issue.message)).toEqual([
        'This backend cannot offload to RAM. Select either the CPU or the GPUs on each node.',
      ]);
    });

    it('takes one GPU per node, or a CPU on its own, across several nodes', () => {
      expect(() =>
        deriveFor(
          BackendId.KOKORO,
          '  nodeIds: [2]\n  gpus:\n    - { nodeId: 1, deviceKey: GPU-a }\n    - { nodeId: 3, deviceKey: GPU-a }\n'
        )
      ).not.toThrow();
    });

    it('takes any pins for a backend that offloads across several cards', () => {
      expect(() =>
        deriveFor(
          BackendId.LLAMA_CPP,
          '  nodeIds: [1]\n  gpus:\n    - { nodeId: 1, deviceKey: GPU-a }\n    - { nodeId: 1, deviceKey: GPU-b }\n'
        )
      ).not.toThrow();
    });
  });

  describe('GPUs a launch divides between stages', () => {
    const gpus = (count: number) =>
      ['GPU-a', 'GPU-b', 'GPU-c', 'GPU-d'].slice(0, count).map(deviceKey => ({ nodeId: 1, deviceKey }));

    it('refuses pipeline stages that do not divide the GPUs selected on a node, under the stages field', async () => {
      const issues = await issuesFrom(() =>
        configurationService.checkPlacementRuns(
          { pipelineParallelSize: 3, placement: { gpus: gpus(4) } },
          BackendId.VLLM
        )
      );

      expect(issues).toEqual([
        expect.objectContaining({
          path: 'pipelineParallelSize',
          message: 'Pipeline stages must divide the number of GPUs selected on each node.',
        }),
      ]);
    });

    it('refuses pins the backend cannot run on under the placement, on the effective configuration too', async () => {
      const issues = await issuesFrom(() =>
        configurationService.checkPlacementRuns({ placement: { gpus: gpus(2) } }, BackendId.KOKORO)
      );

      expect(issues).toEqual([
        expect.objectContaining({
          path: 'placement',
          message: 'This backend supports only one GPU per node. Select a single GPU on each node.',
        }),
      ]);
    });

    it('refuses a device field naming a GPU past those selected, or set on the CPU alone, under the field', async () => {
      const unpinned = await issuesFrom(() =>
        configurationService.checkPlacementRuns({ mmprojDevice: 2, placement: { gpus: gpus(2) } }, BackendId.LLAMA_CPP)
      );
      const cpuOnly = await issuesFrom(() =>
        configurationService.checkPlacementRuns({ draftDevice: 0, placement: { nodeIds: [1] } }, BackendId.LLAMA_CPP)
      );

      expect(unpinned).toEqual([
        expect.objectContaining({
          path: 'mmprojDevice',
          message: 'Projector GPU must name one of the GPUs selected on each node.',
        }),
      ]);
      expect(cpuOnly).toEqual([
        expect.objectContaining({
          path: 'draftDevice',
          message: 'Draft model GPU needs GPUs selected on each node. Clear it to run on the CPU alone.',
        }),
      ]);
    });
  });

  describe('whether a configuration is placed', () => {
    const NO_PLACEMENT = "Choose a node's CPU or one or more of its GPUs.";

    it("reads a configuration as placed where it names a node's CPU or a GPU", () => {
      expect(configurationService.isPlaced({ placement: { nodeIds: [1] } })).toBe(true);
      expect(configurationService.isPlaced({ placement: { gpus: [{ nodeId: 1, deviceKey: 'GPU-a' }] } })).toBe(true);
    });

    it('reads a configuration as unplaced where it names neither, or holds a placement it cannot read', () => {
      expect(configurationService.isPlaced({})).toBe(false);
      expect(configurationService.isPlaced({ placement: null })).toBe(false);
      expect(configurationService.isPlaced({ placement: {} })).toBe(false);
      expect(configurationService.isPlaced({ placement: { nodeIds: [], gpus: [] } })).toBe(false);
      expect(configurationService.isPlaced({ placement: 'node-1' })).toBe(false);
    });

    it('refuses a configuration naming no placement under the placement field', async () => {
      const issues = await issuesFrom(() => configurationService.checkPlaced({ placement: {} }));

      expect(issues).toEqual([expect.objectContaining({ path: 'placement', message: NO_PLACEMENT })]);
      expect(() => configurationService.checkPlaced({ placement: { nodeIds: [1] } })).not.toThrow();
    });

    it('refuses a placement where one may not be set, even one naming nothing, under the placement field', async () => {
      const issues = await issuesFrom(() => configurationService.checkUnplaced({ placement: null }));

      expect(issues).toEqual([
        expect.objectContaining({
          path: 'placement',
          message: 'Presets cannot include placement. Choose devices for each deployment.',
        }),
      ]);
      expect(() => configurationService.checkUnplaced({ threads: 8 })).not.toThrow();
    });
  });

  describe('shared settings a backend does not support', () => {
    it('refuses one under its own key', async () => {
      const issues = await issuesFrom(() => configurationService.derive('replicas: 2\n', BackendId.VLLM));

      expect(issues).toEqual([
        expect.objectContaining({
          path: 'replicas',
          message: 'This backend does not support this setting. Remove it.',
        }),
      ]);
    });

    it('refuses it once, whatever its value', async () => {
      const issues = await issuesFrom(() => configurationService.derive('replicas: 0\n', BackendId.VLLM));

      expect(issues.map(issue => issue.message)).toEqual(['This backend does not support this setting. Remove it.']);
    });

    it.each([BackendId.LLAMA_CPP, BackendId.VLLM_OMNI])('takes the same setting for %s, which supports it', backend => {
      expect(() => configurationService.derive('replicas: 3\n', backend)).not.toThrow();
    });
  });

  describe('reserved keys', () => {
    it('leaves every fleet key free of a backend field of the same name', () => {
      for (const { declaration } of Object.values(backendDefinitions)) {
        const clashing = declaration.fields.filter(field => FLEET_FIELDS.includes(field.name));

        expect(clashing).toEqual([]);
      }
    });
  });
});
