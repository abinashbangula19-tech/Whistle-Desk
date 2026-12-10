// ============================================================
// GET /api/v1/agent/lifecycle-due — Zero-LLM outbound lifecycle candidates.
//
// Auth: Bearer wacrm_live_... API key (`conversations:read` scope).
// Strictly scoped to ctx.accountId and deduplicated against
// `agent_lifecycle_events` on (account_id, event_type, entity_id).
//
// Candidate types:
//   - PRE_VISIT_REMINDER:    scheduled service_jobs with window_start in [now+2h, now+3h]
//   - STALE_LEAD_NUDGE:      active AI conversations where last message is outbound in [now-90m, now-45m],
//                            last inbound within 24h, and no non-cancelled service_job exists
//   - POST_SERVICE_FOLLOWUP: completed service_jobs with updated_at in [now-2h, now-1h]
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isWindowOpen24h } from '@/lib/api/v1/agent';
import {
  formatIstSlot,
  type LifecycleDueCandidate,
} from '@/lib/api/v1/lifecycle';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const STALE_MIN_AGE_MS = 45 * MINUTE_MS;
const STALE_MAX_AGE_MS = 90 * MINUTE_MS;

function unwrapRelation(
  raw: unknown,
): Record<string, unknown> | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    return (raw[0] as Record<string, unknown> | undefined) ?? null;
  }
  return raw as Record<string, unknown>;
}

