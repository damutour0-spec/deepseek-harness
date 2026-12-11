export type DeploymentEnvironment = Record<string, string | undefined>;

/** Production startup is fail-closed; development containers are not affected by NODE_ENV. */
export function assertProductionConfig(env: DeploymentEnvironment = process.env): void {
  if (env.DEPLOYMENT_ENV !== 'production') return;
  const problems: string[] = [];
  if (env.AUTH_DISABLED === 'true') problems.push('AUTH_DISABLED must not be true');
  if (!env.DATABASE_URL) problems.push('DATABASE_URL is required');
  if (!env.TLS_CERT_FILE || !env.TLS_KEY_FILE) problems.push('TLS_CERT_FILE and TLS_KEY_FILE are required');
  if (env.MTLS_REQUIRE_CLIENT_CERT !== 'true') problems.push('MTLS_REQUIRE_CLIENT_CERT must be true');
  if (!env.MTLS_CA_FILE) problems.push('MTLS_CA_FILE is required');
  if (env.AUTH_COOKIE_SECURE !== 'true') problems.push('AUTH_COOKIE_SECURE must be true');
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || ['change-me', 'dev-secret-change-me'].includes(env.JWT_SECRET)) {
    problems.push('JWT_SECRET must be a production secret of at least 32 characters');
  }
  for (const key of ['WECOM_CORP_ID', 'WECOM_CORP_SECRET', 'AUTH_REDIRECT_URI']) {
    if (!env[key]) problems.push(`${key} is required`);
  }
  if (env.AUTH_REDIRECT_URI) {
    try {
      if (new URL(env.AUTH_REDIRECT_URI).protocol !== 'https:') problems.push('AUTH_REDIRECT_URI must use HTTPS');
    } catch {
      problems.push('AUTH_REDIRECT_URI must be a valid HTTPS URL');
    }
  }
  if (problems.length) throw new Error(`production security configuration invalid: ${problems.join('; ')}`);
}
