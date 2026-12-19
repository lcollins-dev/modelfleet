import { Injectable } from '@nestjs/common';

/** What holds a model, phrased for the refusal that names it. */
export interface IModelUsage {
  kind: string;
  name: string;
}

export interface IModelUsageSource {
  findModelUsage(modelId: number): Promise<IModelUsage[]>;

  /** Called inside the write that changed the model's tasks, so anything derived from them catches up. */
  onModelTasksChanged?(modelId: number): Promise<void>;
}

/**
 * The using side of a model. Every domain that can hold one registers here, and deleting a model asks all of them
 * first.
 */
@Injectable()
export class ModelUsageRegistry {
  private readonly sources: IModelUsageSource[] = [];

  register(source: IModelUsageSource): void {
    this.sources.push(source);
  }

  async findUsage(modelId: number): Promise<IModelUsage[]> {
    const found = await Promise.all(this.sources.map(source => source.findModelUsage(modelId)));

    return found.flat();
  }

  async tasksChanged(modelId: number): Promise<void> {
    await Promise.all(this.sources.map(source => source.onModelTasksChanged?.(modelId) ?? Promise.resolve()));
  }
}
