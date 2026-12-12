import { NextResponse } from 'next/server';

import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { parseCatalogRealEstateFields } from '@/lib/real-estate/validation';

/**
 * GET /api/catalog
 *
 * Lists catalog items for the authenticated account (newest first).
 */
export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const { data, error } = await ctx.supabase
      .from('catalog')
      .select('*')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[GET /api/catalog] error:', error);
      return NextResponse.json(
        { error: 'Failed to load service catalog' },
        { status: 500 },
      );
    }

    return NextResponse.json({ items: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/catalog  (admin+)
 *
 * Creates a service catalog entry for the authenticated account.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(
      `catalog:create:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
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

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json(
        { error: "'name' is required" },
        { status: 400 },
      );
    }

    let description: string | null = null;
    if (body.description !== undefined && body.description !== null) {
      if (typeof body.description !== 'string') {
        return NextResponse.json(
          { error: "'description' must be a string or null" },
          { status: 400 },
        );
      }
      description = body.description.trim() || null;
    }

    const jobMode = body.job_mode ?? 'dispatch';
    if (jobMode !== 'dispatch' && jobMode !== 'site_survey') {
      return NextResponse.json(
        { error: "'job_mode' must be 'dispatch' or 'site_survey'" },
        { status: 400 },
      );
    }

    const fee = body.visiting_or_base_fee ?? 0;
    if (typeof fee !== 'number' || !Number.isInteger(fee) || fee < 0) {
      return NextResponse.json(
        { error: "'visiting_or_base_fee' must be an integer >= 0" },
        { status: 400 },
      );
    }

    const feeWaived = body.fee_waived_on_service ?? false;
    if (typeof feeWaived !== 'boolean') {
      return NextResponse.json(
        { error: "'fee_waived_on_service' must be a boolean" },
        { status: 400 },
      );
    }

    const requiresBill = body.requires_bill_or_photo ?? false;
    if (typeof requiresBill !== 'boolean') {
      return NextResponse.json(
        { error: "'requires_bill_or_photo' must be a boolean" },
        { status: 400 },
      );
    }

    let repeatCycleDays: number | null = null;
    if (
      body.repeat_cycle_days !== undefined &&
      body.repeat_cycle_days !== null
    ) {
      if (
        typeof body.repeat_cycle_days !== 'number' ||
        !Number.isInteger(body.repeat_cycle_days) ||
        body.repeat_cycle_days <= 0
      ) {
        return NextResponse.json(
          { error: "'repeat_cycle_days' must be a positive integer or null" },
          { status: 400 },
        );
      }
      repeatCycleDays = body.repeat_cycle_days;
    }

    const isActive = body.is_active ?? true;
    if (typeof isActive !== 'boolean') {
      return NextResponse.json(
        { error: "'is_active' must be a boolean" },
        { status: 400 },
      );
    }

    const realEstate = parseCatalogRealEstateFields(body);
    if (!realEstate.ok) {
      return NextResponse.json({ error: realEstate.error }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from('catalog')
      .insert({
        account_id: ctx.accountId,
        name,
        description,
        job_mode: jobMode,
        visiting_or_base_fee: fee,
        fee_waived_on_service: feeWaived,
        requires_bill_or_photo: requiresBill,
        repeat_cycle_days: repeatCycleDays,
        is_active: isActive,
        ...realEstate.fields,
      })
      .select('*')
      .single();

    if (error || !data) {
      console.error('[POST /api/catalog] insert error:', error);
      return NextResponse.json(
        { error: 'Failed to create catalog item' },
        { status: 500 },
      );
    }

    return NextResponse.json({ item: data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
