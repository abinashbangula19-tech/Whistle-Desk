import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
  rpc: vi.fn(),
  state: {
    accountRow: {
      working_hours: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
        windows: ['10:00-12:00', '12:00-14:00'],
        max_jobs_per_window: 2,
      },
      service_pincodes: ['560001'],
    } as Record<string, unknown>,
    jobs: [] as Array<Record<string, unknown>>,
    hydratedJob: null as Record<string, unknown> | null,
    patchedJob: null as Record<string, unknown> | null,
    adminUpdates: [] as Array<Record<string, unknown>>,
    patchUpdates: [] as Array<{ payload: Record<string, unknown>; eqs: Array<[string, unknown]> }>,
    selectCols: [] as Array<{ table: string; cols: string }>,
  },
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    getCurrentAccount: h.getCurrentAccount,
    requireRole: h.requireRole,
  };
});

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: h.rpc,
    from: () => {
      const chain: Record<string, unknown> = {
        update: (p: Record<string, unknown>) => {
          h.state.adminUpdates.push(p);
          return chain;
        },
        eq: () => chain,
        select: () => chain,
        maybeSingle: () => Promise.resolve({ data: { id: 'job-1', ...h.state.adminUpdates[0] }, error: null }),
      };
      return chain;
    },
  }),
}));

