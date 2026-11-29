import { DEMO_TOOLS } from '$app/env/private';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
  user: locals.user,
  demoTools: DEMO_TOOLS,
});
