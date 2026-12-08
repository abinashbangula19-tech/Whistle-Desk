import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/conversations/[id]/ai-status  (agent+)
 *
 * Explicitly pause or resume external AI automation for one conversation.
 * Resuming AI (`ai_autoreply_disabled: false`) also clears `ai_handoff_summary`.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('agent');

    const limit = checkRateLimit(`ai-status:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (
      !body ||
      typeof body !== 'object' ||
      typeof body.ai_autoreply_disabled !== 'boolean'
    ) {
      return NextResponse.json(
        { error: "'ai_autoreply_disabled' must be a boolean" },
        { status: 400 },
      );
    }

    const aiAutoreplyDisabled = body.ai_autoreply_disabled;
    const patch: {
      ai_autoreply_disabled: boolean;
      ai_handoff_summary?: null;
    } = {
      ai_autoreply_disabled: aiAutoreplyDisabled,
      ...(aiAutoreplyDisabled ? {} : { ai_handoff_summary: null }),
    };

    const { data, error } = await ctx.supabase
      .from('conversations')
      .update(patch)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id, ai_autoreply_disabled, ai_handoff_summary')
      .maybeSingle();

    if (error) {
      console.error('[PATCH /api/conversations/[id]/ai-status] error:', error);
      return NextResponse.json(
        { error: 'Failed to update conversation AI status' },
        { status: 500 },
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 },
      );
    }

    return NextResponse.json({
      id: data.id,
      ai_autoreply_disabled: Boolean(data.ai_autoreply_disabled),
      ai_handoff_summary: data.ai_handoff_summary ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
