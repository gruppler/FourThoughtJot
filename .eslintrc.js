module.exports = {
  root: true,
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module'
  },
  env: { browser: true, es2022: true, node: true },
  extends: [
    'plugin:vue/vue3-essential',
    'prettier'
  ],
  plugins: ['vue'],
  ignorePatterns: ['/coverage', '/test-results', '/playwright-report'],
  overrides: [
    {
      files: ['test/**/*.js', 'vitest.config.mjs'],
      env: { node: true }
    }
  ],
  globals: {
    process: 'readonly',
    chrome: 'readonly'
  },
  rules: {
    'prefer-promise-reject-errors': 'off',
    'no-debugger': process.env.NODE_ENV === 'production' ? 'error' : 'off',
    'vue/multi-word-component-names': 'off'
  }
}
