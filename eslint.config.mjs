// Lint config. Run with: cd tests && npm run lint
import { createRequire } from 'node:module';

const require = createRequire(new URL('./tests/package.json', import.meta.url));
const js = require('@eslint/js');
const globals = require('globals');

const extension = {
  ...globals.browser,
  ...globals.webextensions,
  chrome: 'readonly',
  katex: 'readonly',
  Readability: 'readonly',
  isProbablyReaderable: 'readonly',
  NotoTr: 'readonly',
  NotoStore: 'readonly',
  NotoSpeech: 'readonly',
  NotoDocKey: 'readonly',
  pdfjsLib: 'readonly',
  pdfjsViewer: 'readonly'
};

export default [
  { ignores: ['vendor/**', 'tests/node_modules/**', 'tests/output/**', 'dist/**', 'store/**'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-useless-escape': 'off',
      'no-control-regex': 'off',
      'no-misleading-character-class': 'off',
      'no-irregular-whitespace': ['error', { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true }],
      'no-cond-assign': ['error', 'except-parens']
    }
  },
  { files: ['**/*.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: extension } },
  {
    // ES modules: the service worker, the shared lib and every extension page script.
    files: ['background.js', 'lib/!(i18n|trcore|dockey|store|speech).js', 'popup/*.js', 'popover/*.js', 'sidepanel/*.js', 'options/*.js', 'viewer/*.js', 'welcome/*.js', 'library/*.js'],
    languageOptions: { sourceType: 'module' }
  },
  {
    files: ['tests/**/*.mjs', 'eslint.config.mjs', 'scripts/**/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node, ...globals.browser, chrome: 'readonly' } }
  }
];
