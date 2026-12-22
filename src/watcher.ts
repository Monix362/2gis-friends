import { DEFAULT_RULES, type WatchRules } from './config.js';
import {
  DEFAULT_MARKER_SETTINGS,
  isNoConnection,
  type FriendState,
  type MarkerSettings,
} from './connection.js';
import type { FriendProfile } from './feed.js';
import type { HiddenEntry, HiddenStore } from './store.js';
import { DAY, errorMessage, MINUTE, SECOND, toIso, type Log } from './utils.js';

type Action = 'hide' | 'show';

export type WatcherEvent = { userId: string; name: string } & (
  | { type: 'hidden'; offlineSince: number; until: number }
  | { type: 'returning'; showAt: number; delayMs: number }
  | { type: 'return-cancelled' }
  | { type: 'shown'; hiddenSince: number; reason: 'expired' | 'back-online' }
  | { type: 'error'; action: Action; error: string }
);

export type Notify = (event: WatcherEvent) => Promise<void>;

export type HideResult = 'hidden' | 'already-hidden';

export interface AutoHiderOptions extends Partial<WatchRules> {
  store: HiddenStore;
  hide: (userId: string, until: number) => Promise<HideResult>;
  show: (userId: string) => Promise<void>;
  notify?: Notify | undefined;
  log?: Log;
  now?: () => number;
}

/**
 * Hides my location from friends who lost connection and shows it again once they are back.
 *
 * Feed events only update in-memory state; every decision is made in `tick`, which never runs
 * concurrently with itself.
 */
export class AutoHider {
  readonly #store: HiddenStore;
  readonly #hide: AutoHiderOptions['hide'];
  readonly #show: AutoHiderOptions['show'];
  readonly #sendNotification: Notify | undefined;
  readonly #log: Log;
  readonly #now: () => number;

  readonly #graceMs: number;
  readonly #maxLastSeenMs: number;
  readonly #hideMs: number;
  readonly #returnDelayMs: number;
  readonly #showOnReturn: boolean;
  readonly #ignore: ReadonlySet<string>;

  #markerSettings: MarkerSettings = DEFAULT_MARKER_SETTINGS;
  readonly #names = new Map<string, string>();
  readonly #states = new Map<string, FriendState>();
  readonly #offlineSince = new Map<string, number>();
  readonly #onlineSince = new Map<string, number>();
  readonly #pendingReturns = new Set<string>();
  /** `userId:action` pairs that keep failing, to notify only once per failure streak. */
  readonly #failing = new Set<string>();

  #lastRun: Promise<void> = Promise.resolve();
  #queuedRun: Promise<void> | undefined;

  constructor(options: AutoHiderOptions) {
    const rules = { ...DEFAULT_RULES, ...options };
    this.#store = options.store;
    this.#hide = options.hide;
    this.#show = options.show;
    this.#sendNotification = options.notify;
    this.#log = options.log ?? console.log;
    this.#now = options.now ?? Date.now;

    this.#graceMs = rules.graceSeconds * SECOND;
    this.#maxLastSeenMs = rules.maxLastSeenMinutes * MINUTE;
    this.#hideMs = rules.hideDays * DAY;
    this.#returnDelayMs = rules.returnDelaySeconds * SECOND;
    this.#showOnReturn = rules.showOnReturn;
    this.#ignore = new Set(rules.ignore);
  }

  /** When the friend lost connection, or `undefined` if they are online or unknown. */
  offlineSince(userId: string): number | undefined {
    return this.#offlineSince.get(userId);
  }

  onSettings(settings: Partial<MarkerSettings>): void {
    this.#markerSettings = { ...DEFAULT_MARKER_SETTINGS, ...settings };
  }

  onProfiles(profiles: readonly FriendProfile[]): void {
    for (const { id, name } of profiles) this.#names.set(id, name ?? id);
  }

  onRemoved(userId: string): void {
    this.#states.delete(userId);
    this.#offlineSince.delete(userId);
    this.#onlineSince.delete(userId);
    this.#pendingReturns.delete(userId);
  }

