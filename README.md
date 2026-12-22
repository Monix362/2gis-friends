# 2gis-friends

**English** | [Русский](README.ru.md)

Unofficial command-line client for 2GIS friends with an auto-hide watcher, written in TypeScript.

The watcher follows the live "friends on map" feed. When a friend goes offline ("Нет связи") or turns off their location, it hides your location from that friend. Once the friend is back, your location becomes visible to them again.

> [!WARNING]
> This project relies on undocumented 2GIS endpoints, which may change or stop working at any time. It is not affiliated with 2GIS. Use it with your own account and at your own risk.

## How it works

1. A friend counts as offline when they share no location, when 2GIS marks their position as stale, or when their last update is older than `maxLastSeenMinutes`.
2. After `graceSeconds` offline, your location is hidden from them for `hideDays`. 2GIS lifts the restriction by itself when that period ends; if the friend is still offline, they are hidden again.
3. When the friend is back and stays online for `returnDelaySeconds`, your location is shown again. Going offline in between cancels this.

Friends you have hidden manually are left alone. Actions can be reported to Telegram (messages are in Russian).

## Getting started

Requires Node.js 20.19 or newer.

```sh
npm install
npm run build
cp config.example.json config.json
```

Put your 2GIS access token into `config.json`, then check it and see what the watcher would do:

```sh
node dist/cli.js me
node dist/cli.js watch
```

The watcher starts in **dry-run mode**: it only logs its decisions. Set `"live": true` to let it change your visibility.

## Configuration

| Key                                    | Default      | Description                                                            |
| -------------------------------------- | ------------ | ---------------------------------------------------------------------- |
| `token`                                | –            | 2GIS access token                                                      |
| `live`                                 | `false`      | `true` applies changes, `false` only logs them                         |
| `graceSeconds`                         | `60`         | How long a friend must be offline before you are hidden from them      |
| `maxLastSeenMinutes`                   | `30`         | Older location updates count as offline; `0` disables this check       |
| `hideDays`                             | `30`         | Maximum hide duration                                                  |
| `showOnReturn`                         | `true`       | Show your location again when the friend is back                       |
| `returnDelaySeconds`                   | `300`        | How long a friend must stay online before your location is shown again |
| `ignore`                               | `[]`         | User IDs the watcher never touches                                     |
| `stateFile`                            | `state.json` | Where the list of hidden friends is kept                               |
| `telegram.botToken`, `telegram.chatId` | –            | Telegram notifications; both are required to enable them               |

Environment variables:

- `TWOGIS_TOKEN` overrides `token`.
- `TWOGIS_CONFIG` sets a different config file path.

`config.json` holds your credentials. It is listed in `.gitignore`; never commit it.

## Commands

Run as `node dist/cli.js <command>`.

| Command                                                   | Description                                            |
| --------------------------------------------------------- | ------------------------------------------------------ |
| `me`                                                      | Your profile                                           |
| `list`                                                    | Friends and the friend counter                         |
| `subscribers`, `subscriptions`, `recommended`, `counters` | Other friend lists and counters                        |
| `user <id>`                                               | Profile of a user                                      |
| `add <id...>`, `remove <id...>`                           | Add or remove friends                                  |
| `online`                                                  | Snapshot of friends' connection status                 |
| `hide <hours> <id...>`                                    | Hide your location from friends for a number of hours  |
| `show <id...>`                                            | Show your location to friends again                    |
| `visibility <id>`                                         | Your visibility setting for a friend; `null` = visible |
| `watch`                                                   | Run the auto-hide watcher                              |
| `hidden`                                                  | Friends hidden by the watcher and until when           |
| `simulate [minutes] [moving\|stopped\|noGeo]`             | Try your rules on a fake friend, fully offline         |
| `tg-test`                                                 | Send a test Telegram message                           |

`simulate` needs no token and makes no network requests. For example, `simulate 40 moving` shows what happens to a moving friend whose last update was 40 minutes ago.

## Running in the background

With [PM2](https://pm2.keymetrics.io):

```sh
npm run build
pm2 start ecosystem.config.cjs
```

Logs are written to `logs/`.

## Development

```sh
npm run dev -- simulate   # run from source, without building
npm test
npm run typecheck
npm run lint
npm run format
```

| Path                | Purpose                                        |
| ------------------- | ---------------------------------------------- |
| `src/cli.ts`        | Command-line entry point                       |
| `src/commands/`     | Longer commands: `watch`, `online`, `simulate` |
| `src/watcher.ts`    | Decides when to hide and show                  |
| `src/connection.ts` | Rules for treating a friend as offline         |
| `src/client.ts`     | HTTP API client                                |
| `src/feed.ts`       | WebSocket feed with reconnects                 |
| `src/config.ts`     | Config loading and validation                  |
| `src/store.ts`      | Persistent list of hidden friends              |
| `src/telegram.ts`   | Telegram notifications                         |

### Inspecting app traffic

`tools/zond_capture.py` is a [mitmproxy](https://mitmproxy.org) addon that logs 2GIS app traffic to `tools/capture.log`:

```sh
mitmweb --listen-port 8080 -s tools/zond_capture.py
```

Tokens and cookies are masked, but the log still contains **precise coordinates, names, Wi-Fi details and device identifiers**. It is listed in `.gitignore`; do not share it.

## License

[MIT](LICENSE)
