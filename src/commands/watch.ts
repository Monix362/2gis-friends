import { setTimeout as sleep } from 'node:timers/promises';
import { FriendsClient, TwoGisError, type UserProfile } from '../client.js';
import type { Config } from '../config.js';
import { FriendsFeed } from '../feed.js';
import { HiddenStore } from '../store.js';
import { createTelegramNotifier } from '../telegram.js';
import { errorMessage, MINUTE, networkErrorMessage, SECOND, toIso, type Log } from '../utils.js';
import { AutoHider, type AutoHiderOptions } from '../watcher.js';

const TICK_INTERVAL_MS = MINUTE;
const MIN_AUTH_RETRY_MS = 5 * SECOND;
const MAX_AUTH_RETRY_MS = 5 * MINUTE;

type VisibilityActions = Pick<AutoHiderOptions, 'hide' | 'show'>;

const log: Log = (message) => {
  console.log(`${toIso(Date.now()).replace('T', ' ').slice(0, 19)} ${message}`);
};

/** Fetches my profile, waiting out network and server failures but not a rejected token. */
async function authenticate(client: FriendsClient): Promise<UserProfile> {
  for (let delay = MIN_AUTH_RETRY_MS; ; delay = Math.min(delay * 2, MAX_AUTH_RETRY_MS)) {
    try {
      return await client.me();
    } catch (error) {
      if (error instanceof TwoGisError && error.status === 401) {
        throw new TwoGisError('2GIS token is invalid or expired - update it in config.json', 401);
      }
      log(`[auth] ${networkErrorMessage(error)}, retry in ${delay / SECOND}s`);
      await sleep(delay);
    }
  }
}

function dryRunActions(): VisibilityActions {
  return {
    hide: (userId) => {
      log(`[dry-run] would HIDE from ${userId}`);
      return Promise.resolve('hidden');
    },
    show: (userId) => {
      log(`[dry-run] would SHOW to ${userId}`);
      return Promise.resolve();
    },
  };
}

function liveActions(client: FriendsClient): VisibilityActions {
  return {
    hide: async (userId, until) => {
      const visibility = await client.visibilityOf(userId);
      if (visibility) {
        const end = visibility.invisible_end_timestamp;
        const hiddenUntil =
          visibility.invisible_is_infinity || end === undefined ? 'forever' : toIso(end * SECOND);
        log(`[hide] already hidden on server until ${hiddenUntil}`);
        return 'already-hidden';
      }
      await client.hideFrom([userId], until - Date.now());
      return 'hidden';
    },
    show: (userId) => client.showTo([userId]),
  };
}

/** Runs the auto-hide daemon until the process receives SIGINT or SIGTERM. */
export async function watch(token: string, config: Config): Promise<void> {
  const dryRun = !config.live;
  const client = new FriendsClient(token);
  const store = new HiddenStore(dryRun ? config.dryRunStateFile : config.stateFile);
  const notify = config.telegram && createTelegramNotifier(config.telegram, { dryRun });

  if (dryRun) log('[dry-run] "live" is not true in config.json - nothing is changed in 2GIS');
  log(
    notify
      ? '[telegram] notifications on'
      : '[telegram] off (set telegram.botToken and telegram.chatId)',
  );

  const me = await authenticate(client);
  log(`[auth] ${me.display_name ?? me.name ?? 'ok'}`);

  const hider = new AutoHider({
    ...config,
    ...(dryRun ? dryRunActions() : liveActions(client)),
    ignore: me.public_user_id ? [...config.ignore, me.public_user_id] : config.ignore,
    store,
    notify,
    log,
  });
  const logError = (error: unknown): void => {
    log(`[error] ${errorMessage(error)}`);
  };

  const feed = new FriendsFeed(token);
  feed.on('open', () => {
    log('[ws] connected');
  });
  feed.on('close', (code) => {
    log(`[ws] closed ${code}`);
  });
  feed.on('error', (error) => {
    log(`[ws] error ${error.message}`);
  });
  feed.on('settings', (settings) => {
    hider.onSettings(settings);
  });
  feed.on('profiles', (profiles) => {
    hider.onProfiles(profiles);
  });
  feed.on('removed', (userId) => {
    hider.onRemoved(userId);
  });
  feed.on('state', (state) => {
    hider.onState(state).catch(logError);
  });
  feed.start();

  const timer = setInterval(() => {
    hider.tick().catch(logError);
  }, TICK_INTERVAL_MS);

  const stop = async (): Promise<void> => {
    clearInterval(timer);
    feed.stop();
    // Exiting between the request and the state write would lose track of a hidden friend.
    await hider.idle();
    log('stopped');
    process.exit(0);
  };
  // `once`: a second signal falls back to the default behaviour and kills the process at once.
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
