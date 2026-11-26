// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores([
    '**/dist/**',
    '**/dist-ssr/**',
    '**/coverage/**',
    '.expo/**',
    '.report_render/**',
    'web-build/**',
    'expo-env.d.ts',
    'backend/node_modules_backup/**',
    'backend/backups/**',
    'backend/uploads/**',
    'backend/image-integration-*/**',
  ]),
  expoConfig,
  {
    files: ['scripts/*.cjs', 'backend/scripts/*.cjs'],
    languageOptions: {
      globals: { __dirname: 'readonly', __filename: 'readonly' },
    },
  },
]);
