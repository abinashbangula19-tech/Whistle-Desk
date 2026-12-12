import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  state: {
    properties: [] as Array<Record<string, unknown>>,
    visits: [] as Array<Record<string, unknown>>,
    conversations: [] as Array<Record<string, unknown>>,
    accountRow: {
      service_pincodes: ['769004'],
      working_hours: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        windows: ['10:00-12:00', '15:00-17:00'],
        max_jobs_per_window: 3,
      },
    } as Record<string, unknown>,
    queries: [] as Array<{ table: string; eqs: Array<[string, unknown]> }>,
  },
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    getCurrentAccount: h.getCurrentAccount,
  };
});

function makeSupabase() {
  return {
    from(table: string) {
      const eqs: Array<[string, unknown]> = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        order: () => chain,
        limit: () => {
          h.state.queries.push({ table, eqs });
          if (table === 'catalog') {
            return Promise.resolve({ data: h.state.properties, error: null });
          }
          if (table === 'service_jobs') {
            return Promise.resolve({ data: h.state.visits, error: null });
          }
          if (table === 'conversations') {
            return Promise.resolve({ data: h.state.conversations, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        maybeSingle: () => {
          h.state.queries.push({ table, eqs });
          return Promise.resolve({ data: h.state.accountRow, error: null });
        },
      };
      return chain;
    },
  };
}

import { UnauthorizedError } from '@/lib/auth/account';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const ORIGINAL_OPENROUTER_KEY = process.env.OPENROUTER_API_KEY;

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitForTests();
  process.env.OPENROUTER_API_KEY = 'sk-or-test-key';
  h.state.queries = [];
  h.state.properties = [
    {
      id: 'prop-1',
      name: 'Kalinga Enclave 3BHK — Civil Township',
      bhk: '3BHK',
      budget_inr: 6850000,
      locality: 'Civil Township',
      listing_type: 'buy',
      property_type: 'apartment',
      area_sqft: 1540,
      rera_id: 'RP/27/2025/01142',
    },
  ];
  h.state.visits = [
    {
      id: 'visit-1',
      lead_temperature: 'hot',
      visit_status: 'shortlisted',
      contact: { id: 'c-1', name: 'Aarav', phone: '+919876543210' },
    },
  ];
  h.state.conversations = [];
  h.getCurrentAccount.mockResolvedValue({
    supabase: makeSupabase(),
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'agent',
    account: { id: 'acc-1', name: 'Rourkela Prime' },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_OPENROUTER_KEY === undefined) {
    delete process.env.OPENROUTER_API_KEY;
  } else {
    process.env.OPENROUTER_API_KEY = ORIGINAL_OPENROUTER_KEY;
  }
});

function postCopilot(body: unknown) {
  return POST(
    new Request('https://x.test/api/copilot/openui', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/copilot/openui', () => {
  it('returns 401 when unauthenticated and 400 when prompt is missing', async () => {
    h.getCurrentAccount.mockRejectedValueOnce(new UnauthorizedError());
    const unauth = await postCopilot({ prompt: 'Compare 3BHKs' });
    expect(unauth.status).toBe(401);

    const bad = await postCopilot({ prompt: '   ' });
    expect(bad.status).toBe(400);
  });

  it('returns 503 COPILOT_UNCONFIGURED when OPENROUTER_API_KEY is missing', async () => {
    delete process.env.OPENROUTER_API_KEY;
    const res = await postCopilot({ prompt: 'Compare 3BHKs' });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('COPILOT_UNCONFIGURED');
    expect(body.error).toContain('OPENROUTER_API_KEY');
  });

  it('scopes all DB queries to accountId, sends grounded prompt to OpenRouter, and streams SSE deltas', async () => {
    const encoder = new TextEncoder();
    const sseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"root = CopilotSection(\\"3BHKs\\", "}}]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"\\"Summary\\", [])"}}]}\n\n',
          ),
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(sseStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await postCopilot({
      prompt: 'Compare our 3BHK properties by price and ₹/sq.ft',
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    // Verify strict tenant scoping across all 4 tables
    expect(
      h.state.queries.find((q) => q.table === 'catalog')?.eqs,
    ).toContainEqual(['account_id', 'acc-1']);
    expect(
      h.state.queries.find((q) => q.table === 'service_jobs')?.eqs,
    ).toContainEqual(['account_id', 'acc-1']);
    expect(
      h.state.queries.find((q) => q.table === 'conversations')?.eqs,
    ).toContainEqual(['account_id', 'acc-1']);
    expect(
      h.state.queries.find((q) => q.table === 'accounts')?.eqs,
    ).toContainEqual(['id', 'acc-1']);

    // Verify OpenRouter payload
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer sk-or-test-key',
    );
    const sentBody = JSON.parse(String(init.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(sentBody.model).toBe('xiaomi/mimo-v2.6-flash-mopd');
    expect(sentBody.messages[0].content).toContain('Kalinga Enclave 3BHK');
    expect(sentBody.messages[0].content).toContain('RP/27/2025/01142');

    const text = await res.text();
    expect(text).toContain('root = CopilotSection');
    expect(text).toContain('[DONE]');
  });

  it('supports JSON fallback and maps upstream non-2xx errors to 502', async () => {
    const fetchJson = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'root = CopilotSection("Ok", "Done", [])',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchJson);

    const okRes = await postCopilot({ prompt: 'Show hot leads' });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      openui: 'root = CopilotSection("Ok", "Done", [])',
    });

    const fetchErr = vi
      .fn()
      .mockResolvedValue(new Response('rate limit', { status: 429 }));
    vi.stubGlobal('fetch', fetchErr);

    const errRes = await postCopilot({ prompt: 'Show hot leads' });
    expect(errRes.status).toBe(502);
    expect((await errRes.json()).code).toBe('COPILOT_UPSTREAM_ERROR');
  });
});
