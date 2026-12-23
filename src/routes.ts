import { adminRoutes } from './admin.ts';
import { createApp, type Deps, type Route } from './app.ts';
import { authRoutes, requireUser } from './auth.ts';
import { json } from './http.ts';
import { proposalRoutes } from './proposals.ts';
import { auditRoutes } from './audit.ts';
import { printRoutes } from './print.ts';
import { xrayRoutes } from './xray.ts';
import { leadRoutes } from './leads.ts';
import { keyRoutes } from './search/keys.ts';
import { searchRoutes } from './search/service.ts';
import { whatsappRoutes } from './whatsapp/routes.ts';

const meRoute: Route = async (context) => {
  if (context.url.pathname !== '/api/me') return null;
  const user = await requireUser(context);
  return user instanceof Response ? user : json({ email: user.email, isAdmin: !!user.is_admin, whatsapp: !!context.deps.whatsapp });
};

/** `share: false` where a request cannot wait on another's pending answer (Cloudflare Workers). */
export const buildApp = (deps: Deps, { share = true } = {}) =>
  createApp(deps, [authRoutes, meRoute, adminRoutes, searchRoutes(share), keyRoutes, proposalRoutes, xrayRoutes, auditRoutes, printRoutes, leadRoutes(share), whatsappRoutes]);
