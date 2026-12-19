import { describe, expect, it } from 'vitest';

import { buildDeclaration } from '../../test/declaration.factory';
import { BackendDeclaration, FleetKey, backendField, supportsFleetKey } from './declaration';

describe('backendField', () => {
  it('finds a field by its document key', () => {
    expect(backendField(buildDeclaration(), 'contextSize')?.label).toBe('Context size');
  });

  it('finds nothing for a key the declaration does not model', () => {
    expect(backendField(buildDeclaration(), 'draftModel')).toBeUndefined();
  });
});

describe('supportsFleetKey', () => {
  it('supports every shared key a declaration does not decline', () => {
    expect(supportsFleetKey(buildDeclaration(), FleetKey.REPLICAS)).toBe(true);
  });

  it('declines a shared key the declaration lists as unsupported', () => {
    const declaration = buildDeclaration({ unsupportedFleetKeys: [FleetKey.REPLICAS] });

    expect(supportsFleetKey(declaration, FleetKey.REPLICAS)).toBe(false);
    expect(supportsFleetKey(declaration, FleetKey.IDLE_TIMEOUT)).toBe(true);
  });
});

describe('BackendDeclaration', () => {
  it('lets a declaration decline every shared key but placement', () => {
    const declining = (key: string): boolean =>
      BackendDeclaration.safeParse({ ...buildDeclaration(), unsupportedFleetKeys: [key] }).success;

    expect(declining(FleetKey.REPLICAS)).toBe(true);
    expect(declining(FleetKey.IDLE_TIMEOUT)).toBe(true);
    expect(declining(FleetKey.DECLARED_VRAM)).toBe(true);
    expect(declining(FleetKey.PLACEMENT)).toBe(false);
  });
});
