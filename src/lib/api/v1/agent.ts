import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { isUuid } from '@/lib/api/v1/pagination';
import type { AiDispatchStatus, JobMode } from '@/types';

export const WINDOW_24H_MS = 24 * 60 * 60 * 1000;

export function isWindowOpen24h(
  lastInboundAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!lastInboundAt) return false;
  const parsed = Date.parse(lastInboundAt);
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed <= WINDOW_24H_MS;
}

/**
 * Guardrail conflict response (HTTP 409). Exposes both `error` (string code,
 * e.g. 'AI_PAUSED') and `code` + `message` so callers can branch consistently.
 */
export function conflict(
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    {
      error: code,
      code,
      message,
      ...(extra ?? {}),
    },
    { status: 409 },
  );
}

export interface AgentTemplatePayload {
  name: string;
  language?: string;
  params?: string[] | Record<string, unknown>;
}

export type AgentActionPayload =
  | {
      action: 'MARK_DISPATCH_STATUS';
      message_ids: string[];
      status: Extract<AiDispatchStatus, 'processing' | 'done' | 'skipped'>;
    }
  | {
      action: 'SEND_REPLY';
      conversation_id: string;
      text?: string;
      template?: AgentTemplatePayload;
      mark_done_message_ids?: string[];
    }
  | {
      action: 'PAUSE_AND_ESCALATE';
      conversation_id: string;
      handoff_summary: string;
      optional_reply_text?: string;
      mark_done_message_ids?: string[];
    }
  | {
      action: 'CREATE_SERVICE_JOB';
      conversation_id: string;
      catalog_id: string | null;
      job_mode?: JobMode;
      window_start: string;
      window_end: string;
      address_text: string;
      pincode: string;
      location_lat?: number | null;
      location_lng?: number | null;
      equipment_summary?: string | null;
      notes?: string | null;
      confirmation_text?: string;
      mark_done_message_ids?: string[];
    }
  | {
      action: 'MARK_REMINDER_SENT';
      job_id: string;
      text?: string;
      template?: AgentTemplatePayload;
    };

export type ParseActionResult =
  | { ok: true; value: AgentActionPayload }
  | { ok: false; message: string };

const DISPATCH_STATUSES = new Set(['processing', 'done', 'skipped']);

function parseOptionalIdList(
  raw: unknown,
  field: string,
): { ok: true; ids: string[] | undefined } | { ok: false; message: string } {
  if (raw === undefined) return { ok: true, ids: undefined };
  if (!Array.isArray(raw)) {
    return { ok: false, message: `'${field}' must be an array of message UUIDs` };
  }
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !isUuid(item)) {
      return { ok: false, message: `'${field}' must contain valid UUIDs` };
    }
    ids.push(item);
  }
  return { ok: true, ids };
}

function parseTemplatePayload(
  raw: unknown,
):
  | { ok: true; value: AgentTemplatePayload | undefined }
  | { ok: false; message: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: "'template' must be an object" };
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    return { ok: false, message: "'template.name' is required" };
  }
  let language: string | undefined;
  if (obj.language !== undefined) {
    if (typeof obj.language !== 'string' || !obj.language.trim()) {
      return { ok: false, message: "'template.language' must be a non-empty string" };
    }
    language = obj.language.trim();
  }
  let params: string[] | Record<string, unknown> | undefined;
  if (obj.params !== undefined) {
    if (Array.isArray(obj.params)) {
      if (!obj.params.every((p) => typeof p === 'string')) {
        return {
          ok: false,
          message: "'template.params' array entries must be strings",
        };
      }
      params = obj.params as string[];
    } else if (obj.params && typeof obj.params === 'object') {
      params = obj.params as Record<string, unknown>;
    } else {
      return {
        ok: false,
        message: "'template.params' must be a string array or structured object",
      };
    }
  }
  return { ok: true, value: { name, language, params } };
}

export function toSendTemplateParams(template: AgentTemplatePayload): {
  templateName: string;
  templateLanguage: string | null;
  templateParams: string[] | undefined;
  templateMessageParams: unknown;
} {
  return {
    templateName: template.name,
    templateLanguage: template.language ?? null,
    templateParams: Array.isArray(template.params) ? template.params : undefined,
    templateMessageParams:
      template.params && !Array.isArray(template.params)
        ? template.params
        : undefined,
  };
}

function optionalTrimmedString(
  raw: unknown,
  field: string,
): { ok: true; value: string | undefined } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'string') {
    return { ok: false, message: `'${field}' must be a string` };
  }
  const trimmed = raw.trim();
  return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
}

function optionalFiniteNumber(
  raw: unknown,
  field: string,
): { ok: true; value: number | null | undefined } | { ok: false; message: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, message: `'${field}' must be a finite number` };
  }
  return { ok: true, value: raw };
}

