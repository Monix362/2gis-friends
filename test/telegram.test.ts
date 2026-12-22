import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTelegramNotifier, formatEvent } from '../src/telegram.js';

const friend = { userId: 'a', name: '<Петя & Ко>' };

test('names and errors are HTML-escaped', () => {
  const text = formatEvent({ ...friend, type: 'error', action: 'hide', error: '<html>' });
  assert.match(text, /&lt;Петя &amp; Ко&gt;/);
  assert.match(text, /<code>&lt;html&gt;<\/code>/);
});

test('dry-run messages are marked', () => {
  const event = { ...friend, type: 'return-cancelled' } as const;
  assert.match(formatEvent(event, { dryRun: true }), /тестовый режим/);
  assert.doesNotMatch(formatEvent(event), /тестовый режим/);
});

test('notifier posts to the chat and rejects on failure', async (t) => {
  const bodies: unknown[] = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return Promise.resolve(new Response('', { status }));
  });
  const notify = createTelegramNotifier({ botToken: 'secret', chatId: '42' });
  await notify({ ...friend, type: 'return-cancelled' });
  assert.equal((bodies[0] as { chat_id: string }).chat_id, '42');
  status = 403;
  await assert.rejects(notify({ ...friend, type: 'return-cancelled' }), /telegram HTTP 403/);
});
