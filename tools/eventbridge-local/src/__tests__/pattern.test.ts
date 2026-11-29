import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchesPattern, parseEventPattern } from '../pattern.js';

/** Parses (and thereby validates) a pattern literal, then matches the event against it. */
function matches(pattern: unknown, event: unknown): boolean {
  return matchesPattern(parseEventPattern(pattern), event);
}

describe('literal matchers', () => {
  it('matches exact strings and treats an array as OR', () => {
    assert.equal(matches({ source: ['a'] }, { source: 'a' }), true);
    assert.equal(matches({ source: ['a'] }, { source: 'b' }), false);
    assert.equal(matches({ source: ['a', 'b'] }, { source: 'b' }), true);
    assert.equal(matches({ source: ['a', 'b'] }, { source: 'c' }), false);
  });

  it('matches numbers, booleans and null by strict equality', () => {
    assert.equal(matches({ n: [5] }, { n: 5 }), true);
    assert.equal(matches({ n: [5] }, { n: '5' }), false);
    assert.equal(matches({ b: [true] }, { b: true }), true);
    assert.equal(matches({ b: [true] }, { b: 'true' }), false);
    assert.equal(matches({ x: [null] }, { x: null }), true);
    assert.equal(matches({ x: [null] }, { x: 0 }), false);
  });

  it('matches every top-level key (AND)', () => {
    const pattern = { source: ['s'], 'detail-type': ['t'] };
    assert.equal(matches(pattern, { source: 's', 'detail-type': 't' }), true);
    assert.equal(matches(pattern, { source: 's', 'detail-type': 'other' }), false);
    assert.equal(matches(pattern, { source: 'other', 'detail-type': 't' }), false);
  });

  it('matches an empty pattern against anything', () => {
    assert.equal(matches({}, { anything: 1 }), true);
    assert.equal(matches({}, null), true);
  });
});

describe('nested objects', () => {
  const pattern = { detail: { data: { status: ['DONE'] } } };

  it('descends through objects', () => {
    assert.equal(matches(pattern, { detail: { data: { status: 'DONE', extra: 1 } } }), true);
    assert.equal(matches(pattern, { detail: { data: { status: 'MISSED' } } }), false);
  });

  it('does not match when an intermediate object is missing or not an object', () => {
    assert.equal(matches(pattern, {}), false);
    assert.equal(matches(pattern, { detail: {} }), false);
    assert.equal(matches(pattern, { detail: 'DONE' }), false);
    assert.equal(matches(pattern, { detail: { data: null } }), false);
  });

  it('matches an array of objects when any element matches', () => {
    assert.equal(matches(pattern, { detail: { data: [{ status: 'MISSED' }, { status: 'DONE' }] } }), true);
    assert.equal(matches(pattern, { detail: { data: [{ status: 'MISSED' }] } }), false);
  });
});

describe('array event values', () => {
  it('matches when ANY element matches', () => {
    assert.equal(matches({ resources: ['r2'] }, { resources: ['r1', 'r2'] }), true);
    assert.equal(matches({ resources: ['r3'] }, { resources: ['r1', 'r2'] }), false);
    assert.equal(matches({ resources: [{ prefix: 'arn:' }] }, { resources: ['x', 'arn:aws:foo'] }), true);
    assert.equal(matches({ nums: [{ numeric: ['>', 10] }] }, { nums: [1, 20] }), true);
    assert.equal(matches({ resources: ['r1'] }, { resources: [] }), false);
  });
});

describe('prefix, suffix and equals-ignore-case', () => {
  it('prefix', () => {
    assert.equal(matches({ source: [{ prefix: 'habitloop.' }] }, { source: 'habitloop.activity' }), true);
    assert.equal(matches({ source: [{ prefix: 'habitloop.' }] }, { source: 'aws.s3' }), false);
    assert.equal(matches({ source: [{ prefix: 'habitloop.' }] }, { source: 7 }), false);
  });

  it('suffix', () => {
    assert.equal(matches({ file: [{ suffix: '.png' }] }, { file: 'a.png' }), true);
    assert.equal(matches({ file: [{ suffix: '.png' }] }, { file: 'a.jpg' }), false);
  });

  it('equals-ignore-case', () => {
    assert.equal(matches({ s: [{ 'equals-ignore-case': 'DoNe' }] }, { s: 'done' }), true);
    assert.equal(matches({ s: [{ 'equals-ignore-case': 'DoNe' }] }, { s: 'DONE' }), true);
    assert.equal(matches({ s: [{ 'equals-ignore-case': 'done' }] }, { s: 'dones' }), false);
    assert.equal(matches({ s: [{ 'equals-ignore-case': 'done' }] }, { s: 1 }), false);
  });

  it('can be mixed with literals in one OR list', () => {
    const pattern = { s: ['exact', { prefix: 'pre' }] };
    assert.equal(matches(pattern, { s: 'exact' }), true);
    assert.equal(matches(pattern, { s: 'prefix-x' }), true);
    assert.equal(matches(pattern, { s: 'other' }), false);
  });
});

