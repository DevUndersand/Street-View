import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * Street View lint config.
 *
 * The last block is a portability guardrail: domain / engine / AI / store / schema
 * code must never touch browser globals directly — only the web platform adapter
 * (src/platform/web) may. That keeps the app portable to a desktop shell (Electron
 * or Tauri) without rewriting game logic.
 */
export default tseslint.config(
  {
    ignores: [
      'dist',
      'coverage',
      'playwright-report',
      'test-results',
      'node_modules',
      'Data',
      'Saves',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: [
      'src/domain/**/*.ts',
      'src/engine/**/*.ts',
      'src/ai/**/*.ts',
      'src/store/**/*.ts',
      'src/schemas/**/*.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'window',
          message: 'Use PlatformAdapter instead of window outside src/platform/web.',
        },
        {
          name: 'document',
          message: 'Use PlatformAdapter instead of document outside src/platform/web.',
        },
        { name: 'localStorage', message: 'Use PlatformAdapter.prefs instead.' },
        { name: 'sessionStorage', message: 'Use PlatformAdapter.prefs instead.' },
        { name: 'indexedDB', message: 'Use PlatformAdapter.kv instead.' },
        { name: 'fetch', message: 'Use PlatformAdapter.http instead.' },
        { name: 'navigator', message: 'Use PlatformAdapter.env instead.' },
      ],
    },
  },
  {
    files: ['*.config.{js,ts}', 'e2e/**/*.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['src/test/**/*.ts', 'src/**/*.test.{ts,tsx}'],
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
  },
);