function buildJobCandidate(
  row: Record<string, unknown>,
  eventType: 'PRE_VISIT_REMINDER' | 'POST_SERVICE_FOLLOWUP',
  accountId: string,
  nowMs: number,
): LifecycleDueCandidate | null {
  const conversationId = (row.conversation_id as string | null) ?? null;
  if (!conversationId) return null;

  const contact = unwrapRelation(row.contact);
  const conversation = unwrapRelation(row.conversation);
  const lastInboundAt =
    (conversation?.last_inbound_at as string | null | undefined) ?? null;
  const windowStart = (row.window_start as string | null) ?? null;
  const windowEnd = (row.window_end as string | null) ?? null;

  return {
    account_id: (row.account_id as string) ?? accountId,
    event_type: eventType,
    entity_id: row.id as string,
    conversation_id: conversationId,
    contact_name: (contact?.name as string | null | undefined) ?? null,
    phone: (contact?.phone as string | null | undefined) ?? null,
    window_open_24h: isWindowOpen24h(lastInboundAt, nowMs),
    ai_autoreply_disabled: Boolean(conversation?.ai_autoreply_disabled),
    equipment_summary: (row.equipment_summary as string | null) ?? null,
    address_text: (row.address_text as string | null) ?? null,
    slot_ist: formatIstSlot(windowStart, windowEnd),
    window_start: windowStart,
    window_end: windowEnd,
  };
}

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'conversations:read');

    const nowMs = Date.now();
    const plus2hIso = new Date(nowMs + 2 * HOUR_MS).toISOString();
    const plus3hIso = new Date(nowMs + 3 * HOUR_MS).toISOString();
    const minus45mMs = nowMs - STALE_MIN_AGE_MS;
    const minus90mMs = nowMs - STALE_MAX_AGE_MS;
    const minus45mIso = new Date(minus45mMs).toISOString();
    const minus90mIso = new Date(minus90mMs).toISOString();
    const minus24hIso = new Date(nowMs - 24 * HOUR_MS).toISOString();
    const minus1hIso = new Date(nowMs - 1 * HOUR_MS).toISOString();
    const minus2hIso = new Date(nowMs - 2 * HOUR_MS).toISOString();

    const jobSelect =
      'id, account_id, conversation_id, window_start, window_end, equipment_summary, address_text, status, updated_at, contact:contacts(id, name, phone), conversation:conversations(id, last_inbound_at, ai_autoreply_disabled)';

    const [preVisitRes, staleConvsRes, postServiceRes] = await Promise.all([
      ctx.supabase
        .from('service_jobs')
        .select(jobSelect)
        .eq('account_id', ctx.accountId)
        .eq('status', 'scheduled')
        .not('conversation_id', 'is', null)
        .gte('window_start', plus2hIso)
        .lte('window_start', plus3hIso)
        .order('window_start', { ascending: true }),
      ctx.supabase
        .from('conversations')
        .select(
          'id, account_id, ai_autoreply_disabled, last_inbound_at, last_message_at, contact:contacts(id, name, phone)',
        )
        .eq('account_id', ctx.accountId)
        .eq('ai_autoreply_disabled', false)
        .gte('last_inbound_at', minus24hIso)
        .gte('last_message_at', minus90mIso)
        .lte('last_message_at', minus45mIso)
        .order('last_message_at', { ascending: true }),
      ctx.supabase
        .from('service_jobs')
        .select(jobSelect)
        .eq('account_id', ctx.accountId)
        .eq('status', 'completed')
        .not('conversation_id', 'is', null)
        .gte('updated_at', minus2hIso)
        .lte('updated_at', minus1hIso)
        .order('updated_at', { ascending: true }),
    ]);

    if (preVisitRes.error || staleConvsRes.error || postServiceRes.error) {
      console.error('[api/v1/agent/lifecycle-due] query error:', {
        preVisitErr: preVisitRes.error,
        staleConvsErr: staleConvsRes.error,
        postServiceErr: postServiceRes.error,
      });
      return fail('internal', 'Failed to query lifecycle due candidates', 500);
    }

    const rawCandidates: LifecycleDueCandidate[] = [];

    for (const row of (preVisitRes.data ?? []) as Array<Record<string, unknown>>) {
      const candidate = buildJobCandidate(
        row,
        'PRE_VISIT_REMINDER',
        ctx.accountId,
        nowMs,
      );
      if (candidate) rawCandidates.push(candidate);
    }

    const staleConvRows = (staleConvsRes.data ?? []) as Array<
      Record<string, unknown>
    >;
    if (staleConvRows.length > 0) {
      const staleConvIds = staleConvRows.map((c) => c.id as string);

      const [latestMsgsRes, existingJobsRes] = await Promise.all([
        ctx.supabase
          .from('messages')
          .select('id, conversation_id, sender_type, created_at')
          .in('conversation_id', staleConvIds)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }),
        ctx.supabase
          .from('service_jobs')
          .select('conversation_id')
          .eq('account_id', ctx.accountId)
          .in('conversation_id', staleConvIds)
          .neq('status', 'cancelled'),
      ]);

      if (latestMsgsRes.error || existingJobsRes.error) {
        console.error('[api/v1/agent/lifecycle-due] stale-lead verify error:', {
          latestMsgsErr: latestMsgsRes.error,
          existingJobsErr: existingJobsRes.error,
        });
        return fail(
          'internal',
          'Failed to verify stale lead candidates',
          500,
        );
      }

      const latestMsgByConv = new Map<
        string,
        { sender_type: string; created_at: string }
      >();
      for (const msg of (latestMsgsRes.data ?? []) as Array<
        Record<string, unknown>
      >) {
        const convId = msg.conversation_id as string;
        if (!latestMsgByConv.has(convId)) {
          latestMsgByConv.set(convId, {
            sender_type: msg.sender_type as string,
            created_at: msg.created_at as string,
          });
        }
      }

      const convsWithJob = new Set<string>(
        ((existingJobsRes.data ?? []) as Array<Record<string, unknown>>)
          .map((j) => j.conversation_id as string | null)
          .filter((id): id is string => Boolean(id)),
      );

      for (const conv of staleConvRows) {
        const convId = conv.id as string;
        if (convsWithJob.has(convId)) continue;

        const latestMsg = latestMsgByConv.get(convId);
        if (!latestMsg || latestMsg.sender_type === 'customer') continue;

        const msgMs = Date.parse(latestMsg.created_at);
        if (
          !Number.isFinite(msgMs) ||
          msgMs < minus90mMs ||
          msgMs > minus45mMs
        ) {
          continue;
        }

        const contact = unwrapRelation(conv.contact);
        const lastInboundAt =
          (conv.last_inbound_at as string | null | undefined) ?? null;

        rawCandidates.push({
          account_id: (conv.account_id as string) ?? ctx.accountId,
          event_type: 'STALE_LEAD_NUDGE',
          entity_id: convId,
          conversation_id: convId,
          contact_name: (contact?.name as string | null | undefined) ?? null,
          phone: (contact?.phone as string | null | undefined) ?? null,
          window_open_24h: isWindowOpen24h(lastInboundAt, nowMs),
          ai_autoreply_disabled: Boolean(conv.ai_autoreply_disabled),
          equipment_summary: null,
          address_text: null,
          slot_ist: null,
          window_start: null,
          window_end: null,
        });
      }
    }

    for (const row of (postServiceRes.data ?? []) as Array<
      Record<string, unknown>
    >) {
      const candidate = buildJobCandidate(
        row,
        'POST_SERVICE_FOLLOWUP',
        ctx.accountId,
        nowMs,
      );
      if (candidate) rawCandidates.push(candidate);
    }

    let candidates = rawCandidates;
    if (rawCandidates.length > 0) {
      const entityIds = [...new Set(rawCandidates.map((c) => c.entity_id))];
      const { data: sentRows, error: eventsErr } = await ctx.supabase
        .from('agent_lifecycle_events')
        .select('event_type, entity_id')
        .eq('account_id', ctx.accountId)
        .in('entity_id', entityIds);

      if (eventsErr) {
        console.error(
          '[api/v1/agent/lifecycle-due] idempotency lookup error:',
          eventsErr,
        );
        return fail(
          'internal',
          'Failed to check sent lifecycle events',
          500,
        );
      }

      const alreadyProcessed = new Set<string>(
        ((sentRows ?? []) as Array<Record<string, unknown>>).map(
          (r) => `${r.event_type as string}:${r.entity_id as string}`,
        ),
      );
      candidates = rawCandidates.filter(
        (c) => !alreadyProcessed.has(`${c.event_type}:${c.entity_id}`),
      );
    }

    return ok({
      generated_at: new Date(nowMs).toISOString(),
      count: candidates.length,
      candidates,
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
