/** Source of "now" - injectable so services can be tested with a fixed instant. */
export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('HL_ANALYTICS_CLOCK');

export const systemClock: Clock = { now: () => new Date() };
