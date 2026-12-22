#!/usr/bin/env node
import { FriendsClient, TwoGisError } from './client.js';
import { printOnline } from './commands/online.js';
import { simulate, SIMULATED_STATUSES } from './commands/simulate.js';
import { watch } from './commands/watch.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { HiddenStore } from './store.js';
import { createTelegramNotifier } from './telegram.js';
import { DAY, HOUR, toIso } from './utils.js';

const USAGE = `2GIS friends (unofficial API)

Usage: 2gis-friends <command>

Account and friends:
  me                       my profile
  list                     friends and the friend counter
  subscribers | subscriptions | recommended | counters
  user <id>                profile of a user
  add <id...>              add friends
  remove <id...>           remove friends
  online                   snapshot of friends' connection status

Location visibility:
  hide <hours> <id...>     hide my location from friends (the server restores it afterwards)
  show <id...>             show my location to friends again
  visibility <id>          my visibility setting for a friend (null = visible)

Auto-hide:
  watch                    run the auto-hide daemon
  hidden                   who is auto-hidden and until when
  simulate [minutes] [moving|stopped|noGeo]
                           offline dry run with a fake friend last updated
                           <minutes> ago (default: 31 stopped)
  tg-test                  send a test Telegram message

The token is read from the TWOGIS_TOKEN variable or "token" in config.json.
`;

/** Wrong invocation or missing settings; reported without a stack trace, exit code 2. */
class UsageError extends Error {}

type Command = (args: string[], config: Config) => Promise<void> | void;

const printJson = (value: unknown): void => {
  console.log(JSON.stringify(value, null, 2));
};

function requireToken({ token }: Config): string {
  if (!token) throw new UsageError('set TWOGIS_TOKEN or "token" in config.json');
  return token;
}

function requireId(args: string[]): string {
  const [id] = args;
  if (!id || args.length > 1) throw new UsageError('expected exactly one user ID');
  return id;
}

function requireIds(args: string[]): string[] {
  if (args.length === 0) throw new UsageError('expected at least one user ID');
  return args;
}

/** Command that calls the API and prints the response as JSON. */
function apiCommand(call: (client: FriendsClient, args: string[]) => Promise<unknown>): Command {
  return async (args, config) => {
    printJson(await call(new FriendsClient(requireToken(config)), args));
  };
}

const COMMANDS: Record<string, Command> = {
  me: apiCommand((client) => client.me()),
  list: apiCommand(async (client) => ({
    counter: await client.friendshipCounter(),
    pages: await client.friendshipList(),
  })),
  subscribers: apiCommand((client) => client.subscribers()),
  subscriptions: apiCommand((client) => client.subscriptions()),
  recommended: apiCommand((client) => client.recommended()),
  counters: apiCommand((client) => client.counters()),
  user: apiCommand((client, args) => client.user(requireId(args))),
  visibility: apiCommand((client, args) => client.visibilityOf(requireId(args))),
  add: apiCommand((client, args) => client.subscribe(requireIds(args))),
  remove: apiCommand((client, args) => client.unsubscribe(requireIds(args))),

  async hide([hoursArg, ...rest], config) {
    const hours = Number(hoursArg);
    if (!Number.isFinite(hours) || hours <= 0) {
      throw new UsageError('expected a positive number of hours');
    }
    const ids = requireIds(rest);
    await new FriendsClient(requireToken(config)).hideFrom(ids, hours * HOUR);
    console.log(`hidden for ${hours}h from: ${ids.join(', ')}`);
  },

  async show(args, config) {
    const ids = requireIds(args);
    await new FriendsClient(requireToken(config)).showTo(ids);
    console.log(`shown to: ${ids.join(', ')}`);
  },

  online: (_args, config) => printOnline(requireToken(config), config),
  watch: (_args, config) => watch(requireToken(config), config),

  hidden(_args, config) {
    const rows = new HiddenStore(config.stateFile)
      .entries()
      .map(([id, { name, until }]) => ({ id, name, until: toIso(until) }));
    console.table(rows);
  },

  async simulate([minutesArg = '31', statusArg = 'stopped'], config) {
    const minutes = Number(minutesArg);
    const status = SIMULATED_STATUSES.find((value) => value === statusArg);
    if (!Number.isFinite(minutes) || minutes < 0 || !status) {
      throw new UsageError('usage: simulate [minutes>=0] [moving|stopped|noGeo]');
    }
    await simulate(config, minutes, status);
  },

  async 'tg-test'(_args, { telegram }) {
    if (!telegram) {
      throw new UsageError('set telegram.botToken and telegram.chatId in config.json');
    }
    const now = Date.now();
    await createTelegramNotifier(telegram, { dryRun: true })({
      type: 'hidden',
      userId: 'test',
      name: 'Тест',
      offlineSince: now - HOUR,
      until: now + 30 * DAY,
    });
    console.log('sent');
  },
};

async function main([name, ...args]: string[]): Promise<void> {
  if (!name || name === '-h' || name === '--help') {
    console.log(USAGE);
    return;
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new UsageError(`unknown command "${name}", see --help`);
  await command(args, loadConfig());
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const expected =
    error instanceof UsageError || error instanceof ConfigError || error instanceof TwoGisError;
  console.error(expected ? error.message : error);
  process.exitCode = error instanceof UsageError || error instanceof ConfigError ? 2 : 1;
});
