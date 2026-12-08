import { describe, it, expect, afterEach } from 'vitest';
import {
  generateWebhookSecret,
  serializeWebhookEndpoint,
  checkWebhookUrl,
  WEBHOOK_SECRET_PREFIX,
} from './endpoints';

const PREV_ALLOWED = process.env.WEBHOOK_ALLOWED_PRIVATE_HOSTS;

afterEach(() => {
  if (PREV_ALLOWED === undefined) {
    delete process.env.WEBHOOK_ALLOWED_PRIVATE_HOSTS;
  } else {
    process.env.WEBHOOK_ALLOWED_PRIVATE_HOSTS = PREV_ALLOWED;
  }
});

describe('generateWebhookSecret', () => {
  it('is prefixed and high-entropy, and unique per call', () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a.startsWith(WEBHOOK_SECRET_PREFIX)).toBe(true);
    expect(a.length).toBeGreaterThan(WEBHOOK_SECRET_PREFIX.length + 20);
    expect(a).not.toBe(b);
  });
});

describe('serializeWebhookEndpoint', () => {
  it('projects public fields and never leaks the secret', () => {
    const out = serializeWebhookEndpoint({
      id: 'w1',
      account_id: 'acct',
      created_by: 'u1',
      url: 'https://example.com/hook',
      secret: 'encrypted-blob',
      events: ['message.received'],
      is_active: true,
      last_delivery_at: null,
      failure_count: 0,
      created_at: '2026-01-01T00:00:00Z',
    });
    expect(out).not.toHaveProperty('secret');
    expect(out).not.toHaveProperty('account_id');
    expect(out).toEqual({
      id: 'w1',
      url: 'https://example.com/hook',
      events: ['message.received'],
      is_active: true,
      last_delivery_at: null,
      failure_count: 0,
      created_at: '2026-01-01T00:00:00Z',
    });
  });
});

describe('checkWebhookUrl', () => {
  it('accepts https and normalizes', () => {
    expect(checkWebhookUrl('  https://example.com/hook  ')).toEqual({
      ok: true,
      url: 'https://example.com/hook',
    });
  });

  it('rejects http, non-URLs, and non-strings', () => {
    expect(checkWebhookUrl('http://example.com/hook').ok).toBe(false);
    expect(checkWebhookUrl('not a url').ok).toBe(false);
    expect(checkWebhookUrl(123).ok).toBe(false);
  });

  it('rejects URLs with embedded credentials with a specific message', () => {
    for (const url of [
      'https://user:pass@example.com/hook',
      'https://user@example.com/hook',
      'https://:secret@example.com/hook',
    ]) {
      const result = checkWebhookUrl(url);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(/username or password/);
    }
  });

  it('allows http only for hosts explicitly listed in WEBHOOK_ALLOWED_PRIVATE_HOSTS and blocks cloud metadata', () => {
    delete process.env.WEBHOOK_ALLOWED_PRIVATE_HOSTS;
    expect(checkWebhookUrl('http://127.0.0.1:5678/webhook/abc').ok).toBe(false);

    process.env.WEBHOOK_ALLOWED_PRIVATE_HOSTS = '127.0.0.1, n8n, 169.254.169.254, metadata.google.internal';
    expect(checkWebhookUrl('http://127.0.0.1:5678/webhook/abc')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:5678/webhook/abc',
    });
    expect(checkWebhookUrl('http://n8n:5678/webhook/abc')).toEqual({
      ok: true,
      url: 'http://n8n:5678/webhook/abc',
    });
    expect(checkWebhookUrl('http://192.168.1.50:5678/webhook/abc').ok).toBe(false);
    expect(checkWebhookUrl('http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(checkWebhookUrl('https://metadata.google.internal/computeMetadata/v1').ok).toBe(false);
  });
});
