/** Settings without which the app would look healthy while nobody could use it. */
export function missingSettings(env: Record<string, string | undefined>): string[] {
  const needed = ['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD', 'PUBLIC_URL', 'ADMIN_EMAIL'];
  // In development the login code is printed in the terminal instead of e-mailed.
  const byApi = !!(env.BREVO_API_KEY || env.SENDGRID_API_KEY) && !!env.MAIL_FROM;
  if (env.DEV !== '1' && !byApi) needed.push('SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM');
  return needed.filter((name) => !env[name]);
}

/** For testing on your own computer: the e-mail to sign in as without a code, or undefined. */
export function localUser(env: Record<string, string | undefined>): string | undefined {
  if (env.NO_LOGIN !== '1' || env.DEV !== '1' || !env.ADMIN_EMAIL) return;
  // Both the address people use and the address the server listens on must be this computer.
  if (new URL(env.PUBLIC_URL ?? 'http://invalid').hostname !== 'localhost' || (env.HOST && env.HOST !== '127.0.0.1')) return;
  return env.ADMIN_EMAIL.trim().toLowerCase();
}
