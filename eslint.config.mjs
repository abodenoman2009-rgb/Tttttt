import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'english-app/node_modules/**/*']
  },
  {
    ...firebaseRulesPlugin.configs['flat/recommended'],
    files: ['**/*.rules']
  }
];
