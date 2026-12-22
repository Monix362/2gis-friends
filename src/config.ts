import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TelegramCredentials } from './telegram.js';
import { errorMessage, isFileNotFound, isRecord } from './utils.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface WatchRules {
  graceSeconds: number;
  maxLastSeenMinutes: number;
  hideDays: number;
  showOnReturn: boolean;
  returnDelaySeconds: number;
  ignore: readonly string[];
}

export interface Config extends WatchRules {
  token: string | undefined;
  live: boolean;
  stateFile: string;
  dryRunStateFile: string;
  telegram: TelegramCredentials | undefined;
}

export const DEFAULT_RULES: Readonly<WatchRules> = {
  graceSeconds: 60,
  maxLastSeenMinutes: 30,
  hideDays: 30,
  showOnReturn: true,
  returnDelaySeconds: 300,
  ignore: [],
};

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

function readNumber(source: Record<string, unknown>, key: string, fallback: number): number {
  const value = source[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ConfigError(`config: "${key}" must be a non-negative number`);
  }
  return value;
}

function readBoolean(source: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = source[key] ?? fallback;
  if (typeof value !== 'boolean') throw new ConfigError(`config: "${key}" must be true or false`);
  return value;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key] ?? '';
  if (typeof value !== 'string') throw new ConfigError(`config: "${key}" must be a string`);
  return value || undefined;
}

function readIgnore(source: Record<string, unknown>): string[] {
  const value = source.ignore ?? [];
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) {
    throw new ConfigError('config: "ignore" must be an array of user ID strings');
  }
  return value;
}

function readTelegram(source: Record<string, unknown>): TelegramCredentials | undefined {
  const value = source.telegram ?? {};
  if (!isRecord(value)) throw new ConfigError('config: "telegram" must be an object');
  const botToken = readString(value, 'botToken');
  // Chat IDs are numeric, so accept them unquoted as well.
  const chatId =
    typeof value.chatId === 'number' ? String(value.chatId) : readString(value, 'chatId');
  return botToken && chatId ? { botToken, chatId } : undefined;
}

export function parseConfig(source: unknown, env: NodeJS.ProcessEnv = {}): Config {
  if (!isRecord(source)) throw new ConfigError('config: must be a JSON object');
  return {
    token: env.TWOGIS_TOKEN?.trim() ? env.TWOGIS_TOKEN.trim() : readString(source, 'token'),
    live: readBoolean(source, 'live', false),
    graceSeconds: readNumber(source, 'graceSeconds', DEFAULT_RULES.graceSeconds),
    maxLastSeenMinutes: readNumber(source, 'maxLastSeenMinutes', DEFAULT_RULES.maxLastSeenMinutes),
    hideDays: readNumber(source, 'hideDays', DEFAULT_RULES.hideDays),
    showOnReturn: readBoolean(source, 'showOnReturn', DEFAULT_RULES.showOnReturn),
    returnDelaySeconds: readNumber(source, 'returnDelaySeconds', DEFAULT_RULES.returnDelaySeconds),
    ignore: readIgnore(source),
    stateFile: path.resolve(ROOT, readString(source, 'stateFile') ?? 'state.json'),
    dryRunStateFile: path.resolve(ROOT, 'state.dryrun.json'),
    telegram: readTelegram(source),
  };
}

/** Reads the config file. Only the default file may be missing; a broken one is an error. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const customFile = env.TWOGIS_CONFIG;
  const file = customFile ?? path.join(ROOT, 'config.json');
  let source: unknown;
  try {
    source = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (customFile !== undefined || !isFileNotFound(error)) {
      throw new ConfigError(`cannot read ${file}: ${errorMessage(error)}`);
    }
    source = {};
  }
  return parseConfig(source, env);
}
