import { setTimeout as sleep } from 'node:timers/promises';
import type { Config } from '../config.js';
import {
  DEFAULT_MARKER_SETTINGS,
  isNoConnection,
  type FriendState,
  type MarkerSettings,
} from '../connection.js';
import { FriendsFeed } from '../feed.js';
import { MINUTE, SECOND, toIso } from '../utils.js';

const LISTEN_MS = 8 * SECOND;

/** Listens to the feed for a few seconds and prints the friends' connection status. */
export async function printOnline(token: string, config: Config): Promise<void> {
  const names = new Map<string, string>();
  const states = new Map<string, FriendState>();
  let markerSettings: MarkerSettings = DEFAULT_MARKER_SETTINGS;

  const feed = new FriendsFeed(token);
  feed.on('settings', (settings) => {
    markerSettings = { ...DEFAULT_MARKER_SETTINGS, ...settings };
  });
  feed.on('profiles', (profiles) => {
    for (const { id, name } of profiles) names.set(id, name ?? '');
  });
  feed.on('state', (state) => {
    states.set(state.id, { ...states.get(state.id), ...state });
  });
  feed.on('error', (error) => {
    console.error('ws error:', error.message);
  });
  feed.start();
  await sleep(LISTEN_MS);
  feed.stop();

  const rules = {
    now: Date.now(),
    markerSettings,
    maxLastSeenMs: config.maxLastSeenMinutes * MINUTE,
  };
  const ids = new Set([...names.keys(), ...states.keys()]);
  console.table(
    [...ids].map((id) => {
      const state = states.get(id);
      return {
        id,
        name: names.get(id) ?? '',
        status: isNoConnection(state, rules) ? 'НЕТ СВЯЗИ' : (state?.movement?.status ?? 'ok'),
        lastSeen: state?.lastSeen ? toIso(state.lastSeen) : '',
      };
    }),
  );
}
