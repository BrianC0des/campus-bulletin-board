const DEPLOYMENT_MARKER_KEYS = [
  'K_SERVICE', 'K_REVISION', 'VERCEL', 'AWS_LAMBDA_FUNCTION_NAME',
  'AWS_EXECUTION_ENV', 'DYNO', 'FLY_APP_NAME', 'RAILWAY_ENVIRONMENT',
  'RENDER', 'HEROKU_APP_NAME', 'NETLIFY', 'CF_PAGES',
];

const PRODUCTION_LIKE = /^(prod|production|stage|staging|preview)(?:[-_]|$)/i;

export function hasDeploymentMarker(env = process.env) {
  if (DEPLOYMENT_MARKER_KEYS.some((key) => Boolean(env[key]))) return true;

  return ['APP_ENV', 'DEPLOYMENT_ENV', 'VERCEL_ENV', 'RAILWAY_ENVIRONMENT']
    .some((key) => PRODUCTION_LIKE.test(String(env[key] || '').trim()));
}

export function isExplicitTestRuntime(env = process.env) {
  return env.NODE_ENV === 'test' &&
    env.PASKIL_ENABLE_TEST_MODE === 'true' &&
    !hasDeploymentMarker(env);
}
