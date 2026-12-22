import { isRecord, MINUTE, SECOND } from './utils.js';

const SOCIAL_GRAPH_URL = 'https://social-graph.2gis.com/social-graph';
const AUTH_ME_URL = 'https://api.auth.2gis.com/2.1/users/me';
export const ORIGIN = 'https://2gis.ru';

const REQUEST_TIMEOUT_MS = 15 * SECOND;
const PAGE_SIZE = 50;

export class TwoGisError extends Error {
  override readonly name = 'TwoGisError';

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface UserProfile {
  name?: string;
  display_name?: string;
  public_user_id?: string;
}

export interface Visibility {
  invisible_is_infinity?: boolean;
  /** Unix time in seconds. */
  invisible_end_timestamp?: number;
}

type Method = 'GET' | 'POST' | 'DELETE';

interface RequestOptions {
  token?: string;
  params?: Record<string, string | number | undefined>;
  body?: unknown;
}

async function request(
  method: Method,
  endpoint: string,
  { token, params = {}, body }: RequestOptions,
): Promise<unknown> {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Origin: ORIGIN,
    Referer: `${ORIGIN}/`,
  };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;

  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    // The query string is left out on purpose: it may contain the access token.
    throw new TwoGisError(
      `${method} ${url.origin}${url.pathname} -> HTTP ${response.status}: ${text.slice(0, 300)}`,
      response.status,
    );
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Client for the undocumented 2GIS social graph API. */
export class FriendsClient {
  readonly #token: string;

  constructor(token: string) {
    if (!token) throw new TwoGisError('empty token');
    this.#token = token;
  }

  async me(): Promise<UserProfile> {
    // This endpoint takes the token as a query parameter instead of a header.
    const profile = await request('GET', AUTH_ME_URL, { params: { access_token: this.#token } });
    if (!isRecord(profile)) throw new TwoGisError('unexpected response to the profile request');
    return profile;
  }

  user(id: string): Promise<unknown> {
    return this.#get(`users/${encodeURIComponent(id)}`);
  }

  friendshipList(): Promise<unknown[]> {
    return this.#getPages('users/friendship/list');
  }

  friendshipCounter(): Promise<unknown> {
    return this.#get('users/friendship/counter');
  }

  subscribers(): Promise<unknown[]> {
    return this.#getPages('friends/subscribers');
  }

  subscriptions(): Promise<unknown[]> {
    return this.#getPages('friends/subscriptions');
  }

  recommended(): Promise<unknown[]> {
    return this.#getPages('friends/all');
  }

  counters(): Promise<unknown> {
    return this.#get('friends/counters');
  }

  subscribe(userIds: readonly string[]): Promise<unknown> {
    return this.#send('POST', 'friends', { body: { user_ids: userIds } });
  }

  unsubscribe(userIds: readonly string[]): Promise<unknown> {
    return this.#send('DELETE', 'friends', { params: { user_ids: userIds.join(',') } });
  }

  /** Hides my location from the users; the server restores it after `durationMs`. */
  async hideFrom(userIds: readonly string[], durationMs: number): Promise<void> {
    const interval = Math.max(1, Math.round(durationMs / MINUTE));
    await this.#send('POST', 'users/friendship/visibility/off', {
      body: userIds.map((id) => ({ public_user_id: id, interval })),
    });
  }

  async showTo(userIds: readonly string[]): Promise<void> {
    await this.#send('POST', 'users/friendship/visibility/on', {
      body: { public_user_ids: userIds },
    });
  }

  /** Current hide setting for the user, or `null` when my location is visible to them. */
  async visibilityOf(userId: string): Promise<Visibility | null> {
    try {
      const path = `users/${encodeURIComponent(userId)}/friendship/visibility`;
      const visibility = await this.#get(path);
      if (visibility === null) return null;
      if (!isRecord(visibility)) {
        throw new TwoGisError('unexpected response to the visibility request');
      }
      return visibility;
    } catch (error) {
      if (error instanceof TwoGisError && error.status === 404) return null;
      throw error;
    }
  }

  #get(path: string, params: RequestOptions['params'] = {}): Promise<unknown> {
    return this.#send('GET', path, { params });
  }

  #send(method: Method, path: string, options: Omit<RequestOptions, 'token'>): Promise<unknown> {
    return request(method, `${SOCIAL_GRAPH_URL}/${path}`, { ...options, token: this.#token });
  }

  async #getPages(path: string): Promise<unknown[]> {
    const pages: unknown[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.#get(path, { limit: PAGE_SIZE, next_page_token: pageToken });
      pages.push(page);
      const next = isRecord(page) ? page.next_page_token : undefined;
      pageToken = typeof next === 'string' || typeof next === 'number' ? String(next) : undefined;
    } while (pageToken);
    return pages;
  }
}