export function parseAgentActionBody(raw: unknown): ParseActionResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Request body must be a JSON object' };
  }
  const body = raw as Record<string, unknown>;
  const action = body.action;

  switch (action) {
    case 'MARK_DISPATCH_STATUS': {
      const idsRes = parseOptionalIdList(body.message_ids, 'message_ids');
      if (!idsRes.ok) return idsRes;
      if (!idsRes.ids || idsRes.ids.length === 0) {
        return {
          ok: false,
          message: "'message_ids' must be a non-empty array of UUIDs",
        };
      }
      if (
        typeof body.status !== 'string' ||
        !DISPATCH_STATUSES.has(body.status)
      ) {
        return {
          ok: false,
          message: "'status' must be one of: processing, done, skipped",
        };
      }
      return {
        ok: true,
        value: {
          action: 'MARK_DISPATCH_STATUS',
          message_ids: idsRes.ids,
          status: body.status as Extract<
            AiDispatchStatus,
            'processing' | 'done' | 'skipped'
          >,
        },
      };
    }

    case 'SEND_REPLY': {
      if (
        typeof body.conversation_id !== 'string' ||
        !isUuid(body.conversation_id)
      ) {
        return { ok: false, message: "'conversation_id' must be a valid UUID" };
      }
      const textRes = optionalTrimmedString(body.text, 'text');
      if (!textRes.ok) return textRes;
      const tplRes = parseTemplatePayload(body.template);
      if (!tplRes.ok) return tplRes;
      if (textRes.value && tplRes.value) {
        return {
          ok: false,
          message: "Provide either 'text' or 'template', not both",
        };
      }
      if (!textRes.value && !tplRes.value) {
        return {
          ok: false,
          message: "Either 'text' or 'template' is required",
        };
      }
      const doneRes = parseOptionalIdList(
        body.mark_done_message_ids,
        'mark_done_message_ids',
      );
      if (!doneRes.ok) return doneRes;
      return {
        ok: true,
        value: {
          action: 'SEND_REPLY',
          conversation_id: body.conversation_id,
          text: textRes.value,
          template: tplRes.value,
          mark_done_message_ids: doneRes.ids,
        },
      };
    }

    case 'PAUSE_AND_ESCALATE': {
      if (
        typeof body.conversation_id !== 'string' ||
        !isUuid(body.conversation_id)
      ) {
        return { ok: false, message: "'conversation_id' must be a valid UUID" };
      }
      const summary =
        typeof body.handoff_summary === 'string'
          ? body.handoff_summary.trim()
          : '';
      if (!summary) {
        return { ok: false, message: "'handoff_summary' is required" };
      }
      const optReply = optionalTrimmedString(
        body.optional_reply_text,
        'optional_reply_text',
      );
      if (!optReply.ok) return optReply;
      const doneRes = parseOptionalIdList(
        body.mark_done_message_ids,
        'mark_done_message_ids',
      );
      if (!doneRes.ok) return doneRes;
      return {
        ok: true,
        value: {
          action: 'PAUSE_AND_ESCALATE',
          conversation_id: body.conversation_id,
          handoff_summary: summary,
          optional_reply_text: optReply.value,
          mark_done_message_ids: doneRes.ids,
        },
      };
    }

    case 'CREATE_SERVICE_JOB': {
      if (
        typeof body.conversation_id !== 'string' ||
        !isUuid(body.conversation_id)
      ) {
        return { ok: false, message: "'conversation_id' must be a valid UUID" };
      }
      let catalogId: string | null = null;
      if (body.catalog_id !== undefined && body.catalog_id !== null) {
        if (typeof body.catalog_id !== 'string' || !isUuid(body.catalog_id)) {
          return {
            ok: false,
            message: "'catalog_id' must be a valid UUID or null",
          };
        }
        catalogId = body.catalog_id;
      }
      let jobMode: JobMode | undefined;
      if (body.job_mode !== undefined) {
        if (body.job_mode !== 'dispatch' && body.job_mode !== 'site_survey') {
          return {
            ok: false,
            message: "'job_mode' must be 'dispatch' or 'site_survey'",
          };
        }
        jobMode = body.job_mode;
      }
      const ws =
        typeof body.window_start === 'string' ? body.window_start.trim() : '';
      const we =
        typeof body.window_end === 'string' ? body.window_end.trim() : '';
      const wsMs = Date.parse(ws);
      const weMs = Date.parse(we);
      if (!ws || !we || !Number.isFinite(wsMs) || !Number.isFinite(weMs)) {
        return {
          ok: false,
          message: "'window_start' and 'window_end' must be valid ISO timestamps",
        };
      }
      if (weMs <= wsMs) {
        return {
          ok: false,
          message: "'window_end' must be strictly after 'window_start'",
        };
      }
      const addressText =
        typeof body.address_text === 'string' ? body.address_text.trim() : '';
      if (!addressText) {
        return { ok: false, message: "'address_text' is required" };
      }
      const pincode =
        typeof body.pincode === 'string' ? body.pincode.trim() : '';
      if (!pincode) {
        return { ok: false, message: "'pincode' is required" };
      }
      const latRes = optionalFiniteNumber(body.location_lat, 'location_lat');
      if (!latRes.ok) return latRes;
      const lngRes = optionalFiniteNumber(body.location_lng, 'location_lng');
      if (!lngRes.ok) return lngRes;
      const equipRes = optionalTrimmedString(
        body.equipment_summary,
        'equipment_summary',
      );
      if (!equipRes.ok) return equipRes;
      const notesRes = optionalTrimmedString(body.notes, 'notes');
      if (!notesRes.ok) return notesRes;
      const confirmRes = optionalTrimmedString(
        body.confirmation_text,
        'confirmation_text',
      );
      if (!confirmRes.ok) return confirmRes;
      const doneRes = parseOptionalIdList(
        body.mark_done_message_ids,
        'mark_done_message_ids',
      );
      if (!doneRes.ok) return doneRes;

      return {
        ok: true,
        value: {
          action: 'CREATE_SERVICE_JOB',
          conversation_id: body.conversation_id,
          catalog_id: catalogId,
          job_mode: jobMode,
          window_start: new Date(wsMs).toISOString(),
          window_end: new Date(weMs).toISOString(),
          address_text: addressText,
          pincode,
          location_lat: latRes.value ?? null,
          location_lng: lngRes.value ?? null,
          equipment_summary: equipRes.value ?? null,
          notes: notesRes.value ?? null,
          confirmation_text: confirmRes.value,
          mark_done_message_ids: doneRes.ids,
        },
      };
    }

    case 'MARK_REMINDER_SENT': {
      if (typeof body.job_id !== 'string' || !isUuid(body.job_id)) {
        return { ok: false, message: "'job_id' must be a valid UUID" };
      }
      const textRes = optionalTrimmedString(body.text, 'text');
      if (!textRes.ok) return textRes;
      const tplRes = parseTemplatePayload(body.template);
      if (!tplRes.ok) return tplRes;
      if (textRes.value && tplRes.value) {
        return {
          ok: false,
          message: "Provide either 'text' or 'template', not both",
        };
      }
      return {
        ok: true,
        value: {
          action: 'MARK_REMINDER_SENT',
          job_id: body.job_id,
          text: textRes.value,
          template: tplRes.value,
        },
      };
    }

    default:
      return {
        ok: false,
        message:
          "'action' must be one of: MARK_DISPATCH_STATUS, SEND_REPLY, PAUSE_AND_ESCALATE, CREATE_SERVICE_JOB, MARK_REMINDER_SENT",
      };
  }
}