  async onState(update: FriendState): Promise<void> {
    if (this.#ignore.has(update.id)) return;
    // Updates may be partial, e.g. carry only the battery level.
    const previous = this.#states.get(update.id);
    const state = { ...previous, ...update };
    const movement = update.movement ?? previous?.movement;
    if (movement) state.movement = movement;
    this.#states.set(update.id, state);
    this.#updateConnection(state);
    await this.tick();
  }

  /** Applies all due actions. Calls made while a run is waiting to start share that run. */
  tick(): Promise<void> {
    if (!this.#queuedRun) {
      this.#queuedRun = this.#lastRun.then(() => {
        this.#queuedRun = undefined;
        return this.#run();
      });
      this.#lastRun = this.#queuedRun.catch(() => undefined);
    }
    return this.#queuedRun;
  }

  /** Resolves when no action is in progress. */
  idle(): Promise<void> {
    return this.#lastRun;
  }

  #name(userId: string): string {
    return this.#names.get(userId) ?? userId.slice(0, 8);
  }

  #updateConnection(state: FriendState): void {
    const { id } = state;
    const now = this.#now();
    const offline = isNoConnection(state, {
      now,
      markerSettings: this.#markerSettings,
      maxLastSeenMs: this.#maxLastSeenMs,
    });

    if (!offline) {
      if (!this.#onlineSince.has(id)) this.#onlineSince.set(id, now);
      if (this.#offlineSince.delete(id)) this.#log(`[back-online] ${this.#name(id)}`);
      return;
    }
    this.#onlineSince.delete(id);
    if (this.#offlineSince.has(id)) return;
    const since = state.lastSeen && state.lastSeen < now ? state.lastSeen : now;
    this.#offlineSince.set(id, since);
    this.#log(`[no-connection] ${this.#name(id)} since ${toIso(since)}`);
  }

  async #run(): Promise<void> {
    // A friend can go stale without any message, just because time has passed.
    for (const [userId, state] of this.#states) {
      if (!this.#offlineSince.has(userId)) this.#updateConnection(state);
    }
    for (const [userId, since] of this.#offlineSince) {
      if (this.#store.has(userId) || this.#now() - since < this.#graceMs) continue;
      await this.#attempt(userId, 'hide', () => this.#hideFriend(userId, since));
    }
    for (const [userId, entry] of this.#store.entries()) {
      await this.#reviewHidden(userId, entry);
    }
  }

  async #hideFriend(userId: string, offlineSince: number): Promise<void> {
    const name = this.#name(userId);
    const since = this.#now();
    const until = since + this.#hideMs;

    if ((await this.#hide(userId, until)) === 'already-hidden') {
      this.#store.set(userId, { name, since, until, manual: true });
      this.#log(`[skip] ${name} already hidden manually - leaving as is`);
      return;
    }
    this.#store.set(userId, { name, since, until });
    this.#log(`[hide] ${name} until ${toIso(until)}`);
    await this.#notify({ type: 'hidden', userId, name, offlineSince, until });
  }

  async #reviewHidden(userId: string, entry: HiddenEntry): Promise<void> {
    const now = this.#now();
    if (now >= entry.until) {
      this.#pendingReturns.delete(userId);
      if (entry.manual) this.#store.delete(userId);
      // The server restores visibility by itself, so there is nothing to request.
      else await this.#finishHiding(userId, entry, 'expired');
      return;
    }
    if (entry.manual || !this.#showOnReturn) return;

    if (!this.#states.has(userId) || this.#offlineSince.has(userId)) {
      if (this.#pendingReturns.delete(userId)) {
        this.#log(`[return-cancelled] ${entry.name} offline again`);
        await this.#notify({ type: 'return-cancelled', userId, name: entry.name });
      }
      return;
    }

    const showAt = (this.#onlineSince.get(userId) ?? now) + this.#returnDelayMs;
    if (now >= showAt) {
      this.#pendingReturns.delete(userId);
      await this.#attempt(userId, 'show', async () => {
        await this.#show(userId);
        await this.#finishHiding(userId, entry, 'back-online');
      });
    } else if (!this.#pendingReturns.has(userId)) {
      this.#pendingReturns.add(userId);
      this.#log(`[return-pending] ${entry.name}: show at ${toIso(showAt)}`);
      const delayMs = this.#returnDelayMs;
      await this.#notify({ type: 'returning', userId, name: entry.name, showAt, delayMs });
    }
  }

  async #finishHiding(
    userId: string,
    { name, since }: HiddenEntry,
    reason: 'expired' | 'back-online',
  ): Promise<void> {
    this.#store.delete(userId);
    // If the friend is still offline, the next run detects it anew and hides again.
    this.#offlineSince.delete(userId);
    this.#log(`[show] ${name} (${reason})`);
    await this.#notify({ type: 'shown', userId, name, hiddenSince: since, reason });
  }

  /** Runs an action; a failed one is retried on the next run because its state is unchanged. */
  async #attempt(userId: string, action: Action, perform: () => Promise<void>): Promise<void> {
    const key = `${userId}:${action}`;
    try {
      await perform();
      this.#failing.delete(key);
    } catch (error) {
      const name = this.#name(userId);
      const message = errorMessage(error);
      this.#log(`[error] ${action} ${name}: ${message}`);
      if (this.#failing.has(key)) return;
      this.#failing.add(key);
      await this.#notify({ type: 'error', userId, name, action, error: message });
    }
  }

  async #notify(event: WatcherEvent): Promise<void> {
    try {
      await this.#sendNotification?.(event);
    } catch (error) {
      this.#log(`[notify-error] ${errorMessage(error)}`);
    }
  }
}
