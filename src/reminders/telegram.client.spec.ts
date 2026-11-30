import { describe, expect, it } from 'vitest';
import { TelegramClient } from './telegram.client.js';

const TOKEN = '123456:secret-token';

describe('TelegramClient', () => {
  it('sends the text to the chat with sendMessage', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch;

    await new TelegramClient(TOKEN, '42', fetchFn).send('안녕');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ chat_id: '42', text: '안녕' });
  });

  it('throws when Telegram refuses, without the token in the message', async () => {
    const fetchFn = (async () => new Response('{"ok":false,"description":"Bad Request: chat not found"}', { status: 400 })) as unknown as typeof fetch;

    const error = await new TelegramClient(TOKEN, '42', fetchFn).send('안녕').catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('400');
    expect((error as Error).message).not.toContain('secret-token');
  });
});
