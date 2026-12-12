import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { parseCatalogRealEstateFields } from '@/lib/real-estate/validation';

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/catalog/[id]  (admin+)
 *
 * Updates a catalog item strictly within the caller's account.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(
      `catalog:update:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Catalog item not found' },
        { status: 404 },
      );
    }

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

    const update: Record<string, unknown> = {};

    if ('name' in body) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return NextResponse.json(
          { error: "'name' must be a non-empty string" },
          { status: 400 },
        );
      }
      update.name = body.name.trim();
    }

    if ('description' in body) {
      if (body.description !== null && typeof body.description !== 'string') {
        return NextResponse.json(
          { error: "'description' must be a string or null" },
          { status: 400 },
        );
      }
      update.description =
        typeof body.description === 'string'
          ? body.description.trim() || null
          : null;
    }

    if ('job_mode' in body) {
      if (body.job_mode !== 'dispatch' && body.job_mode !== 'site_survey') {
        return NextResponse.json(
          { error: "'job_mode' must be 'dispatch' or 'site_survey'" },
          { status: 400 },
        );
      }
      update.job_mode = body.job_mode;
    }

    if ('visiting_or_base_fee' in body) {
      const fee = body.visiting_or_base_fee;
      if (typeof fee !== 'number' || !Number.isInteger(fee) || fee < 0) {
        return NextResponse.json(
          { error: "'visiting_or_base_fee' must be an integer >= 0" },
          { status: 400 },
        );
      }
      update.visiting_or_base_fee = fee;
    }

    if ('fee_waived_on_service' in body) {
      if (typeof body.fee_waived_on_service !== 'boolean') {
        return NextResponse.json(
          { error: "'fee_waived_on_service' must be a boolean" },
          { status: 400 },
        );
      }
      update.fee_waived_on_service = body.fee_waived_on_service;
    }

    if ('requires_bill_or_photo' in body) {
      if (typeof body.requires_bill_or_photo !== 'boolean') {
        return NextResponse.json(
          { error: "'requires_bill_or_photo' must be a boolean" },
          { status: 400 },
        );
      }
      update.requires_bill_or_photo = body.requires_bill_or_photo;
    }

    if ('repeat_cycle_days' in body) {
      const r = body.repeat_cycle_days;
      if (r !== null && (typeof r !== 'number' || !Number.isInteger(r) || r <= 0)) {
        return NextResponse.json(
          { error: "'repeat_cycle_days' must be a positive integer or null" },
          { status: 400 },
        );
      }
      update.repeat_cycle_days = r;
    }

    if ('is_active' in body) {
      if (typeof body.is_active !== 'boolean') {
        return NextResponse.json(
          { error: "'is_active' must be a boolean" },
          { status: 400 },
        );
      }
      update.is_active = body.is_active;
    }

    const realEstate = parseCatalogRealEstateFields(body);
    if (!realEstate.ok) {
      return NextResponse.json({ error: realEstate.error }, { status: 400 });
    }
    Object.assign(update, realEstate.fields);

    if (Object.keys(update).length === 0) {
      return NextResponse.json(
        { error: 'Provide at least one field to update' },
        { status: 400 },
      );
    }

    const { data, error } = await ctx.supabase
      .from('catalog')
      .update(update)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('*')
      .maybeSingle();

    if (error) {
      console.error('[PATCH /api/catalog/[id]] update error:', error);
      return NextResponse.json(
        { error: 'Failed to update catalog item' },
        { status: 500 },
      );
    }
    if (!data) {
      return NextResponse.json(
        { error: 'Catalog item not found' },
        { status: 404 },
      );
    }

    return NextResponse.json({ item: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/catalog/[id]  (admin+)
 *
 * Deletes a catalog item strictly within the caller's account.
 */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(
      `catalog:delete:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Catalog item not found' },
        { status: 404 },
      );
    }

    const { data, error } = await ctx.supabase
      .from('catalog')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('[DELETE /api/catalog/[id]] delete error:', error);
      return NextResponse.json(
        { error: 'Failed to delete catalog item' },
        { status: 500 },
      );
    }
    if (!data) {
      return NextResponse.json(
        { error: 'Catalog item not found' },
        { status: 404 },
      );
    }

    return NextResponse.json({ deleted: true, id: data.id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
