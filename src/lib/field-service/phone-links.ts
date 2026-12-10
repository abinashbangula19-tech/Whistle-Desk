import { normalizePhone } from "@/lib/whatsapp/phone-utils";

/**
 * Build a safe `tel:` href for one-tap calling from field-service cards.
 * Preserves a leading `+` when the raw input carried one or when more than
 * 10 digits indicate an international number; returns `null` if no digits exist.
 */
export function buildCallHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  const digits = normalizePhone(trimmed);
  if (!digits) return null;
  if (trimmed.startsWith("+") || digits.length > 10) {
    return `tel:+${digits}`;
  }
  return `tel:${digits}`;
}

/**
 * Build a safe `https://wa.me/<digits>` href with non-digit characters stripped.
 */
export function buildWhatsAppHref(
  phone: string | null | undefined,
): string | null {
  if (!phone) return null;
  const digits = normalizePhone(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}`;
}
