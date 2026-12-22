import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FriendState } from '../src/connection.js';
import { HiddenStore } from '../src/store.js';
import { DAY, MINUTE, SECOND } from '../src/utils.js';
import { AutoHider, type AutoHiderOptions, type WatcherEvent } from '../src/watcher.js';

function setup(options: Partial<AutoHiderOptions> = {}) {
  let now = 1_000_000_000_000;
  const calls: string[] = [];
  const events: WatcherEvent[] = [];
  const store = new HiddenStore();
  const hider = new AutoHider({
    store,
    graceSeconds: 60,
    log: () => undefined,
    now: () => now,
    hide: (id) => {
      calls.push(`hide ${id}`);
      return Promise.resolve('hidden');
    },
    show: (id) => {
      calls.push(`show ${id}`);
      return Promise.resolve();
    },
    notify: (event) => {
      events.push(event);
      return Promise.resolve();
    },
    ...options,
  });
  return {
    hider,
    store,
    calls,
    events,
    eventTypes: () => events.map(({ type }) => type),
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const online = (id: string, lastSeen: number): FriendState => ({
  id,
  lastSeen,
  movement: { status: 'stopped' },
});
const noGeo = (id: string, lastSeen: number): FriendState => ({
  id,
  lastSeen,
  movement: { status: 'noGeo' },
});

test('hides after the grace period, not before', async () => {
  const { hider, store, calls, advance, now } = setup({ graceSeconds: 3600 });
  await hider.onState(noGeo('a', now()));
  advance(59 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, []);
  advance(2 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a']);
  assert.equal(store.get('a')?.until, now() + 30 * DAY);
});

test('coming back online cancels a pending hide', async () => {
  const { hider, calls, advance, now } = setup({ graceSeconds: 3600, maxLastSeenMinutes: 0 });
  await hider.onState(noGeo('a', now()));
  advance(30 * MINUTE);
  await hider.onState(online('a', now()));
  advance(60 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, []);
});

test('a friend who has long been offline is hidden right away', async () => {
  const { hider, calls, now } = setup({ graceSeconds: 3600 });
  await hider.onState(noGeo('a', now() - 180 * MINUTE));
  assert.deepEqual(calls, ['hide a']);
});

test('showOnReturn=false: stays hidden until expiry, which needs no API call', async () => {
  const { hider, store, calls, advance, now } = setup({ showOnReturn: false });
  await hider.onState(noGeo('a', now() - 120 * MINUTE));
  await hider.onState(online('a', now()));
  advance(29 * DAY);
  await hider.tick();
  assert.ok(store.has('a'));
  advance(DAY + MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a']);
  assert.equal(store.has('a'), false);
});

test('back online: shown after the return delay', async () => {
  const { hider, store, calls, events, eventTypes, advance, now } = setup();
  await hider.onState(noGeo('a', now()));
  advance(59 * SECOND);
  await hider.tick();
  assert.deepEqual(calls, []);
  advance(2 * SECOND);
  await hider.tick();
  assert.deepEqual(calls, ['hide a']);

  advance(5 * MINUTE);
  const back = now();
  await hider.onState(online('a', now()));
  advance(4 * MINUTE);
  await hider.onState(online('a', now()));
  assert.deepEqual(calls, ['hide a']);
  advance(MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a', 'show a']);
  assert.equal(store.has('a'), false);

  assert.deepEqual(eventTypes(), ['hidden', 'returning', 'shown']);
  assert.ok(events[1]?.type === 'returning' && events[1].showAt === back + 5 * MINUTE);
  assert.ok(events[2]?.type === 'shown' && events[2].reason === 'back-online');
});

test('going offline during the return delay cancels the show', async () => {
  const { hider, store, calls, eventTypes, advance, now } = setup();
  await hider.onState(noGeo('a', now() - DAY));
  advance(MINUTE);
  await hider.onState(online('a', now()));
  advance(3 * MINUTE);
  await hider.onState(noGeo('a', now()));
  advance(10 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a']);
  assert.ok(store.has('a'));
  assert.deepEqual(eventTypes(), ['hidden', 'returning', 'return-cancelled']);

  await hider.onState(online('a', now()));
  advance(5 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a', 'show a']);
  assert.deepEqual(eventTypes().slice(3), ['returning', 'shown']);
});

test('returnDelaySeconds=0 shows at once without a returning notice', async () => {
  const { hider, calls, eventTypes, advance, now } = setup({ returnDelaySeconds: 0 });
  await hider.onState(noGeo('a', now() - DAY));
  advance(MINUTE);
  await hider.onState(online('a', now()));
  assert.deepEqual(calls, ['hide a', 'show a']);
  assert.deepEqual(eventTypes(), ['hidden', 'shown']);
});

test('a manually hidden friend is never shown automatically', async () => {
  const { hider, store, calls, events, advance, now } = setup({
    hide: () => Promise.resolve('already-hidden'),
  });
  await hider.onState(noGeo('a', now() - DAY));
  assert.equal(store.get('a')?.manual, true);
  advance(MINUTE);
  await hider.onState(online('a', now()));
  advance(10 * MINUTE);
  await hider.tick();
  assert.ok(store.has('a'));
  advance(31 * DAY);
  await hider.tick();
  assert.equal(store.has('a'), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(events, []);
});

test('notifies on hide, show and once per failure streak', async () => {
  let failures = 2;
  const { hider, events, eventTypes, advance, now } = setup({
    hide: () => (failures-- > 0 ? Promise.reject(new Error('boom')) : Promise.resolve('hidden')),
  });
  hider.onProfiles([{ id: 'a', name: 'Петя' }]);
  await hider.onState(noGeo('a', now() - DAY));
  await hider.tick();
  await hider.tick();
  assert.deepEqual(eventTypes(), ['error', 'hidden']);
  advance(31 * DAY);
  await hider.tick();
  assert.deepEqual(eventTypes(), ['error', 'hidden', 'shown']);
  assert.ok(events.every(({ name }) => name === 'Петя'));
});

test('silent stale time expiry is caught by tick', async () => {
  const { hider, calls, advance, now } = setup({ graceSeconds: 3600 });
  hider.onSettings({ stoppedLivenessTimeout: 10 * MINUTE });
  const start = now();
  await hider.onState(online('a', start));
  advance(9 * MINUTE);
  await hider.tick();
  assert.equal(hider.offlineSince('a'), undefined);
  advance(2 * MINUTE);
  await hider.tick();
  assert.equal(hider.offlineSince('a'), start);
  assert.deepEqual(calls, []);
  advance(50 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, ['hide a']);
});

test('a friend not updating their location for 30+ minutes gets hidden', async () => {
  const { hider, calls, advance, now } = setup();
  const start = now();
  await hider.onState(online('a', start));
  advance(29 * MINUTE);
  await hider.tick();
  assert.deepEqual(calls, []);
  advance(2 * MINUTE);
  await hider.tick();
  assert.equal(hider.offlineSince('a'), start);
  assert.deepEqual(calls, ['hide a']);
});

test('a partial update keeps the previous movement', async () => {
  const { hider, now } = setup();
  await hider.onState(noGeo('a', now()));
  await hider.onState({ id: 'a' });
  // The server may send an explicit null, which the type does not promise.
  await hider.onState(JSON.parse('{ "id": "a", "movement": null }') as FriendState);
  assert.equal(hider.offlineSince('a'), now());
});

test('a notification failure does not break hiding', async () => {
  const { hider, store, calls, now } = setup({
    notify: () => Promise.reject(new Error('telegram is down')),
  });
  await hider.onState(noGeo('a', now() - DAY));
  assert.deepEqual(calls, ['hide a']);
  assert.ok(store.has('a'));
});

test('ignored friends are skipped and a failed hide is retried', async () => {
  let fail = true;
  const hidden: string[] = [];
  const { hider, store, now } = setup({
    ignore: ['mom'],
    hide: (id) => {
      if (fail) return Promise.reject(new Error('boom'));
      hidden.push(id);
      return Promise.resolve('hidden');
    },
  });
  await hider.onState(noGeo('mom', now() - DAY));
  await hider.onState(noGeo('a', now() - DAY));
  assert.deepEqual(store.entries(), []);
  fail = false;
  await hider.tick();
  assert.deepEqual(hidden, ['a']);
});

test('a removed friend is forgotten without a return-cancelled notice', async () => {
  const { hider, eventTypes, now } = setup();
  await hider.onState(noGeo('a', now() - DAY));
  await hider.onState(online('a', now()));
  hider.onRemoved('a');
  await hider.tick();
  assert.deepEqual(eventTypes(), ['hidden', 'returning']);
});

test('overlapping ticks never repeat an action', async () => {
  const calls: string[] = [];
  const slow = (call: string) =>
    new Promise<void>((resolve) => {
      calls.push(call);
      // The first friend is the slowest, so parallel runs would overtake it.
      setTimeout(resolve, call.endsWith(' a') ? 40 : 5);
    });
  const { hider, eventTypes, advance, now } = setup({
    returnDelaySeconds: 0,
    hide: async (id) => {
      await slow(`hide ${id}`);
      return 'hidden';
    },
    show: (id) => slow(`show ${id}`),
  });
  const ids = ['a', 'b', 'c'];
  await Promise.all(ids.map((id) => hider.onState(noGeo(id, now() - DAY))));
  advance(MINUTE);
  const updates = ids.map((id) => hider.onState(online(id, now())));
  // Lets the first run start before more ticks arrive.
  await new Promise((resolve) => setTimeout(resolve, 2));
  await Promise.all([...updates, hider.tick(), hider.tick()]);
  await hider.idle();
  assert.deepEqual(calls, ['hide a', 'hide b', 'hide c', 'show a', 'show b', 'show c']);
  assert.equal(eventTypes().filter((type) => type === 'shown').length, 3);
});
