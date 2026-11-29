import { redirect } from '@sveltejs/kit';
import { api } from '#lib/server/api.ts';
import { REFRESH_COOKIE, clearSessionCookies } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/');

export const actions: Actions = {
  default: async ({ cookies }) => {
    const refresh = cookies.get(REFRESH_COOKIE);
    if (refresh) await api(null).auth.logout(refresh).catch(() => undefined);
    clearSessionCookies(cookies);
    redirect(303, '/onboarding');
  },
};
