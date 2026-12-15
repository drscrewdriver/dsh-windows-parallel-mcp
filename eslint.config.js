// @ts-check
import eslint from '@eslint/js'
import globals from 'globals'

// Lint scope is the shipped JavaScript surface only: `scripts/` (repo tooling) and `src/lib/`.
// `test/` and `bench/` stay out on purpose — the PowerShell side of this repo has no ESLint
// parser, and its syntax/BOM/parse-call checks already live in `scripts/check-ps-*.mjs`.
export default [
  { ignores: ['node_modules/', 'lib/', 'dist/', 'coverage/', 'bdd/'] },
  eslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // Convention: a leading underscore marks a binding kept only to mirror a real signature.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // The probe tooling tears down sampler/worker/benchmark processes and ignores a kill on an
      // already-dead pid on purpose: the failure mode it must survive is "the child is gone", which
      // is exactly the case a rethrow would turn into a false red. Nothing else is allowed to be empty.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
]
