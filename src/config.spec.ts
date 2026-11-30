import { describe, expect, it } from 'vitest';
import { envSchema } from './config.js';

const required = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  MCP_RESOURCE: 'http://localhost:3000/mcp',
  OIDC_ISSUER: 'http://localhost:3001',
  OIDC_JWKS_URL: 'http://localhost:3001/jwks.json',
};

describe('envSchema', () => {
  it('reads the empty Telegram lines .env.example leaves as unset, so reminders are off and the server still starts', () => {
    const env = envSchema.parse({ ...required, TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' });

    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(env.TELEGRAM_CHAT_ID).toBeUndefined();
  });

  it('keeps Telegram values that are set', () => {
    const env = envSchema.parse({ ...required, TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '42' });

    expect(env).toMatchObject({ TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '42' });
  });
});
