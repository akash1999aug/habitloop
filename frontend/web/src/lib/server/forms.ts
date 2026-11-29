import { fail, redirect, type ActionFailure } from '@sveltejs/kit';
import { ApiError } from './api.ts';

/** Data returned by a failed form action (rendered next to the form that caused it). */
export interface FormFailure {
  error: string;
  action: string;
  values?: Record<string, unknown>;
}

export function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === 'string' ? v.trim() : '';
}

export function optionalText(fd: FormData, key: string): string | undefined {
  const v = text(fd, key);
  return v === '' ? undefined : v;
}

export function optionalNumber(fd: FormData, key: string): number | undefined {
  const v = text(fd, key);
  if (v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** All integer values of a multi-value field (e.g. weekday checkboxes). */
export function integers(fd: FormData, key: string): number[] {
  return fd
    .getAll(key)
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n));
}

/** Ensures a signed-in user (redirects to onboarding otherwise). */
export function requireSession(locals: App.Locals): { user: App.SessionUser; token: string } {
  if (!locals.user || !locals.accessToken) redirect(303, '/onboarding');
  return { user: locals.user, token: locals.accessToken };
}

/**
 * Maps an error thrown by a downstream service call inside a form action to a `fail()` result.
 * For signed-in actions a 401 means an expired session (back to onboarding); for anonymous ones (sign-in,
 * registration) it means wrong credentials and is shown on the form. Unknown errors are re-thrown (500 + handleError).
 */
export function toFailure(
  action: string,
  err: unknown,
  values?: Record<string, unknown>,
  opts: { anonymous?: boolean } = {},
): ActionFailure<FormFailure> {
  if (err instanceof ApiError) {
    if (err.status === 401 && !opts.anonymous) redirect(303, '/onboarding');
    return fail(err.status >= 500 ? 502 : err.status, { error: err.message, action, values });
  }
  throw err;
}

export function invalid(action: string, error: string, values?: Record<string, unknown>): ActionFailure<FormFailure> {
  return fail(400, { error, action, values });
}
