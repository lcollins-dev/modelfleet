import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../../backends/llama-cpp/definition';
import { BackendDefinition } from '../../../definition';
import { IHostCompanion, IHostWeights } from '../specification';
import { ModelMounts } from './model-mounts';

const WEIGHTS: IHostWeights = { hostPath: '/srv/models/llama-3-8b/model.gguf' };

const DRAFT: IHostCompanion = { field: 'draftModel', hostPath: '/srv/models/llama-3-1b/model.gguf' };

const mountedOn = (modelMount: string): BackendDefinition => ({ ...llamaCppDefinition, modelMount });

describe('ModelMounts', () => {
  it('mounts the weights under their own name, and a companion in a folder named for its field', () => {
    const mounts = new ModelMounts(llamaCppDefinition, WEIGHTS, [DRAFT]);

    expect(mounts.modelPath()).toBe('/models/model.gguf');
    expect(mounts.companionPaths()).toEqual(new Map([['draftModel', '/models/draftModel/model.gguf']]));
    expect(mounts.mounts()).toEqual([
      { hostPath: WEIGHTS.hostPath, containerPath: '/models/model.gguf', readOnly: true },
      { hostPath: DRAFT.hostPath, containerPath: '/models/draftModel/model.gguf', readOnly: true },
    ]);
  });

  it('joins under a model mount written with a trailing slash, or the root, as a POSIX join would', () => {
    expect(new ModelMounts(mountedOn('/models/'), WEIGHTS, [DRAFT]).mounts().map(mount => mount.containerPath)).toEqual(
      ['/models/model.gguf', '/models/draftModel/model.gguf']
    );
    expect(new ModelMounts(mountedOn('/'), WEIGHTS, []).modelPath()).toBe('/model.gguf');
  });

  it('names a directory of weights by its last part, trailing slash or not', () => {
    expect(new ModelMounts(llamaCppDefinition, { hostPath: '/srv/models/qwen/' }, []).modelPath()).toBe('/models/qwen');
  });

  it("takes the definition's own name for the weights where it gives one", () => {
    const definition: BackendDefinition = { ...llamaCppDefinition, weightsName: 'v1_0' };

    expect(new ModelMounts(definition, { hostPath: '/srv/models/Kokoro-82M' }, []).modelPath()).toBe('/models/v1_0');
  });

  it('numbers a split set in lower case from its base as scanned, whatever its files are called on the host', () => {
    const weights: IHostWeights = {
      hostPath: '/srv/models/Qwen/Qwen-Q4_K_M-00001-OF-00003.GGUF',
      set: {
        base: 'Qwen-Q4_K_M',
        rest: ['/srv/models/blobs/sha256-2222', '/srv/models/Qwen/Qwen-Q4_K_M-00003-OF-00003.GGUF'],
      },
    };
    const mounts = new ModelMounts(llamaCppDefinition, weights, []);

    expect(mounts.modelPath()).toBe('/models/Qwen-Q4_K_M-00001-of-00003.gguf');
    expect(mounts.mounts()).toEqual([
      { hostPath: weights.hostPath, containerPath: '/models/Qwen-Q4_K_M-00001-of-00003.gguf', readOnly: true },
      {
        hostPath: '/srv/models/blobs/sha256-2222',
        containerPath: '/models/Qwen-Q4_K_M-00002-of-00003.gguf',
        readOnly: true,
      },
      {
        hostPath: '/srv/models/Qwen/Qwen-Q4_K_M-00003-OF-00003.GGUF',
        containerPath: '/models/Qwen-Q4_K_M-00003-of-00003.gguf',
        readOnly: true,
      },
    ]);
  });

  it('pads the numbering to five digits, as llama.cpp does', () => {
    const rest = Array.from({ length: 11 }, (_, position) => `/srv/models/qwen-${String(position + 2)}.gguf`);
    const mounts = new ModelMounts(
      llamaCppDefinition,
      { hostPath: '/srv/models/qwen-1.gguf', set: { base: 'qwen', rest } },
      []
    );

    expect(mounts.mounts()[10].containerPath).toBe('/models/qwen-00011-of-00012.gguf');
  });

  it('names a split set over the definition name, since llama.cpp derives the rest from it', () => {
    const definition: BackendDefinition = { ...llamaCppDefinition, weightsName: 'model' };
    const weights: IHostWeights = {
      hostPath: '/srv/models/a-00001-of-00002.gguf',
      set: { base: 'a', rest: ['/srv/models/a-00002-of-00002.gguf'] },
    };

    expect(new ModelMounts(definition, weights, []).modelPath()).toBe('/models/a-00001-of-00002.gguf');
  });
});
