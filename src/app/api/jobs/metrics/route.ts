import { NextResponse } from 'next/server';

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

const WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function extractCatalogFee(rawCatalog: unknown): number {
  if (!rawCatalog) return 0;
  const row = Array.isArray(rawCatalog)
    ? (rawCatalog[0] as Record<string, unknown> | undefined)
    : (rawCatalog as Record<string, unknown>);
  const fee = row?.visiting_or_base_fee;
  return typeof fee === 'number' && Number.isFinite(fee) ? fee : 0;
}

/**
 * GET /api/jobs/metrics
 *
 * Returns 30-day Owner ROI & automation summary metrics for the active account:
 *   - auto_booked_jobs + auto_booked_value_inr (non-cancelled whatsapp_ai jobs)
 *   - ai_replies_sent (outbound messages with ai_generated = true)
 *   - lifecycle_nudges_sent (agent_lifecycle_events with status = 'sent')
 *   - human_escalations (live conversations with ai_autoreply_disabled = true)
 */
export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const admin = supabaseAdmin();
    const since30dIso = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();

    const [jobsRes, aiRepliesRes, lifecycleRes, escalationsRes] =
      await Promise.all([
        admin
          .from('service_jobs')
          .select('id, catalog:catalog(visiting_or_base_fee)')
          .eq('account_id', ctx.accountId)
          .eq('source', 'whatsapp_ai')
          .neq('status', 'cancelled')
          .gte('created_at', since30dIso),
        admin
          .from('messages')
          .select('id, conversation:conversations!inner(account_id)', {
            count: 'exact',
            head: true,
          })
          .eq('conversation.account_id', ctx.accountId)
          .eq('ai_generated', true)
          .neq('sender_type', 'customer')
          .gte('created_at', since30dIso),
        admin
          .from('agent_lifecycle_events')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', ctx.accountId)
          .eq('status', 'sent')
          .gte('created_at', since30dIso),
        admin
          .from('conversations')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', ctx.accountId)
          .eq('ai_autoreply_disabled', true),
      ]);

    if (
      jobsRes.error ||
      aiRepliesRes.error ||
      lifecycleRes.error ||
      escalationsRes.error
    ) {
      console.error('[GET /api/jobs/metrics] query error:', {
        jobsErr: jobsRes.error,
        aiRepliesErr: aiRepliesRes.error,
        lifecycleErr: lifecycleRes.error,
        escalationsErr: escalationsRes.error,
      });
      return NextResponse.json(
        { error: 'Failed to load automation metrics' },
        { status: 500 },
      );
    }

    const bookedRows = (jobsRes.data ?? []) as Array<Record<string, unknown>>;
    const autoBookedJobs = bookedRows.length;
    const autoBookedValueInr = bookedRows.reduce(
      (sum, row) => sum + extractCatalogFee(row.catalog),
      0,
    );

    return NextResponse.json(
      {
        window_days: WINDOW_DAYS,
        auto_booked_jobs: autoBookedJobs,
        auto_booked_value_inr: autoBookedValueInr,
        ai_replies_sent: aiRepliesRes.count ?? 0,
        lifecycle_nudges_sent: lifecycleRes.count ?? 0,
        human_escalations: escalationsRes.count ?? 0,
      },
      {
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