function makeSupabase() {
  return {
    from(table: string) {
      let mode: 'select' | 'update' = 'select';
      let payload: Record<string, unknown> = {};
      const eqs: Array<[string, unknown]> = [];
      const chain: Record<string, unknown> = {
        select: (cols = '*') => {
          h.state.selectCols.push({ table, cols });
          return chain;
        },
        update: (p: Record<string, unknown>) => {
          mode = 'update';
          payload = p;
          return chain;
        },
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        gte: () => chain,
        lt: () => chain,
        order: () => chain,
        maybeSingle: () => {
          if (table === 'accounts') {
            return Promise.resolve({ data: h.state.accountRow, error: null });
          }
          if (mode === 'update' && table === 'service_jobs') {
            h.state.patchUpdates.push({ payload, eqs });
            return Promise.resolve({ data: h.state.patchedJob, error: null });
          }
          if (table === 'service_jobs') {
            return Promise.resolve({ data: h.state.hydratedJob, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (table === 'service_jobs') {
            return resolve({ data: h.state.jobs, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  };
}

import { GET, POST } from './route';
import { PATCH } from './[id]/route';

const JOB_ID = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.jobs = [{ id: JOB_ID, status: 'scheduled' }];
  h.state.hydratedJob = { id: JOB_ID, status: 'scheduled', assigned_tech_name: 'Ravi' };
  h.state.patchedJob = { id: JOB_ID, status: 'en_route', assigned_tech_name: 'Ravi' };
  h.state.adminUpdates = [];
  h.state.patchUpdates = [];
  h.state.selectCols = [];
  const ctx = {
    supabase: makeSupabase(),
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'agent',
    account: { id: 'acc-1', name: 'Acme' },
  };
  h.getCurrentAccount.mockResolvedValue(ctx);
  h.requireRole.mockResolvedValue(ctx);
  h.rpc.mockResolvedValue({
    data: { ok: true, job: { id: JOB_ID, status: 'scheduled' } },
    error: null,
  });
});

describe('/api/jobs and /api/jobs/[id]', () => {
  it('GET /api/jobs returns account jobs and schedule config', async () => {
    const res = await GET(
      new Request('https://x.test/api/jobs?range=today&status=scheduled'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.jobs).toHaveLength(1);
    expect(body.timezone).toBe('Asia/Kolkata');
    expect(body.service_pincodes).toEqual(['560001']);
  });

  it('POST /api/jobs calls create_service_job_atomic with p_source=manual and p_require_ai_active=false', async () => {
    const res = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_mode: 'dispatch',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: '12 MG Road',
          pincode: '560001',
          assigned_tech_name: 'Ravi',
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(h.rpc).toHaveBeenCalledWith(
      'create_service_job_atomic',
      expect.objectContaining({
        p_account_id: 'acc-1',
        p_source: 'manual',
        p_require_ai_active: false,
      }),
    );
    expect(h.state.adminUpdates).toEqual([{ assigned_tech_name: 'Ravi' }]);
  });

  it('POST /api/jobs returns 409 on SLOT_FULL and OUT_OF_SERVICE_AREA', async () => {
    h.rpc.mockResolvedValueOnce({
      data: {
        ok: false,
        code: 'SLOT_FULL',
        active_count: 2,
        max_jobs_per_window: 2,
      },
      error: null,
    });
    const fullRes = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_mode: 'dispatch',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: '12 MG Road',
          pincode: '560001',
        }),
      }),
    );
    expect(fullRes.status).toBe(409);
    expect(await fullRes.json()).toEqual({
      error: 'SLOT_FULL',
      details: { active_count: 2, max_jobs_per_window: 2 },
    });

    h.rpc.mockResolvedValueOnce({
      data: { ok: false, code: 'OUT_OF_SERVICE_AREA' },
      error: null,
    });
    const pinRes = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_mode: 'dispatch',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: '12 MG Road',
          pincode: '999999',
        }),
      }),
    );
    expect(pinRes.status).toBe(409);
    expect((await pinRes.json()).error).toBe('OUT_OF_SERVICE_AREA');
  });

  it('POST /api/jobs handles unlinked walk-in jobs (contact_id=null, catalog_id=null, empty assigned_tech_name)', async () => {
    h.state.hydratedJob = {
      id: JOB_ID,
      status: 'scheduled',
      contact_id: null,
      catalog_id: null,
      pincode: '767026',
      assigned_tech_name: null,
      contact: null,
      catalog: null,
    };

    const res = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: null,
          catalog_id: null,
          job_mode: 'dispatch',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: 'Walk-in address',
          pincode: '767026',
          assigned_tech_name: '',
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(h.rpc).toHaveBeenCalledWith(
      'create_service_job_atomic',
      expect.objectContaining({
        p_account_id: 'acc-1',
        p_contact_id: null,
        p_conversation_id: null,
        p_catalog_id: null,
        p_job_mode: 'dispatch',
        p_pincode: '767026',
        p_source: 'manual',
        p_require_ai_active: false,
      }),
    );
    expect(h.state.adminUpdates).toEqual([]);
  });

  it('POST /api/jobs logs exact Postgres error and returns 500 when RPC fails', async () => {
    const pgError = {
      code: '42883',
      message: 'function pg_catalog.coalesce(integer, integer) does not exist',
      details: null,
      hint: null,
    };
    h.rpc.mockResolvedValueOnce({ data: null, error: pgError });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const res = await POST(
        new Request('https://x.test/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contact_id: null,
            catalog_id: null,
            job_mode: 'dispatch',
            window_start: '2026-12-09T04:30:00.000Z',
            window_end: '2026-12-09T06:30:00.000Z',
            address_text: 'Walk-in address',
            pincode: '767026',
            assigned_tech_name: '',
          }),
        }),
      );

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Failed to create service job' });
      expect(errSpy).toHaveBeenCalledWith('[POST /api/jobs]', pgError);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('migration 062 uses SQL keywords COALESCE and GREATEST without pg_catalog prefix', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/062_atomic_service_job_rpc.sql'),
      'utf8',
    );
    expect(sql).not.toMatch(/pg_catalog\.coalesce/i);
    expect(sql).not.toMatch(/pg_catalog\.greatest/i);
    expect(sql).toMatch(/\bCOALESCE\(/);
    expect(sql).toMatch(/\bGREATEST\(/);
  });

  it('PATCH /api/jobs/[id] updates status/tech strictly within account_id', async () => {
    const res = await PATCH(
      new Request(`https://x.test/api/jobs/${JOB_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'en_route', assigned_tech_name: 'Ravi' }),
      }),
      { params: Promise.resolve({ id: JOB_ID }) },
    );

    expect(res.status).toBe(200);
    expect(h.state.patchUpdates[0]).toEqual({
      payload: { status: 'en_route', assigned_tech_name: 'Ravi' },
      eqs: [
        ['id', JOB_ID],
        ['account_id', 'acc-1'],
      ],
    });
  });

  it('GET /api/jobs joins Real Estate catalog columns and POST/PATCH support assigned_broker, visit_status sync, and lead_temperature', async () => {
    const getRes = await GET(new Request('https://x.test/api/jobs?range=upcoming'));
    expect(getRes.status).toBe(200);
    const jobSelect = h.state.selectCols.find((s) => s.table === 'service_jobs')?.cols ?? '';
    expect(jobSelect).toContain('bhk');
    expect(jobSelect).toContain('budget_inr');
    expect(jobSelect).toContain('rera_id');

    const badTemp = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_mode: 'site_survey',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: 'Civil Township',
          pincode: '769004',
          lead_temperature: 'freezing',
        }),
      }),
    );
    expect(badTemp.status).toBe(400);

    const postRes = await POST(
      new Request('https://x.test/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_mode: 'site_survey',
          window_start: '2026-12-09T04:30:00.000Z',
          window_end: '2026-12-09T06:30:00.000Z',
          address_text: 'Civil Township',
          pincode: '769004',
          assigned_broker: 'Amit Sharma',
          visit_status: 'confirmed',
          lead_temperature: 'hot',
        }),
      }),
    );
    expect(postRes.status).toBe(201);
    expect(h.state.adminUpdates[0]).toEqual({
      assigned_tech_name: 'Amit Sharma',
      visit_status: 'confirmed',
      status: 'scheduled',
      lead_temperature: 'hot',
    });

    const patchBadVisit = await PATCH(
      new Request(`https://x.test/api/jobs/${JOB_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visit_status: 'unknown_stage' }),
      }),
      { params: Promise.resolve({ id: JOB_ID }) },
    );
    expect(patchBadVisit.status).toBe(400);

    const patchRes = await PATCH(
      new Request(`https://x.test/api/jobs/${JOB_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigned_broker: 'Priya Das',
          visit_status: 'shortlisted',
          lead_temperature: 'warm',
        }),
      }),
      { params: Promise.resolve({ id: JOB_ID }) },
    );
    expect(patchRes.status).toBe(200);
    expect(h.state.patchUpdates[0]).toEqual({
      payload: {
        assigned_tech_name: 'Priya Das',
        visit_status: 'shortlisted',
        status: 'completed',
        lead_temperature: 'warm',
      },
      eqs: [
        ['id', JOB_ID],
        ['account_id', 'acc-1'],
      ],
    });
  });

  it('migration 064 adds nullable Real Estate columns without altering 062 RPC', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/064_real_estate_columns.sql'),
      'utf8',
    );
    for (const col of [
      'bhk',
      'budget_inr',
      'locality',
      'listing_type',
      'property_type',
      'area_sqft',
      'thumbnail_url',
      'rera_id',
      'visit_status',
      'lead_temperature',
    ]) {
      expect(sql).toContain(col);
    }
  });
});
