import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HiddenStore } from '../src/store.js';

function temporaryFile(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '2gis-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
  });
  return path.join(dir, 'state.json');
}

test('entries survive a restart', (t) => {
  const file = temporaryFile(t);
  const entry = { name: 'A', since: 1, until: 2 };
  const store = new HiddenStore(file);
  store.set('a', entry);
  store.set('b', { ...entry, manual: true });
  assert.deepEqual(new HiddenStore(file).entries(), [
    ['a', entry],
    ['b', { ...entry, manual: true }],
  ]);
  store.delete('a');
  assert.equal(new HiddenStore(file).has('a'), false);
});

test('a corrupted file is reported instead of being discarded', (t) => {
  const file = temporaryFile(t);
  for (const content of ['{ "hidden": {', '[]', '{ "hidden": { "a": {} } }']) {
    fs.writeFileSync(file, content);
    assert.throws(() => new HiddenStore(file), /state file/);
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
});
