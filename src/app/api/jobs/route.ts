import { NextResponse } from 'next/server';

import {
  ForbiddenError,
  getCurrentAccount,
  requireRole,
  toErrorResponse,
  UnauthorizedError,
} from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  DEFAULT_TIMEZONE,
  getJobsRangeBounds,
  type JobsRange,
} from '@/lib/field-service/schedule';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  CATALOG_PROPERTY_JOIN_SELECT,
  parseOptionalLeadTemperature,
  parseOptionalVisitStatus,
  syncVisitStatusToJobStatus,
} from '@/lib/real-estate/validation';
import type { WorkingHours } from '@/types';

const VALID_RANGES = new Set<JobsRange>([
  'today',
  'tomorrow',
  'upcoming',
  'all',
]);
const VALID_STATUSES = new Set([
  'scheduled',
  'en_route',
  'completed',
  'cancelled',
]);

/**
 * GET /api/jobs?range=today|tomorrow|upcoming|all&status=...
 *
 * Lists service jobs for the authenticated account, ordered by window_start ASC.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);

    const rawRange = (searchParams.get('range') ?? 'upcoming').trim();
    if (!VALID_RANGES.has(rawRange as JobsRange)) {
      return NextResponse.json(
        { error: "'range' must be one of: today, tomorrow, upcoming, all" },
        { status: 400 },
      );
    }
    const range = rawRange as JobsRange;

    const rawStatus = searchParams.get('status')?.trim() || null;
    if (rawStatus && !VALID_STATUSES.has(rawStatus)) {
      return NextResponse.json(
        {
          error:
            "'status' must be one of: scheduled, en_route, completed, cancelled",
        },
        { status: 400 },
      );
    }

    const { data: accountData, error: acctErr } = await ctx.supabase
      .from('accounts')
      .select('working_hours, service_pincodes')
      .eq('id', ctx.accountId)
      .maybeSingle();

    if (acctErr) {
      console.error('[GET /api/jobs] account config error:', acctErr);
      return NextResponse.json(
        { error: 'Failed to load account schedule settings' },
        { status: 500 },
      );
    }

    const workingHours =
      (accountData?.working_hours as WorkingHours | null) ?? null;
    const servicePincodes =
      (accountData?.service_pincodes as string[] | null) ?? [];
    const timeZone = workingHours?.timezone || DEFAULT_TIMEZONE;
    const { startIso, endIso } = getJobsRangeBounds(range, timeZone);

    let query = ctx.supabase
      .from('service_jobs')
      .select(
        `*, contact:contacts(id, name, phone), catalog:catalog(${CATALOG_PROPERTY_JOIN_SELECT})`,
      )
      .eq('account_id', ctx.accountId)
      .order('window_start', { ascending: true });

    if (startIso) {
      query = query.gte('window_start', startIso);
    }
    if (endIso) {
      query = query.lt('window_start', endIso);
    }
    if (rawStatus) {
      query = query.eq('status', rawStatus);
    }

    const { data: jobs, error: jobsErr } = await query;
    if (jobsErr) {
      console.error('[GET /api/jobs] query error:', jobsErr);
      return NextResponse.json(
        { error: 'Failed to load service jobs' },
        { status: 500 },
      );
    }

    return NextResponse.json({
      jobs: jobs ?? [],
      timezone: timeZone,
      working_hours: workingHours,
      service_pincodes: servicePincodes,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/jobs  (agent+)
 *
 * Creates a manual service job via the atomic slot-locking RPC (`062`),
 * setting `p_source = 'manual'` and `p_require_ai_active = false`.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');

    const limit = checkRateLimit(`jobs:create:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Request body must be a JSON object' },
        { status: 400 },
      );
    }

    const optionalUuid = (
      val: unknown,
      field: string,
    ): { ok: true; value: string | null } | { ok: false; error: string } => {
      if (val === undefined || val === null || val === '') {
        return { ok: true, value: null };
      }
      if (typeof val !== 'string' || !isUuid(val)) {
        return { ok: false, error: `'${field}' must be a valid UUID` };
      }
      return { ok: true, value: val };
    };

    const contactRes = optionalUuid(body.contact_id, 'contact_id');
    if (!contactRes.ok) {
      return NextResponse.json({ error: contactRes.error }, { status: 400 });
    }
    const convRes = optionalUuid(body.conversation_id, 'conversation_id');
    if (!convRes.ok) {
      return NextResponse.json({ error: convRes.error }, { status: 400 });
    }
    const catalogRes = optionalUuid(body.catalog_id, 'catalog_id');
    if (!catalogRes.ok) {
      return NextResponse.json({ error: catalogRes.error }, { status: 400 });
    }

    const jobMode = body.job_mode;
    if (jobMode !== 'dispatch' && jobMode !== 'site_survey') {
      return NextResponse.json(
        { error: "'job_mode' must be 'dispatch' or 'site_survey'" },
        { status: 400 },
      );
    }

    const wsRaw =
      typeof body.window_start === 'string' ? body.window_start.trim() : '';
    const weRaw =
      typeof body.window_end === 'string' ? body.window_end.trim() : '';
    const wsMs = Date.parse(wsRaw);
    const weMs = Date.parse(weRaw);
    if (!wsRaw || !weRaw || !Number.isFinite(wsMs) || !Number.isFinite(weMs)) {
      return NextResponse.json(
        { error: "'window_start' and 'window_end' must be valid ISO timestamps" },
        { status: 400 },
      );
    }
    if (weMs <= wsMs) {
      return NextResponse.json(
        { error: "'window_end' must be strictly after 'window_start'" },
        { status: 400 },
      );
    }

    const addressText =
      typeof body.address_text === 'string' ? body.address_text.trim() : '';
    if (!addressText) {
      return NextResponse.json(
        { error: "'address_text' is required" },
        { status: 400 },
      );
    }

    const pincode =
      typeof body.pincode === 'string' ? body.pincode.trim() : '';
    if (!pincode) {
      return NextResponse.json(
        { error: "'pincode' is required" },
        { status: 400 },
      );
    }

    if (
      body.assigned_broker !== undefined &&
      body.assigned_broker !== null &&
      typeof body.assigned_broker !== 'string'
    ) {
      return NextResponse.json(
        { error: "'assigned_broker' must be a string or null" },
        { status: 400 },
      );
    }

    const visitStatusRes =
      body.visit_status !== undefined
        ? parseOptionalVisitStatus(body.visit_status)
        : null;
    if (visitStatusRes && !visitStatusRes.ok) {
      return NextResponse.json(
        { error: visitStatusRes.error },
        { status: 400 },
      );
    }

    const leadTempRes =
      body.lead_temperature !== undefined
        ? parseOptionalLeadTemperature(body.lead_temperature)
        : null;
    if (leadTempRes && !leadTempRes.ok) {
      return NextResponse.json(
        { error: leadTempRes.error },
        { status: 400 },
      );
    }

    const equipmentSummary =
      typeof body.equipment_summary === 'string' &&
      body.equipment_summary.trim()
        ? body.equipment_summary.trim()
        : null;
    const rawTechName =
      typeof body.assigned_tech_name === 'string' &&
      body.assigned_tech_name.trim()
        ? body.assigned_tech_name.trim()
        : null;
    const rawBrokerName =
      typeof body.assigned_broker === 'string' && body.assigned_broker.trim()
        ? body.assigned_broker.trim()
        : null;
    const assignedTechName = rawTechName ?? rawBrokerName;
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim()
        : null;

    const admin = supabaseAdmin();
    const { data: rpcResult, error: rpcErr } = await admin.rpc(
      'create_service_job_atomic',
      {
        p_account_id: ctx.accountId,
        p_contact_id: contactRes.value,
        p_conversation_id: convRes.value,
        p_catalog_id: catalogRes.value,
        p_job_mode: jobMode,
        p_window_start: new Date(wsMs).toISOString(),
        p_window_end: new Date(weMs).toISOString(),
        p_address_text: addressText,
        p_pincode: pincode,
        p_location_lat: null,
        p_location_lng: null,
        p_equipment_summary: equipmentSummary,
        p_source: 'manual',
        p_notes: notes,
        p_require_ai_active: false,
      },
    );

    if (
      rpcErr ||
      !rpcResult ||
      typeof rpcResult !== 'object' ||
      Array.isArray(rpcResult)
    ) {
      console.error(
        '[POST /api/jobs]',
        rpcErr ?? {
          message: 'Unexpected create_service_job_atomic response',
          rpcResult,
        },
      );
      return NextResponse.json(
        { error: 'Failed to create service job' },
        { status: 500 },
      );
    }

    const outcome = rpcResult as Record<string, unknown>;
    if (!outcome.ok) {
      const code = String(outcome.code ?? 'CONFLICT');
      if (
        code === 'SLOT_FULL' ||
        code === 'OUT_OF_SERVICE_AREA' ||
        code === 'AI_PAUSED'
      ) {
        const details: Record<string, unknown> = {};
        if (typeof outcome.active_count === 'number') {
          details.active_count = outcome.active_count;
        }
        if (typeof outcome.max_jobs_per_window === 'number') {
          details.max_jobs_per_window = outcome.max_jobs_per_window;
        }
        return NextResponse.json({ error: code, details }, { status: 409 });
      }
      if (
        code === 'CONTACT_NOT_FOUND' ||
        code === 'CATALOG_NOT_FOUND' ||
        code === 'CONVERSATION_NOT_FOUND' ||
        code === 'ACCOUNT_NOT_FOUND'
      ) {
        return NextResponse.json({ error: code }, { status: 404 });
      }
      return NextResponse.json({ error: code }, { status: 400 });
    }

    if (
      !outcome.job ||
      typeof outcome.job !== 'object' ||
      Array.isArray(outcome.job)
    ) {
      console.error(
        '[POST /api/jobs] create_service_job_atomic missing job payload:',
        outcome,
      );
      return NextResponse.json(
        { error: 'Failed to create service job' },
        { status: 500 },
      );
    }

    let createdJob = outcome.job as Record<string, unknown>;
    const postRpcUpdate: Record<string, unknown> = {};
    if (assignedTechName) {
      postRpcUpdate.assigned_tech_name = assignedTechName;
    }
    if (visitStatusRes && visitStatusRes.ok) {
      postRpcUpdate.visit_status = visitStatusRes.value;
      if (visitStatusRes.value !== null) {
        postRpcUpdate.status = syncVisitStatusToJobStatus(visitStatusRes.value);
      }
    }
    if (leadTempRes && leadTempRes.ok) {
      postRpcUpdate.lead_temperature = leadTempRes.value;
    }

    if (
      Object.keys(postRpcUpdate).length > 0 &&
      typeof createdJob?.id === 'string'
    ) {
      const { data: updatedRow, error: postRpcErr } = await admin
        .from('service_jobs')
        .update(postRpcUpdate)
        .eq('id', createdJob.id)
        .eq('account_id', ctx.accountId)
        .select('*')
        .maybeSingle();
      if (postRpcErr) {
        console.error('[POST /api/jobs] post-RPC update error:', postRpcErr);
      } else if (updatedRow) {
        createdJob = updatedRow as Record<string, unknown>;
      }
    }

    // Hydrate contact + catalog names for immediate UI display.
    if (typeof createdJob?.id === 'string') {
      const { data: hydrated, error: hydrateErr } = await ctx.supabase
        .from('service_jobs')
        .select(
          `*, contact:contacts(id, name, phone), catalog:catalog(${CATALOG_PROPERTY_JOIN_SELECT})`,
        )
        .eq('id', createdJob.id)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (hydrateErr) {
        console.error('[POST /api/jobs] hydrate error:', hydrateErr);
      } else if (hydrated) {
        return NextResponse.json({ job: hydrated }, { status: 201 });
      }
    }

    return NextResponse.json({ job: createdJob }, { status: 201 });
  } catch (err) {
    if (!(err instanceof UnauthorizedError) && !(err instanceof ForbiddenError)) {
      console.error('[POST /api/jobs]', err);
    }
    return toErrorResponse(err);
  }
}
