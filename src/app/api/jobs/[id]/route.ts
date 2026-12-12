import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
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

type Params = { params: Promise<{ id: string }> };

const VALID_STATUSES = new Set([
  'scheduled',
  'en_route',
  'completed',
  'cancelled',
]);

/**
 * PATCH /api/jobs/[id]  (agent+)
 *
 * Updates status, technician assignment, address, equipment, or notes
 * for one service job strictly within the caller's account.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('agent');

    const limit = checkRateLimit(`jobs:update:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Service job not found' },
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

    if ('status' in body) {
      if (typeof body.status !== 'string' || !VALID_STATUSES.has(body.status)) {
        return NextResponse.json(
          {
            error:
              "'status' must be one of: scheduled, en_route, completed, cancelled",
          },
          { status: 400 },
        );
      }
      update.status = body.status;
    }

    if ('assigned_tech_name' in body) {
      if (
        body.assigned_tech_name !== null &&
        typeof body.assigned_tech_name !== 'string'
      ) {
        return NextResponse.json(
          { error: "'assigned_tech_name' must be a string or null" },
          { status: 400 },
        );
      }
      const trimmed =
        typeof body.assigned_tech_name === 'string'
          ? body.assigned_tech_name.trim()
          : '';
      update.assigned_tech_name = trimmed || null;
    }

    if ('assigned_broker' in body) {
      if (
        body.assigned_broker !== null &&
        typeof body.assigned_broker !== 'string'
      ) {
        return NextResponse.json(
          { error: "'assigned_broker' must be a string or null" },
          { status: 400 },
        );
      }
      if (!('assigned_tech_name' in body)) {
        const trimmed =
          typeof body.assigned_broker === 'string'
            ? body.assigned_broker.trim()
            : '';
        update.assigned_tech_name = trimmed || null;
      }
    }

    if ('visit_status' in body && body.visit_status !== undefined) {
      const visitRes = parseOptionalVisitStatus(body.visit_status);
      if (!visitRes.ok) {
        return NextResponse.json({ error: visitRes.error }, { status: 400 });
      }
      update.visit_status = visitRes.value;
      if (visitRes.value !== null) {
        update.status = syncVisitStatusToJobStatus(visitRes.value);
      }
    }

    if ('lead_temperature' in body && body.lead_temperature !== undefined) {
      const tempRes = parseOptionalLeadTemperature(body.lead_temperature);
      if (!tempRes.ok) {
        return NextResponse.json({ error: tempRes.error }, { status: 400 });
      }
      update.lead_temperature = tempRes.value;
    }

    if ('address_text' in body) {
      if (
        typeof body.address_text !== 'string' ||
        !body.address_text.trim()
      ) {
        return NextResponse.json(
          { error: "'address_text' must be a non-empty string" },
          { status: 400 },
        );
      }
      update.address_text = body.address_text.trim();
    }

    if ('equipment_summary' in body) {
      if (
        body.equipment_summary !== null &&
        typeof body.equipment_summary !== 'string'
      ) {
        return NextResponse.json(
          { error: "'equipment_summary' must be a string or null" },
          { status: 400 },
        );
      }
      const trimmed =
        typeof body.equipment_summary === 'string'
          ? body.equipment_summary.trim()
          : '';
      update.equipment_summary = trimmed || null;
    }

    if ('notes' in body) {
      if (body.notes !== null && typeof body.notes !== 'string') {
        return NextResponse.json(
          { error: "'notes' must be a string or null" },
          { status: 400 },
        );
      }
      const trimmed =
        typeof body.notes === 'string' ? body.notes.trim() : '';
      update.notes = trimmed || null;
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json(
        { error: 'Provide at least one field to update' },
        { status: 400 },
      );
    }

    const { data, error } = await ctx.supabase
      .from('service_jobs')
      .update(update)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select(
        `*, contact:contacts(id, name, phone), catalog:catalog(${CATALOG_PROPERTY_JOIN_SELECT})`,
      )
      .maybeSingle();

    if (error) {
      console.error('[PATCH /api/jobs/[id]] update error:', error);
      return NextResponse.json(
        { error: 'Failed to update service job' },
        { status: 500 },
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Service job not found' },
        { status: 404 },
      );
    }

    return NextResponse.json({ job: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
