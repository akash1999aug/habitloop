import { api, soft } from '#lib/server/api.ts';
import { invalid, requireSession, text, toFailure } from '#lib/server/forms.ts';
import { REFRESH_COOKIE, setSessionCookies } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const { token } = requireSession(locals);
  const client = api(token);
  const [me, tenant] = await Promise.all([soft(client.users.me(), null), soft(client.users.currentTenant(), null)]);
  return { me, tenant };
};

export const actions: Actions = {
  update: async ({ request, locals, cookies }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const values = { displayName: text(fd, 'displayName'), timezone: text(fd, 'timezone') };
    if (values.displayName.length < 2) return invalid('update', 'Display name must have at least 2 characters.', values);
    try {
      await api(token).users.update(values);
      // rotate the session so the access token carries the new name / time zone claims
      const refresh = cookies.get(REFRESH_COOKIE);
      if (refresh) setSessionCookies(cookies, await api(null).auth.refresh(refresh));
      return { action: 'update' };
    } catch (err) {
      return toFailure('update', err, values);
    }
  },
};
