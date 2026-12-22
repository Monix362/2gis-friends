import { MINUTE, SECOND } from './utils.js';
import type { Notify, WatcherEvent } from './watcher.js';

export interface TelegramCredentials {
  botToken: string;
  chatId: string;
}

interface FormatOptions {
  dryRun?: boolean;
}

const HTML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

const escapeHtml = (text: string): string =>
  text.replace(/[&<>]/g, (char) => HTML_ENTITIES[char] ?? char);

const formatDate = (timestamp: number): string =>
  new Date(timestamp).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const formatTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function formatEvent(event: WatcherEvent, { dryRun = false }: FormatOptions = {}): string {
  const who = `<b>${escapeHtml(event.name)}</b>`;
  const tag = dryRun ? '\n<i>(тестовый режим: в 2ГИС ничего не изменено)</i>' : '';

  switch (event.type) {
    case 'hidden':
      return (
        `🙈 ${who} скрыл гео / нет связи с ${formatDate(event.offlineSince)}.\n` +
        `Меры: моё гео скрыто от него до <b>${formatDate(event.until)}</b>.${tag}`
      );
    case 'returning':
      return (
        `⏳ ${who} снова на связи. Моё гео вернётся в <b>${formatTime(event.showAt)}</b> ` +
        `(через ${Math.round(event.delayMs / MINUTE)} мин), если он не пропадёт снова.${tag}`
      );
    case 'return-cancelled':
      return `🚫 ${who} снова пропал до возврата гео — моё гео остаётся скрытым.${tag}`;
    case 'shown': {
      const since = formatDate(event.hiddenSince);
      return event.reason === 'back-online'
        ? `👀 ${who} снова на связи — моё гео снова видно (было скрыто с ${since}).${tag}`
        : `👀 ${who}: срок скрытия истёк, моё гео снова видно (скрыто было с ${since}).${tag}`;
    }
    case 'error': {
      const action = event.action === 'hide' ? 'скрыть гео от' : 'вернуть гео для';
      const details = escapeHtml(event.error.slice(0, 500));
      return `⚠️ Не удалось ${action} ${who}: <code>${details}</code>\nПовторяю каждую минуту.`;
    }
  }
}

export function createTelegramNotifier(
  { botToken, chatId }: TelegramCredentials,
  options: FormatOptions = {},
): Notify {
  return async (event) => {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatEvent(event, options),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15 * SECOND),
    });
    if (!response.ok) {
      const details = (await response.text()).slice(0, 200);
      throw new Error(`telegram HTTP ${response.status}: ${details}`);
    }
  };
}
