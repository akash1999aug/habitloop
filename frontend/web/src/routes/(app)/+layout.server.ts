import { requireSession } from '#lib/server/forms.ts';
import type { LayoutServerLoad } from './$types';

/** Every route in the (app) group requires a signed-in user. */
export const load: LayoutServerLoad = ({ locals }) => {
  const { user } = requireSession(locals);
  return { user };
};
