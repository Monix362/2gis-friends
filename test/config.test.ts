import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ConfigError, loadConfig, parseConfig } from '../src/config.js';

test('defaults are safe: dry run with the documented rules', () => {
  const config = parseConfig({});
  assert.equal(config.live, false);
  assert.equal(config.token, undefined);
  assert.equal(config.telegram, undefined);
  assert.equal(config.graceSeconds, 60);
  assert.equal(config.maxLastSeenMinutes, 30);
  assert.equal(config.hideDays, 30);
  assert.equal(config.returnDelaySeconds, 300);
  assert.equal(config.showOnReturn, true);
});

test('config.example.json is valid', () => {
  const example = fs.readFileSync(new URL('../config.example.json', import.meta.url), 'utf8');
  assert.equal(parseConfig(JSON.parse(example)).live, false);
});

test('TWOGIS_TOKEN overrides the file, an empty one does not', () => {
  assert.equal(parseConfig({ token: 'file' }, { TWOGIS_TOKEN: 'env' }).token, 'env');
  assert.equal(parseConfig({ token: 'file' }, { TWOGIS_TOKEN: '' }).token, 'file');
});

test('telegram needs both fields and accepts a numeric chat ID', () => {
  assert.equal(parseConfig({ telegram: { botToken: 'b', chatId: '' } }).telegram, undefined);
  assert.deepEqual(parseConfig({ telegram: { botToken: 'b', chatId: -100 } }).telegram, {
    botToken: 'b',
    chatId: '-100',
  });
});

test('invalid values are rejected', () => {
  const invalid = [
    [],
    { live: 'true' },
    { graceSeconds: '60' },
    { hideDays: -1 },
    { ignore: 'a' },
    { ignore: [1] },
    { telegram: 'x' },
  ];
  for (const source of invalid) assert.throws(() => parseConfig(source), ConfigError);
});

test('broken or missing custom config file is an error', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '2gis-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
  });
  const file = path.join(dir, 'config.json');
  assert.throws(() => loadConfig({ TWOGIS_CONFIG: file }), ConfigError);
  fs.writeFileSync(file, '{ "live": true, }');
  assert.throws(() => loadConfig({ TWOGIS_CONFIG: file }), ConfigError);
  fs.writeFileSync(file, '{ "live": true }');
  assert.equal(loadConfig({ TWOGIS_CONFIG: file }).live, true);
});
