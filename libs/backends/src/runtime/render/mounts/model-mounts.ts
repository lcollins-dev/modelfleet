import { BackendDefinition } from '../../../definition';
import { CompanionPaths } from '../command/arguments';
import { IContainerMount, IHostCompanion, IHostWeights, IShardSet } from '../specification';

const SHARD_SUFFIX = '.gguf';

const SHARD_NUMBER_DIGITS = 5;

const SEPARATOR = '/';

const TRAILING_SEPARATORS = /\/+$/;

/** Every model file is mounted read-only under the definition's model mount. */
export class ModelMounts {
  constructor(
    private readonly definition: BackendDefinition,
    private readonly weights: IHostWeights,
    private readonly companions: readonly IHostCompanion[]
  ) {}

  /** The first shard where the weights are a split set. */
  modelPath(): string {
    return this.join(this.containerName());
  }

  companionPaths(): CompanionPaths {
    return new Map(this.companions.map(companion => [companion.field, this.companionPath(companion)]));
  }

  mounts(): IContainerMount[] {
    const set = this.weights.set;
    const rest =
      set === undefined ? [] : set.rest.map((hostPath, position) => this.shardMount(set, hostPath, position));

    return [
      this.mount(this.weights.hostPath, this.modelPath()),
      ...rest,
      ...this.companions.map(companion => this.mount(companion.hostPath, this.companionPath(companion))),
    ];
  }

  private containerName(): string {
    const set = this.weights.set;

    if (set !== undefined) {
      return this.shardName(set, 1);
    }

    return this.definition.weightsName ?? this.basename(this.weights.hostPath);
  }

  private shardMount(set: IShardSet, hostPath: string, position: number): IContainerMount {
    return this.mount(hostPath, this.join(this.shardName(set, position + 2)));
  }

  /**
   * llama.cpp opens shards 2 to N by names it derives from the first shard's, in lower case whatever case the files
   * were scanned in and wherever their links resolve.
   */
  private shardName(set: IShardSet, index: number): string {
    return `${set.base}-${this.pad(index)}-of-${this.pad(set.rest.length + 1)}${SHARD_SUFFIX}`;
  }

  /** A directory per field, so a companion sharing the weights' basename still lands somewhere of its own. */
  private companionPath(companion: IHostCompanion): string {
    return this.join(companion.field, this.basename(companion.hostPath));
  }

  private mount(hostPath: string, containerPath: string): IContainerMount {
    return { hostPath, containerPath, readOnly: true };
  }

  private pad(value: number): string {
    return String(value).padStart(SHARD_NUMBER_DIGITS, '0');
  }

  /** Paths inside the container are POSIX whatever the agent's own platform, so this takes no `node:path`. */
  private join(...names: string[]): string {
    return [this.definition.modelMount.replace(TRAILING_SEPARATORS, ''), ...names].join(SEPARATOR);
  }

  private basename(path: string): string {
    return path.replace(TRAILING_SEPARATORS, '').split(SEPARATOR).at(-1) ?? path;
  }
}
