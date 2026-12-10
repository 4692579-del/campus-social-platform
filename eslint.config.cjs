const globals = require('globals');

module.exports = [
  {
    ignores: ['cloudfunctions/userService/**', '**/miniprogram_npm/**'],
  },
  {
    files: ['**/*.{js,cjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: globals.node,
    },
    // Check runtime errors without imposing style or guessing references from WXML.
    rules: {
      'no-undef': 'error',
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unsafe-finally': 'error',
    },
  },
  {
    files: ['miniprogram/**/*.js', 'cloudfunctions/**/*.js'],
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
  {
    files: ['miniprogram/**/*.js', 'scripts/*.devtools.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        wx: 'readonly',
        App: 'readonly',
        Page: 'readonly',
        Component: 'readonly',
        Behavior: 'readonly',
        getApp: 'readonly',
        getCurrentPages: 'readonly',
        requirePlugin: 'readonly',
      },
    },
  },
];
