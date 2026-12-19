import { defineConfig, globalIgnores } from 'eslint/config';

import rootEslintConfig, { namingConventionOptions } from '../../eslint.root.mjs';

const packagePatterns = [
  {
    group: ['@apps/*', '**/apps/**'],
    message:
      'A backend declaration is data the server and the browser both read, so it must depend on neither. A dependency here puts application code in the browser bundle.',
  },
  {
    group: ['@libs/agent-protocol', '**/libs/agent-protocol/**'],
    message:
      'The agent protocol takes the backend id from here, so an import back would make the two libraries a cycle. A declaration is neither a message nor an envelope.',
  },
  {
    group: ['@libs/dto', '**/libs/dto/**'],
    message:
      'The dto lib takes the backend id from here, so an import back would make the two libraries a cycle. A declaration is neither a request nor a response.',
  },
];

const browserSafePatterns = [
  {
    regex: '(^|/)(runtime|openai)(/|$)',
    message:
      'The root entry is what the browser bundles. The runtime and the OpenAI schemas are node-side, reached through their own entries, so an import here would pull them into the browser.',
  },
  {
    regex:
      '(^|/)(hooks|mapping|sizing|estimate|kv-layout|host-placement|projector-memory|settings|architecture|context-memory)$',
    message:
      "A backend's hooks and the code they call run under the runtime entry. A definition names a hook by key, so an import here would pull runtime code into the browser.",
  },
];

/** Each block replaces the rule wholesale, so each repeats the package patterns every file has. */
const restrictImports = (...patterns) => ({
  'no-restricted-imports': 'off',
  '@typescript-eslint/no-restricted-imports': ['error', { patterns: [...packagePatterns, ...patterns] }],
});

export default defineConfig([
  globalIgnores(['vitest.config.ts']),
  {
    extends: [rootEslintConfig],

    rules: {
      // A zod schema shares its inferred type's name, as libs/dto's do.
      '@typescript-eslint/naming-convention': [
        'error',
        ...namingConventionOptions,
        { selector: 'variable', modifiers: ['const'], format: ['camelCase', 'UPPER_CASE', 'PascalCase'] },
      ],
      ...restrictImports(),
    },
  },
  {
    files: [
      'src/*.ts',
      'src/configuration/**/*.ts',
      'src/definition/**/*.ts',
      'src/backends/*/definition.ts',
      'src/backends/*/declaration.ts',
      'src/backends/*/declaration/**/*.ts',
    ],
    ignores: ['**/*.test.ts'],

    rules: restrictImports(...browserSafePatterns),
  },
  {
    files: ['src/openai/**/*.ts', 'src/backends/**/mapping*.ts'],

    rules: {
      '@typescript-eslint/naming-convention': [
        'error',
        ...namingConventionOptions,

        { selector: 'variable', modifiers: ['const'], format: ['camelCase', 'UPPER_CASE', 'PascalCase'] },

        // The canonical schema carries OpenAI's own wire keys, which are snake_case.
        { selector: 'objectLiteralProperty', format: ['camelCase', 'snake_case'] },
      ],
    },
  },
]);
