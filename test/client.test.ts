import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { FriendsClient, TwoGisError } from '../src/client.js';
import { HOUR } from '../src/utils.js';

interface RecordedRequest {
  method: string | undefined;
  url: URL;
  headers: Headers;
  body: unknown;
}

/** Replaces `fetch` with canned responses and records the requests. */
function mockFetch(t: TestContext, ...responses: Response[]): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  t.mock.method(globalThis, 'fetch', (url: URL, init: RequestInit) => {
    requests.push({
      method: init.method,
      url,
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const response = responses.shift();
    return response ? Promise.resolve(response) : Promise.reject(new Error('unexpected request'));
  });
  return requests;
}

test('lists follow next_page_token', async (t) => {
  const requests = mockFetch(
    t,
    Response.json({ items: [1], next_page_token: 'p2' }),
    Response.json({ items: [2] }),
  );
  const pages = await new FriendsClient('secret').subscribers();
  assert.equal(pages.length, 2);
  assert.deepEqual(
    requests.map(({ url }) => url.searchParams.get('next_page_token')),
    [null, 'p2'],
  );
  assert.equal(requests[0]?.headers.get('authorization'), 'Bearer secret');
});

test('hideFrom sends the interval in minutes', async (t) => {
  const requests = mockFetch(t, new Response(''));
  await new FriendsClient('secret').hideFrom(['a', 'b'], 2 * HOUR);
  assert.equal(requests[0]?.method, 'POST');
  assert.match(requests[0].url.pathname, /visibility\/off$/);
  assert.deepEqual(requests[0].body, [
    { public_user_id: 'a', interval: 120 },
    { public_user_id: 'b', interval: 120 },
  ]);
});

test('showTo and unsubscribe send the user IDs', async (t) => {
  const requests = mockFetch(t, new Response(''), new Response(''));
  const client = new FriendsClient('secret');
  await client.showTo(['a']);
  await client.unsubscribe(['a', 'b']);
  assert.deepEqual(requests[0]?.body, { public_user_ids: ['a'] });
  assert.equal(requests[1]?.method, 'DELETE');
  assert.equal(requests[1].url.searchParams.get('user_ids'), 'a,b');
});

test('visibilityOf treats 404 as visible and rethrows other errors', async (t) => {
  mockFetch(t, new Response('', { status: 404 }), new Response('', { status: 500 }));
  const client = new FriendsClient('secret');
  assert.equal(await client.visibilityOf('a'), null);
  await assert.rejects(client.visibilityOf('a'), { name: 'TwoGisError', status: 500 });
});

test('errors never contain the token', async (t) => {
  const requests = mockFetch(t, new Response('denied', { status: 401 }));
  await assert.rejects(new FriendsClient('secret').me(), (error) => {
    assert.ok(error instanceof TwoGisError);
    assert.equal(error.status, 401);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  assert.equal(requests[0]?.url.searchParams.get('access_token'), 'secret');
});
