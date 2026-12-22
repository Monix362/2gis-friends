import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { ORIGIN } from './client.js';
import type { FriendState, MarkerSettings } from './connection.js';
import { isRecord, MINUTE, SECOND } from './utils.js';

const FEED_URL = 'wss://zond.api.2gis.ru/api/1.1/user/ws';
const APP_VERSION = '6.31.0';

const IDLE_TIMEOUT_MS = 5 * MINUTE;
const MIN_RECONNECT_DELAY_MS = 5 * SECOND;
const MAX_RECONNECT_DELAY_MS = MINUTE;

export interface FriendProfile {
  id: string;
  name?: string;
}

export interface FeedEvents {
  open: [];
  close: [code: number];
  error: [error: Error];
  settings: [settings: Partial<MarkerSettings>];
  profiles: [profiles: FriendProfile[]];
  state: [state: FriendState];
  removed: [userId: string];
}

function hasId(value: unknown): value is { id: string } {
  return isRecord(value) && typeof value.id === 'string' && value.id !== '';
}

function listWithIds(value: unknown): { id: string }[] {
  return Array.isArray(value) ? value.filter(hasId) : [];
}

/** Live "friends on map" feed. Reconnects with exponential backoff until stopped. */
export class FriendsFeed extends EventEmitter<FeedEvents> {
  readonly #token: string;
  #socket: WebSocket | undefined;
  #stopped = false;
  #reconnectDelay = MIN_RECONNECT_DELAY_MS;
  #reconnectTimer: NodeJS.Timeout | undefined;
  #idleTimer: NodeJS.Timeout | undefined;

  constructor(token: string) {
    super();
    this.#token = token;
  }

  start(): void {
    this.#stopped = false;
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#idleTimer);
    clearTimeout(this.#reconnectTimer);
    this.#socket?.close();
  }

  /** Parses a raw feed message and emits the matching events; malformed messages are ignored. */
  handleMessage(raw: string): void {
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(message)) return;

    const { type, payload } = message;
    switch (type) {
      case 'initialState':
        if (!isRecord(payload)) return;
        if (isRecord(payload.markerSettings)) this.emit('settings', payload.markerSettings);
        this.emit('profiles', listWithIds(payload.profiles));
        this.#emitStates(payload.states);
        break;
      case 'friendState':
        this.#emitStates(Array.isArray(payload) ? payload : [payload]);
        break;
      case 'profile':
        this.emit('profiles', listWithIds([payload]));
        break;
      case 'friendRemoved':
        if (hasId(payload)) this.emit('removed', payload.id);
        break;
      default:
    }
  }

  #emitStates(states: unknown): void {
    for (const state of listWithIds(states)) this.emit('state', state);
  }

  #connect(): void {
    const url = new URL(FEED_URL);
    url.searchParams.set('appVersion', APP_VERSION);
    url.searchParams.set('channels', 'markers,sharing,routes');
    url.searchParams.set('token', this.#token);

    const socket = new WebSocket(url, { headers: { Origin: ORIGIN } });
    this.#socket = socket;

    socket.on('open', () => {
      this.#reconnectDelay = MIN_RECONNECT_DELAY_MS;
      this.#restartIdleTimer(socket);
      this.emit('open');
    });
    socket.on('message', (data: Buffer) => {
      this.#restartIdleTimer(socket);
      this.handleMessage(data.toString());
    });
    socket.on('error', (error) => {
      this.emit('error', error);
    });
    socket.on('close', (code) => {
      clearTimeout(this.#idleTimer);
      this.emit('close', code);
      if (!this.#stopped) this.#scheduleReconnect();
    });
  }

  #scheduleReconnect(): void {
    this.#reconnectTimer = setTimeout(() => {
      this.#connect();
    }, this.#reconnectDelay);
    this.#reconnectDelay = Math.min(this.#reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
  }

  /** A silent connection is assumed dead; terminating it triggers a reconnect. */
  #restartIdleTimer(socket: WebSocket): void {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      socket.terminate();
    }, IDLE_TIMEOUT_MS);
  }
}
