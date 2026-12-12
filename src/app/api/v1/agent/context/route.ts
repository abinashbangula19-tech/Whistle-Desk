// ============================================================
// GET /api/v1/agent/context?conversation_id=<uuid>
//
// Hydrates full conversation, contact, recent messages, account
// serviceability/working_hours, active catalog, and next-7-day
// booked window counts for the external n8n AI agent.
//
// Auth: Bearer wacrm_live_... API key (`conversations:read` scope).
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { isUuid } from '@/lib/api/v1/pagination';
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isWindowOpen24h } from '@/lib/api/v1/agent';

const RECENT_MESSAGE_LIMIT = 12;
const BOOKING_HORIZON_DAYS = 7;

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'conversations:read');
    const { searchParams } = new URL(request.url);
    const conversationId = searchParams.get('conversation_id')?.trim() ?? '';

    if (!conversationId) {
      return fail('bad_request', "'conversation_id' query param is required", 400);
    }
    if (!isUuid(conversationId)) {
      return fail('not_found', 'Conversation not found', 404);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const horizonIso = new Date(
      nowMs + BOOKING_HORIZON_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();

    const [convRes, messagesRes, accountRes, catalogRes, jobsRes] =
      await Promise.all([
        ctx.supabase
          .from('conversations')
          .select(
            'id, contact_id, ai_autoreply_disabled, ai_handoff_summary, last_inbound_at, contact:contacts(id, name, phone, email, company, wa_username)',
          )
          .eq('id', conversationId)
          .eq('account_id', ctx.accountId)
          .maybeSingle(),
        ctx.supabase
          .from('messages')
          .select(
            'id, message_id, sender_type, content_type, content_text, media_url, media_type, ai_dispatch_status, created_at',
          )
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(RECENT_MESSAGE_LIMIT),
        ctx.supabase
          .from('accounts')
          .select('service_pincodes, working_hours')
          .eq('id', ctx.accountId)
          .single(),
        ctx.supabase
          .from('catalog')
          .select(
            'id, name, description, job_mode, visiting_or_base_fee, fee_waived_on_service, requires_bill_or_photo, repeat_cycle_days, bhk, budget_inr, locality, listing_type, property_type, area_sqft, thumbnail_url, rera_id, video_url, google_maps_url, location_lat, location_lng',
          )
          .eq('account_id', ctx.accountId)
          .eq('is_active', true)
          .order('name', { ascending: true }),
        ctx.supabase
          .from('service_jobs')
          .select('window_start, window_end')
          .eq('account_id', ctx.accountId)
          .neq('status', 'cancelled')
          .gte('window_start', nowIso)
          .lt('window_start', horizonIso)
          .order('window_start', { ascending: true }),
      ]);

    if (convRes.error) {
      console.error('[api/v1/agent/context] conversation error:', convRes.error);
      return fail('internal', 'Failed to load conversation context', 500);
    }
    const convRow = convRes.data;
    if (!convRow) {
      return fail('not_found', 'Conversation not found', 404);
    }

    if (
      messagesRes.error ||
      accountRes.error ||
      catalogRes.error ||
      jobsRes.error
    ) {
      console.error('[api/v1/agent/context] hydration error:', {
        messagesErr: messagesRes.error,
        accountErr: accountRes.error,
        catalogErr: catalogRes.error,
        jobsErr: jobsRes.error,
      });
      return fail('internal', 'Failed to load agent context', 500);
    }

    const contactRaw = Array.isArray(convRow.contact)
      ? (convRow.contact[0] as Record<string, unknown> | undefined)
      : (convRow.contact as Record<string, unknown> | null | undefined);

    const lastInboundAt =
      (convRow.last_inbound_at as string | null | undefined) ?? null;

    const messages = ((messagesRes.data ?? []) as Array<Record<string, unknown>>)
      .slice()
      .reverse()
      .map((m) => ({
        id: m.id as string,
        message_id: (m.message_id as string | null) ?? null,
        direction: m.sender_type === 'customer' ? 'inbound' : 'outbound',
        content_type: m.content_type as string,
        content_text: (m.content_text as string | null) ?? null,
        media_url: (m.media_url as string | null) ?? null,
        media_type: (m.media_type as string | null) ?? null,
        ai_dispatch_status: (m.ai_dispatch_status as string | null) ?? null,
        created_at: m.created_at as string,
      }));

    const windowCounts = new Map<
      string,
      { window_start: string; window_end: string; count: number }
    >();
    for (const row of (jobsRes.data ?? []) as Array<Record<string, unknown>>) {
      const ws = row.window_start as string;
      const we = row.window_end as string;
      const key = `${ws}|${we}`;
      const existing = windowCounts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        windowCounts.set(key, { window_start: ws, window_end: we, count: 1 });
      }
    }

    return ok({
      conversation: {
        id: convRow.id as string,
        contact_id: convRow.contact_id as string,
        ai_autoreply_disabled: Boolean(convRow.ai_autoreply_disabled),
        ai_handoff_summary:
          (convRow.ai_handoff_summary as string | null) ?? null,
        last_inbound_at: lastInboundAt,
        window_open_24h: isWindowOpen24h(lastInboundAt, nowMs),
      },
      contact: contactRaw
        ? {
            id: contactRaw.id as string,
            name: (contactRaw.name as string | null) ?? null,
            phone: contactRaw.phone as string,
            email: (contactRaw.email as string | null) ?? null,
            company: (contactRaw.company as string | null) ?? null,
            wa_username: (contactRaw.wa_username as string | null) ?? null,
          }
        : null,
      messages,
      account_config: {
        service_pincodes:
          (accountRes.data?.service_pincodes as string[] | null) ?? [],
        working_hours: accountRes.data?.working_hours ?? null,
      },
      catalog: catalogRes.data ?? [],
      booked_windows: [...windowCounts.values()],
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
