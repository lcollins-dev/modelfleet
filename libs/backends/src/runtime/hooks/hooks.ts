import { VramSizingHook } from '../memory/sizing';
import { IOperationMappings, MappedOperation } from './mapping';

export enum HookKind {
  SIZING = 'sizing',
  MAPPING = 'mapping',
}

export interface ISizingHook {
  kind: HookKind.SIZING;
  size: VramSizingHook;
}

export type MappingHook<Operation extends MappedOperation = MappedOperation> = {
  [Key in Operation]: { kind: HookKind.MAPPING; operation: Key; mapping: IOperationMappings[Key] };
}[Operation];

export type BackendHook = ISizingHook | MappingHook;

export type HookRegistry = ReadonlyMap<string, BackendHook>;