/**
 * Verify ownership of `messageIds` for `accountId` via `conversations!inner`.
 * Safe to run in parallel with other pre-flight reads before any mutation.
 */
export async function resolveOwnedMessageIds(
  db: SupabaseClient,
  accountId: string,
  messageIds: readonly string[] | undefined,
): Promise<string[]> {
  if (!messageIds || messageIds.length === 0) return [];
  const uniqueIds = [...new Set(messageIds.filter((id) => isUuid(id)))];
  if (uniqueIds.length === 0) return [];

  const { data: ownedRows, error: lookupErr } = await db
    .from('messages')
    .select('id, conversation:conversations!inner(account_id)')
    .in('id', uniqueIds)
    .eq('conversation.account_id', accountId);

  if (lookupErr) {
    throw new Error(`Failed to verify message ownership: ${lookupErr.message}`);
  }

  return (ownedRows ?? []).map((r) => r.id as string);
}

/**
 * Update `messages.ai_dispatch_status` for pre-verified `ownedIds`.
 */
export async function updateOwnedMessagesDispatchStatus(
  db: SupabaseClient,
  ownedIds: readonly string[],
  status: Extract<AiDispatchStatus, 'processing' | 'done' | 'skipped'>,
): Promise<string[]> {
  if (ownedIds.length === 0) return [];

  const { error: updateErr } = await db
    .from('messages')
    .update({ ai_dispatch_status: status })
    .in('id', [...ownedIds]);

  if (updateErr) {
    throw new Error(`Failed to update dispatch status: ${updateErr.message}`);
  }

  return [...ownedIds];
}

/**
 * Update `messages.ai_dispatch_status` strictly for rows belonging to
 * `accountId` (verified via an inner join on `conversations.account_id`).
 * Returns the UUIDs actually updated.
 */
export async function markMessagesDispatchStatus(
  db: SupabaseClient,
  accountId: string,
  messageIds: readonly string[] | undefined,
  status: Extract<AiDispatchStatus, 'processing' | 'done' | 'skipped'>,
): Promise<string[]> {
  const ownedIds = await resolveOwnedMessageIds(db, accountId, messageIds);
  return updateOwnedMessagesDispatchStatus(db, ownedIds, status);
}
