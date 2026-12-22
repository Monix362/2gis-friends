import type { WatchRules } from '../config.js';
import type { FriendState } from '../connection.js';
import { HiddenStore } from '../store.js';
import { MINUTE, SECOND, toIso } from '../utils.js';
import { AutoHider } from '../watcher.js';

export const SIMULATED_STATUSES = ['moving', 'stopped', 'noGeo'] as const;
export type SimulatedStatus = (typeof SIMULATED_STATUSES)[number];

const FRIEND_ID = 'sim-friend';
const RED_SQUARE = { lat: 55.7539, lon: 37.6208 };

const formatClock = (timestamp: number): string => toIso(timestamp).slice(11, 19);

/** Runs the watcher against a fake friend and a fake clock, without any network access. */
export async function simulate(
  rules: WatchRules,
  minutesAgo: number,
  status: SimulatedStatus,
): Promise<void> {
  let now = Date.now();
  const log = (message: string): void => {
    console.log(`${formatClock(now)} ${message}`);
  };

  const store = new HiddenStore();
  const hider = new AutoHider({
    ...rules,
    store,
    log,
    now: () => now,
    hide: (id) => {
      log(`>>> HIDE my location from ${id}`);
      return Promise.resolve('hidden');
    },
    show: (id) => {
      log(`>>> SHOW my location to ${id}`);
      return Promise.resolve();
    },
    notify: (event) => {
      const details = event.type === 'returning' ? ` showAt=${formatClock(event.showAt)}` : '';
      log(`[notify] ${event.type}${details}`);
      return Promise.resolve();
    },
  });

  const friendState = (lastSeen: number, movement: SimulatedStatus): FriendState => ({
    id: FRIEND_ID,
    location: RED_SQUARE,
    lastSeen,
    movement: { status: movement },
  });
  const logVisibility = (moment: string): void => {
    log(`[sim] ${moment}: ${store.has(FRIEND_ID) ? 'HIDDEN' : 'visible'}`);
  };

  hider.onProfiles([{ id: FRIEND_ID, name: 'Друг (Красная площадь)' }]);
  log(
    `[sim] friend at ${RED_SQUARE.lat}, ${RED_SQUARE.lon}, status=${status}, ` +
      `last update ${minutesAgo} min ago`,
  );
  log(
    `[sim] rules: maxLastSeenMinutes=${rules.maxLastSeenMinutes}, graceSeconds=${rules.graceSeconds}`,
  );

  await hider.onState(friendState(now - minutesAgo * MINUTE, status));
  now += (rules.graceSeconds + 1) * SECOND;
  await hider.tick();
  logVisibility('after grace');
  if (!store.has(FRIEND_ID)) return;

  now += MINUTE;
  log('[sim] friend sends fresh location...');
  await hider.onState(friendState(now, 'stopped'));
  logVisibility('right after return');

  now += rules.returnDelaySeconds * SECOND;
  await hider.onState(friendState(now, 'stopped'));
  logVisibility(`after returnDelaySeconds=${rules.returnDelaySeconds}`);
}
