import { z } from 'zod';

import { BackendDeclaration } from '../declaration/declaration';
import { FIELD_KINDS } from '../field/kind';
import { DeclaredNames } from '../field/names';

/**
 * Builds the schema a document for this backend parses against. Keys the declaration does not model survive the
 * parse, and every field accepts `null`, which is how a document says the flag is not passed at all.
 */
export function configurationSchema(declaration: BackendDeclaration): z.ZodType {
  const names = new DeclaredNames(declaration);
  const shape = Object.fromEntries(
    declaration.fields.map(field => [field.name, FIELD_KINDS.of(field).schema(field, names).nullish()])
  );

  return z.looseObject(shape);
}
