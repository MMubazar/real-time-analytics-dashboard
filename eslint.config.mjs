import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Clean Architecture is only real if the dependency rule is enforced. These
 * `no-restricted-imports` blocks turn each layer boundary into a lint error, so
 * an inward-pointing violation fails CI instead of quietly rotting the design.
 *
 *   domain        <- imports nothing
 *   application   <- domain
 *   infrastructure<- domain, application
 *   presentation  <- domain, application
 */
const layerBoundaries = [
  {
    files: ['apps/api/src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/application/**', '**/infrastructure/**', '**/presentation/**'],
              message:
                'domain is the innermost layer and must not import from any outer layer.',
            },
            {
              group: ['mongoose', 'ioredis', 'express', 'socket.io', 'jsonwebtoken', 'bcryptjs'],
              message:
                'domain must stay free of frameworks and drivers. Depend on an interface instead.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/infrastructure/**', '**/presentation/**'],
              message:
                'application may only depend on domain. Define a port and let infrastructure implement it.',
            },
            {
              group: ['mongoose', 'ioredis', 'express', 'socket.io'],
              message:
                'application must not touch a driver directly. Use a port from application/ports.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/presentation/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/infrastructure/database/**', '**/infrastructure/cache/**'],
              message:
                'presentation must not reach into persistence. Call a use case instead.',
            },
          ],
        },
      ],
    },
  },
];

/**
 * Globals for plain JS/MJS files.
 *
 * `no-undef` is meaningful only in untyped files — typescript-eslint disables it for
 * `.ts`/`.tsx`, where the compiler already knows what exists. Declared inline rather
 * than pulling in the `globals` package for the handful of names actually used here.
 */
const scriptGlobals = {
  console: 'readonly',
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  URL: 'readonly',
  fetch: 'readonly',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      '**/*.d.ts',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: scriptGlobals,
    },
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Scripts and tests are allowed to be chatty and loose.
    files: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/tests/**/*.ts',
      '**/src/scripts/**/*.ts',
      '**/*.config.{ts,mts,mjs,js}',
    ],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  ...layerBoundaries,
);
