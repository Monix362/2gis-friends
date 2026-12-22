import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FriendsFeed } from '../src/feed.js';

function setup() {
  const events: unknown[] = [];
  const feed = new FriendsFeed('token');
  for (const name of ['settings', 'profiles', 'state', 'removed'] as const) {
    feed.on(name, (value: unknown) => events.push([name, value]));
  }
  const receive = (message: unknown): void => {
    feed.handleMessage(JSON.stringify(message));
  };
  return { feed, events, receive };
}

test('initialState emits settings and profiles before states', () => {
  const { events, receive } = setup();
  receive({
    type: 'initialState',
    payload: {
      states: [{ id: 'a', lastSeen: 1 }],
      profiles: [{ id: 'a', name: 'A' }],
      markerSettings: { movingLivenessTimeout: 5 },
    },
  });
  assert.deepEqual(events, [
    ['settings', { movingLivenessTimeout: 5 }],
    ['profiles', [{ id: 'a', name: 'A' }]],
    ['state', { id: 'a', lastSeen: 1 }],
  ]);
});

test('friendState accepts one state or a list', () => {
  const { events, receive } = setup();
  receive({ type: 'friendState', payload: { id: 'a' } });
  receive({ type: 'friendState', payload: [{ id: 'b' }, { id: 'c' }] });
  assert.deepEqual(events, [
    ['state', { id: 'a' }],
    ['state', { id: 'b' }],
    ['state', { id: 'c' }],
  ]);
});

test('profile and friendRemoved are forwarded', () => {
  const { events, receive } = setup();
  receive({ type: 'profile', payload: { id: 'a', name: 'A' } });
  receive({ type: 'friendRemoved', payload: { id: 'a' } });
  assert.deepEqual(events, [
    ['profiles', [{ id: 'a', name: 'A' }]],
    ['removed', 'a'],
  ]);
});

test('malformed and unknown messages are ignored', () => {
  const { feed, events, receive } = setup();
  feed.handleMessage('not json');
  receive(null);
  receive({ type: 'initialState' });
  receive({ type: 'friendState', payload: null });
  receive({ type: 'friendState', payload: [{}, { id: 1 }] });
  receive({ type: 'somethingNew', payload: { id: 'a' } });
  assert.deepEqual(events, []);
});
