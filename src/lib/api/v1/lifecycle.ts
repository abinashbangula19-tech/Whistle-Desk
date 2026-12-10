import { isUuid } from '@/lib/api/v1/pagination';

export const LIFECYCLE_EVENT_TYPES = [
  'PRE_VISIT_REMINDER',
  'STALE_LEAD_NUDGE',
  'POST_SERVICE_FOLLOWUP',
] as const;

export type LifecycleEventType = (typeof LIFECYCLE_EVENT_TYPES)[number];

const LIFECYCLE_EVENT_TYPE_SET = new Set<string>(LIFECYCLE_EVENT_TYPES);
const MAX_MESSAGE_TEXT_LENGTH = 4096;

export interface LifecycleDueCandidate {
  account_id: string;
  event_type: LifecycleEventType;
  entity_id: string;
  conversation_id: string;
  contact_name: string | null;
  phone: string | null;
  window_open_24h: boolean;
  ai_autoreply_disabled: boolean;
  equipment_summary: string | null;
  address_text: string | null;
  slot_ist: string | null;
  window_start: string | null;
  window_end: string | null;
}

export interface LifecycleSendPayload {
  account_id: string;
  event_type: LifecycleEventType;
  entity_id: string;
  conversation_id: string;
  message_text: string;
}

export type ParseLifecycleSendResult =
  | { ok: true; value: LifecycleSendPayload }
  | { ok: false; message: string };

/**
 * Format a UTC ISO window (`windowStart`..`windowEnd`) in `Asia/Kolkata`
 * for WhatsApp reminder and follow-up templates.
 */
export function formatIstSlot(
  windowStart: string | null | undefined,
  windowEnd: string | null | undefined,
): string | null {
  if (!windowStart || !windowEnd) return null;
  const start = new Date(windowStart);
  const end = new Date(windowEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }

  const datePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(start);

  const timeFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return `${datePart}, ${timeFmt.format(start)} – ${timeFmt.format(end)} IST`;
}

export function parseLifecycleSendBody(raw: unknown): ParseLifecycleSendResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Request body must be a JSON object' };
  }
  const body = raw as Record<string, unknown>;

  if (typeof body.account_id !== 'string' || !isUuid(body.account_id)) {
    return { ok: false, message: "'account_id' must be a valid UUID" };
  }
  if (
    typeof body.event_type !== 'string' ||
    !LIFECYCLE_EVENT_TYPE_SET.has(body.event_type)
  ) {
    return {
      ok: false,
      message: `'event_type' must be one of: ${LIFECYCLE_EVENT_TYPES.join(', ')}`,
    };
  }
  if (typeof body.entity_id !== 'string' || !isUuid(body.entity_id)) {
    return { ok: false, message: "'entity_id' must be a valid UUID" };
  }
  if (
    typeof body.conversation_id !== 'string' ||
    !isUuid(body.conversation_id)
  ) {
    return { ok: false, message: "'conversation_id' must be a valid UUID" };
  }

  const messageText =
    typeof body.message_text === 'string' ? body.message_text.trim() : '';
  if (!messageText) {
    return { ok: false, message: "'message_text' must be a non-empty string" };
  }
  if (messageText.length > MAX_MESSAGE_TEXT_LENGTH) {
    return {
      ok: false,
      message: `'message_text' must be at most ${MAX_MESSAGE_TEXT_LENGTH} characters`,
    };
  }

  return {
    ok: true,
    value: {
      account_id: body.account_id,
      event_type: body.event_type as LifecycleEventType,
      entity_id: body.entity_id,
      conversation_id: body.conversation_id,
      message_text: messageText,
    },
  };
}