describe('anything-but', () => {
  it('excludes a single value', () => {
    const pattern = { s: [{ 'anything-but': 'x' }] };
    assert.equal(matches(pattern, { s: 'y' }), true);
    assert.equal(matches(pattern, { s: 'x' }), false);
  });

  it('excludes a list of values (strings and numbers)', () => {
    assert.equal(matches({ s: [{ 'anything-but': ['a', 'b'] }] }, { s: 'c' }), true);
    assert.equal(matches({ s: [{ 'anything-but': ['a', 'b'] }] }, { s: 'b' }), false);
    assert.equal(matches({ n: [{ 'anything-but': [1, 2] }] }, { n: 3 }), true);
    assert.equal(matches({ n: [{ 'anything-but': [1, 2] }] }, { n: 2 }), false);
  });

  it('excludes a prefix (and a suffix)', () => {
    assert.equal(matches({ s: [{ 'anything-but': { prefix: 'test-' } }] }, { s: 'prod-1' }), true);
    assert.equal(matches({ s: [{ 'anything-but': { prefix: 'test-' } }] }, { s: 'test-1' }), false);
    assert.equal(matches({ s: [{ 'anything-but': { suffix: '-tmp' } }] }, { s: 'a-tmp' }), false);
  });

  it('does not match a missing field', () => {
    assert.equal(matches({ s: [{ 'anything-but': 'x' }] }, {}), false);
  });
});

describe('exists', () => {
  const present = { detail: { data: { challengeId: [{ exists: true }] } } };
  const absent = { detail: { data: { challengeId: [{ exists: false }] } } };

  it('exists:true matches only when the field is present (null counts as present)', () => {
    assert.equal(matches(present, { detail: { data: { challengeId: 'c1' } } }), true);
    assert.equal(matches(present, { detail: { data: { challengeId: null } } }), true);
    assert.equal(matches(present, { detail: { data: {} } }), false);
    assert.equal(matches(present, { detail: {} }), false);
    assert.equal(matches(present, {}), false);
  });

  it('exists:false matches only when the field is missing, even if its parents are missing', () => {
    assert.equal(matches(absent, { detail: { data: {} } }), true);
    assert.equal(matches(absent, { detail: {} }), true);
    assert.equal(matches(absent, {}), true);
    assert.equal(matches(absent, { detail: { data: { challengeId: 'c1' } } }), false);
  });
});

describe('missing fields', () => {
  it('only match { exists: false }', () => {
    assert.equal(matches({ a: ['x'] }, {}), false);
    assert.equal(matches({ a: [{ prefix: 'x' }] }, {}), false);
    assert.equal(matches({ a: [{ numeric: ['>', 0] }] }, {}), false);
    assert.equal(matches({ a: [{ 'equals-ignore-case': 'x' }] }, {}), false);
    assert.equal(matches({ a: [null] }, {}), false);
    assert.equal(matches({ a: [{ exists: false }] }, {}), true);
    assert.equal(matches({ a: ['x', { exists: false }] }, {}), true);
  });
});

describe('numeric', () => {
  const check = (condition: unknown[], value: unknown) => matches({ n: [{ numeric: condition }] }, { n: value });

  it('supports every comparison operator', () => {
    assert.equal(check(['<', 5], 4), true);
    assert.equal(check(['<', 5], 5), false);
    assert.equal(check(['<=', 5], 5), true);
    assert.equal(check(['=', 5], 5), true);
    assert.equal(check(['=', 5], 6), false);
    assert.equal(check(['>=', 5], 5), true);
    assert.equal(check(['>=', 5], 4.99), false);
    assert.equal(check(['>', 5], 5.01), true);
    assert.equal(check(['>', 5], 5), false);
  });

  it('supports ranges (two operator/value pairs)', () => {
    assert.equal(check(['>', 0, '<=', 10], 10), true);
    assert.equal(check(['>', 0, '<=', 10], 0), false);
    assert.equal(check(['>', 0, '<=', 10], 11), false);
  });

  it('only matches numbers', () => {
    assert.equal(check(['>', 0], '5'), false);
    assert.equal(check(['>', 0], null), false);
    assert.equal(check(['>', 0], true), false);
  });
});

describe('parseEventPattern validation', () => {
  it('rejects unsupported operators with the offending path', () => {
    assert.throws(() => parseEventPattern({ detail: { a: [{ wildcard: 'x*' }] } }), /eventPattern\.detail\.a\[0\]: unsupported operator 'wildcard'/);
  });

  it('rejects malformed operands', () => {
    assert.throws(() => parseEventPattern({ a: [{ prefix: 1 }] }), /prefix needs a string/);
    assert.throws(() => parseEventPattern({ a: [{ exists: 'yes' }] }), /exists needs true or false/);
    assert.throws(() => parseEventPattern({ a: [{ numeric: ['~', 1] }] }), /numeric needs/);
    assert.throws(() => parseEventPattern({ a: [{ numeric: ['>', 1, '<'] }] }), /numeric needs/);
    assert.throws(() => parseEventPattern({ a: [{ 'anything-but': { exists: true } }] }), /anything-but needs/);
    assert.throws(() => parseEventPattern({ a: [{ prefix: 'a', suffix: 'b' }] }), /exactly one operator/);
  });

  it('rejects leaf values that are neither arrays nor nested objects', () => {
    assert.throws(() => parseEventPattern({ a: 'literal' }), /eventPattern\.a must be an array of matchers or a nested pattern object/);
    assert.throws(() => parseEventPattern('nope'), /must be an object/);
  });
});
