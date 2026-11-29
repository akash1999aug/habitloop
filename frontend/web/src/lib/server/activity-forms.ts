import { integers, optionalNumber, optionalText, text } from './forms.ts';

/** Builds the Activity Service create/update payload from an activity form. */
export function activityPayload(fd: FormData, timezone: string): Record<string, unknown> {
  const frequency = text(fd, 'frequency') === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
  return {
    name: text(fd, 'name'),
    description: optionalText(fd, 'description'),
    category: text(fd, 'category') || 'OTHER',
    schedule: {
      frequency,
      daysOfWeek: frequency === 'WEEKLY' ? integers(fd, 'daysOfWeek') : undefined,
      preferredTime: text(fd, 'preferredTime') || '07:00',
      timezone,
    },
    targetValue: optionalNumber(fd, 'targetValue'),
    targetUnit: optionalText(fd, 'targetUnit'),
    color: optionalText(fd, 'color'),
  };
}

/** Log payload from the "record an occurrence" form (status + optional backfill date/time/value/note). */
export function logPayload(fd: FormData): Record<string, unknown> {
  return {
    status: text(fd, 'status') === 'MISSED' ? 'MISSED' : 'DONE',
    localDate: optionalText(fd, 'localDate'),
    time: optionalText(fd, 'time'),
    value: optionalNumber(fd, 'value'),
    note: optionalText(fd, 'note'),
  };
}
