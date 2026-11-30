import type { Messenger } from './reminder.service.js';

/** Sends messages to one Telegram chat through the Bot API. */
export class TelegramClient implements Messenger {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(text: string): Promise<void> {
    const response = await this.fetchFn(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: this.chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      // Telegram's description says what was wrong (a chat not found, a revoked token); the URL, with the token, stays out.
      const description = await response
        .json()
        .then((body: { description?: string }) => body.description)
        .catch(() => undefined);
      throw new Error(`Telegram sendMessage failed with ${response.status}${description ? `: ${description}` : ''}`);
    }
  }
}
