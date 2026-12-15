// cucumber-js の設定 (ADR 0006)。シナリオは features/uc/<slug>.feature、step 定義は features/step_definitions/<slug>.steps.js
export default {
  paths: ['features/uc/*.feature'],
  import: ['features/support/**/*.js', 'features/step_definitions/**/*.steps.js'],
  format: ['progress'],
};
