// ============================================================
// GET /api/v1/agent/queue — guarded n8n outbox & reminder queue.
//
// Auth: Bearer wacrm_live_... API key (`conversations:read` scope).
// Every query is strictly scoped to ctx.accountId.
//
// Modes:
//   ?type=pending&min_age_sec=15        (default 15, max 3600)
//   ?type=reminders&lookahead_min=120   (default 120, max 1440)
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isWindowOpen24h } from '@/lib/api/v1/agent';

const MAX_PENDING_CONVERSATIONS = 50;
const MAX_PENDING_MESSAGE_SCAN = 500;

function parseBoundedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number | null {
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'conversations:read');
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');

    if (type === 'pending') {
      const minAgeSec = parseBoundedInt(
        searchParams.get('min_age_sec'),
        15,
        0,
        3600,
      );
      if (minAgeSec === null) {
        return fail(
          'bad_request',
          "'min_age_sec' must be an integer between 0 and 3600",
          400,
        );
      }

      const cutoffIso = new Date(Date.now() - minAgeSec * 1000).toISOString();

      const { data, error } = await ctx.supabase
        .from('messages')
        .select(
          'id, conversation_id, message_id, content_type, content_text, media_url, media_type, created_at, conversation:conversations!inner(id, account_id, contact_id, ai_autoreply_disabled, last_inbound_at)',
        )
        .eq('ai_dispatch_status', 'pending')
        .eq('sender_type', 'customer')
        .lte('created_at', cutoffIso)
        .eq('conversation.account_id', ctx.accountId)
        .eq('conversation.ai_autoreply_disabled', false)
        .order('created_at', { ascending: true })
        .limit(MAX_PENDING_MESSAGE_SCAN);

      if (error) {
        console.error('[api/v1/agent/queue] pending query error:', error);
        return fail('internal', 'Failed to query pending messages', 500);
      }

      type GroupedConv = {
        conversation_id: string;
        contact_id: string;
        last_inbound_at: string | null;
        oldest_pending_at: string;
        messages: Array<{
          id: string;
          message_id: string | null;
          content_type: string;
          content_text: string | null;
          media_url: string | null;
          media_type: string | null;
          created_at: string;
        }>;
      };

      const grouped = new Map<string, GroupedConv>();
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        const convId = row.conversation_id as string;
        let bucket = grouped.get(convId);
        if (!bucket) {
          if (grouped.size >= MAX_PENDING_CONVERSATIONS) continue;
          const convRaw = Array.isArray(row.conversation)
            ? (row.conversation[0] as Record<string, unknown> | undefined)
            : (row.conversation as Record<string, unknown> | undefined);
          bucket = {
            conversation_id: convId,
            contact_id: (convRaw?.contact_id as string) ?? '',
            last_inbound_at: (convRaw?.last_inbound_at as string | null) ?? null,
            oldest_pending_at: row.created_at as string,
            messages: [],
          };
          grouped.set(convId, bucket);
        }

        bucket.messages.push({
          id: row.id as string,
          message_id: (row.message_id as string | null) ?? null,
          content_type: row.content_type as string,
          content_text: (row.content_text as string | null) ?? null,
          media_url: (row.media_url as string | null) ?? null,
          media_type: (row.media_type as string | null) ?? null,
          created_at: row.created_at as string,
        });
      }

      return ok({
        type: 'pending',
        min_age_sec: minAgeSec,
        conversations: [...grouped.values()],
      });
    }

    if (type === 'reminders') {
      const lookaheadMin = parseBoundedInt(
        searchParams.get('lookahead_min'),
        120,
        1,
        1440,
      );
      if (lookaheadMin === null) {
        return fail(
          'bad_request',
          "'lookahead_min' must be an integer between 1 and 1440",
          400,
        );
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const untilIso = new Date(nowMs + lookaheadMin * 60_000).toISOString();

      const { data, error } = await ctx.supabase
        .from('service_jobs')
        .select(
          'id, contact_id, conversation_id, catalog_id, job_mode, window_start, window_end, assigned_tech_name, address_text, pincode, equipment_summary, status, source, reminder_sent, notes, contact:contacts(id, name, phone), catalog:catalog(id, name), conversation:conversations(id, last_inbound_at, ai_autoreply_disabled)',
        )
        .eq('account_id', ctx.accountId)
        .eq('status', 'scheduled')
        .eq('reminder_sent', false)
        .gte('window_start', nowIso)
        .lte('window_start', untilIso)
        .order('window_start', { ascending: true });

      if (error) {
        console.error('[api/v1/agent/queue] reminders query error:', error);
        return fail('internal', 'Failed to query upcoming service jobs', 500);
      }

      const jobs = ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const contactRaw = Array.isArray(row.contact)
          ? (row.contact[0] as Record<string, unknown> | undefined)
          : (row.contact as Record<string, unknown> | null | undefined);
        const catalogRaw = Array.isArray(row.catalog)
          ? (row.catalog[0] as Record<string, unknown> | undefined)
          : (row.catalog as Record<string, unknown> | null | undefined);
        const convRaw = Array.isArray(row.conversation)
          ? (row.conversation[0] as Record<string, unknown> | undefined)
          : (row.conversation as Record<string, unknown> | null | undefined);

        const lastInboundAt =
          (convRaw?.last_inbound_at as string | null | undefined) ?? null;

        return {
          id: row.id as string,
          contact_id: (row.contact_id as string | null) ?? null,
          conversation_id: (row.conversation_id as string | null) ?? null,
          catalog_id: (row.catalog_id as string | null) ?? null,
          job_mode: row.job_mode as string,
          window_start: row.window_start as string,
          window_end: row.window_end as string,
          assigned_tech_name: (row.assigned_tech_name as string | null) ?? null,
          address_text: (row.address_text as string | null) ?? null,
          pincode: (row.pincode as string | null) ?? null,
          equipment_summary: (row.equipment_summary as string | null) ?? null,
          status: row.status as string,
          source: row.source as string,
          reminder_sent: Boolean(row.reminder_sent),
          notes: (row.notes as string | null) ?? null,
          contact: contactRaw
            ? {
                id: contactRaw.id as string,
                name: (contactRaw.name as string | null) ?? null,
                phone: contactRaw.phone as string,
              }
            : null,
          catalog: catalogRaw
            ? {
                id: catalogRaw.id as string,
                name: catalogRaw.name as string,
              }
            : null,
          last_inbound_at: lastInboundAt,
          window_open_24h: isWindowOpen24h(lastInboundAt, nowMs),
        };
      });

      return ok({
        type: 'reminders',
        lookahead_min: lookaheadMin,
        jobs,
      });
    }

    return fail(
      'bad_request',
      "'type' query param must be 'pending' or 'reminders'",
      400,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
