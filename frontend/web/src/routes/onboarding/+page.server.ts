import { redirect } from '@sveltejs/kit';
import { api } from '#lib/server/api.ts';
import { invalid, text, toFailure } from '#lib/server/forms.ts';
import { setSessionCookies } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
  if (locals.user) redirect(303, '/dashboard');
  return { mode: url.searchParams.get('mode') === 'register' ? ('register' as const) : ('login' as const) };
};

let warnedNoClientAddress = false;

/**
 * Real client address (adapter-node honours ADDRESS_HEADER / XFF_DEPTH behind the gateway, ALB and CloudFront).
 * Without it the User Service throttles by the BFF's own address, so a misconfiguration is reported (once).
 */
function clientAddress(getClientAddress: () => string): string | undefined {
  try {
    return getClientAddress();
  } catch (err) {
    if (!warnedNoClientAddress) {
      warnedNoClientAddress = true;
      console.warn(
        JSON.stringify({
          level: 'warn',
          time: new Date().toISOString(),
          service: 'web',
          msg: 'client address unavailable - check ADDRESS_HEADER / XFF_DEPTH against the proxy chain',
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return undefined;
  }
}

export const actions: Actions = {
  login: async ({ request, cookies, getClientAddress }) => {
    const fd = await request.formData();
    const values = { tenantSlug: text(fd, 'tenantSlug').toLowerCase(), email: text(fd, 'email') };
    const password = text(fd, 'password');
    if (!values.tenantSlug || !values.email || !password) return invalid('login', 'Community, email and password are required.', values);
    try {
      setSessionCookies(cookies, await api(null).auth.login({ ...values, password }, clientAddress(getClientAddress)));
    } catch (err) {
      return toFailure('login', err, values, { anonymous: true });
    }
    redirect(303, '/dashboard');
  },

  register: async ({ request, cookies, getClientAddress }) => {
    const fd = await request.formData();
    const tenantMode = text(fd, 'tenantMode') === 'CREATE' ? 'CREATE' : 'JOIN';
    const values = {
      tenantMode,
      tenantSlug: text(fd, 'tenantSlug').toLowerCase(),
      tenantName: text(fd, 'tenantName'),
      joinCode: text(fd, 'joinCode'),
      email: text(fd, 'email'),
      displayName: text(fd, 'displayName'),
      timezone: text(fd, 'timezone') || 'UTC',
    };
    const password = text(fd, 'password');
    if (password.length < 8) return invalid('register', 'Choose a password with at least 8 characters.', values);
    if (tenantMode === 'JOIN' && !values.joinCode) return invalid('register', 'Enter the join code of the community.', values);
    try {
      const auth = await api(null).auth.register(
        {
          ...values,
          password,
          tenantName: tenantMode === 'CREATE' ? values.tenantName : undefined,
          joinCode: values.joinCode || undefined,
        },
        clientAddress(getClientAddress),
      );
      setSessionCookies(cookies, auth);
    } catch (err) {
      return toFailure('register', err, values, { anonymous: true });
    }
    redirect(303, '/onboarding/first-habit');
  },
};
