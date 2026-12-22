import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeStaleTime, isNoConnection } from '../src/connection.js';
import { MINUTE } from '../src/utils.js';

test('isNoConnection matches the web client rule', () => {
  assert.equal(isNoConnection(undefined, { now: 10 }), true);
  assert.equal(isNoConnection({ movement: { status: 'noGeo' } }, { now: 10 }), true);
  assert.equal(isNoConnection({ movement: { status: 'moving' }, staleTime: 5 }, { now: 10 }), true);
  assert.equal(
    isNoConnection({ movement: { status: 'moving' }, staleTime: 50 }, { now: 10 }),
    false,
  );
});

test('stale time is computed from marker settings', () => {
  const markerSettings = { movingLivenessTimeout: 10, stoppedLivenessTimeout: 100 };
  const moving = { lastSeen: 1000, movement: { status: 'moving' } };
  const stopped = { lastSeen: 1000, movement: { status: 'stopped' } };
  assert.equal(computeStaleTime(moving, markerSettings), 1010);
  assert.equal(computeStaleTime(stopped, markerSettings), 1100);
  assert.equal(isNoConnection(stopped, { now: 1050, markerSettings }), false);
  assert.equal(isNoConnection(stopped, { now: 1101, markerSettings }), true);
});

test('lastSeen older than the limit counts as no connection, 0 disables the limit', () => {
  const state = { lastSeen: MINUTE, movement: { status: 'stopped' } };
  const maxLastSeenMs = 30 * MINUTE;
  assert.equal(isNoConnection(state, { now: 30 * MINUTE, maxLastSeenMs }), false);
  assert.equal(isNoConnection(state, { now: 32 * MINUTE, maxLastSeenMs }), true);
  assert.equal(isNoConnection(state, { now: 32 * MINUTE, maxLastSeenMs: 0 }), false);
});
