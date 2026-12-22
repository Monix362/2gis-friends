import { MINUTE } from './utils.js';

export interface FriendState {
  id: string;
  lastSeen?: number;
  staleTime?: number;
  movement?: { status?: string };
  location?: { lat: number; lon: number };
}

export interface MarkerSettings {
  movingLivenessTimeout: number;
  stoppedLivenessTimeout: number;
}

/** Defaults of the 2GIS web client, used until the server sends its own settings. */
export const DEFAULT_MARKER_SETTINGS: Readonly<MarkerSettings> = {
  movingLivenessTimeout: 32 * MINUTE,
  stoppedLivenessTimeout: 72 * MINUTE,
};

export interface ConnectionRules {
  now: number;
  markerSettings?: Readonly<MarkerSettings>;
  /** Location updates older than this mean "no connection"; `0` disables the check. */
  maxLastSeenMs?: number;
}

/** Moment after which the 2GIS web client considers the friend's marker stale. */
export function computeStaleTime(
  state: Omit<FriendState, 'id'>,
  settings: Readonly<MarkerSettings> = DEFAULT_MARKER_SETTINGS,
): number | undefined {
  if (!state.lastSeen) return undefined;
  switch (state.movement?.status) {
    case 'moving':
      return state.lastSeen + settings.movingLivenessTimeout;
    case 'stopped':
      return state.lastSeen + settings.stoppedLivenessTimeout;
    default:
      return undefined;
  }
}

/** Mirrors the "Нет связи" rule of the web client, plus the optional `maxLastSeenMs` limit. */
export function isNoConnection(
  state: Omit<FriendState, 'id'> | undefined,
  { now, markerSettings, maxLastSeenMs = 0 }: ConnectionRules,
): boolean {
  if (!state) return true;
  if (state.movement?.status === 'noGeo') return true;
  if (maxLastSeenMs > 0 && state.lastSeen && now - state.lastSeen > maxLastSeenMs) return true;
  const staleTime = state.staleTime ?? computeStaleTime(state, markerSettings);
  return staleTime ? now > staleTime : false;
}
