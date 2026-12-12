'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  CalendarCheck2,
  CalendarClock,
  Check,
  Copy,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  Pencil,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import {
  createLibrary,
  defineComponent,
  useIsStreaming,
  useTriggerAction,
  type ComponentRenderProps,
} from '@openuidev/react-lang';

import { PropertyThumbnail } from '@/components/real-estate/property-thumbnail';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  buildCallHref,
  buildWhatsAppHref,
} from '@/lib/field-service/phone-links';
import {
  DEFAULT_TIMEZONE,
  windowSlotToRangeIso,
} from '@/lib/field-service/schedule';
import {
  formatAreaSqft,
  formatInrPrice,
  LEAD_TEMPERATURE_META,
  PROPERTY_TYPE_LABELS,
  VISIT_STATUS_META,
} from '@/lib/real-estate/format';
import {
  BudgetComparisonTablePropsSchema,
  CopilotSectionPropsSchema,
  FollowUpDraftCardPropsSchema,
  LeadScorecardPropsSchema,
  PropertyMatchCardPropsSchema,
  REAL_ESTATE_COMPONENT_GROUPS,
  SiteVisitProposalPropsSchema,
  type BudgetComparisonTableProps,
  type CopilotSectionProps,
  type FollowUpDraftCardProps,
  type LeadScorecardProps,
  type PropertyMatchCardProps,
  type SiteVisitProposalProps,
} from '@/lib/openui/real-estate-schema';
import { cn } from '@/lib/utils';
import type { PropertyType } from '@/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toValidUuidOrNull(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && UUID_RE.test(trimmed) ? trimmed : null;
}

function formatPricePerSqft(
  budgetInr: number | undefined,
  areaSqft: number | undefined,
): string | null {
  if (
    typeof budgetInr !== 'number' ||
    !Number.isFinite(budgetInr) ||
    budgetInr <= 0 ||
    typeof areaSqft !== 'number' ||
    !Number.isFinite(areaSqft) ||
    areaSqft <= 0
  ) {
    return null;
  }
  return `₹${Math.round(budgetInr / areaSqft).toLocaleString('en-IN')}/sq.ft`;
}

function PropertyMatchCardView({
  props,
  bindSource,
}: ComponentRenderProps<PropertyMatchCardProps>) {
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();

  const priceLabel = formatInrPrice(props.budgetInr, props.listingType);
  const areaLabel = formatAreaSqft(props.areaSqft);
  const rateLabel = formatPricePerSqft(props.budgetInr, props.areaSqft);
  const propTypeLabel =
    props.propertyType && props.propertyType in PROPERTY_TYPE_LABELS
      ? PROPERTY_TYPE_LABELS[props.propertyType as PropertyType]
      : props.propertyType;

  return (
    <article
      {...bindSource?.()}
      className="group/card overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-col sm:flex-row">
        <PropertyThumbnail
          src={props.thumbnailUrl}
          alt={props.title || 'Property'}
          aspect="4/3"
          className="w-full shrink-0 border-b border-border/80 sm:w-44 sm:border-r sm:border-b-0"
        />

        <div className="flex min-w-0 flex-1 flex-col p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {props.listingType ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em]',
                    props.listingType === 'buy'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-terracotta text-white',
                  )}
                >
                  {props.listingType}
                </span>
              ) : null}
              {propTypeLabel ? (
                <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {propTypeLabel}
                </span>
              ) : null}
            </div>

            {props.reraId ? (
              <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                <ShieldCheck className="h-3 w-3 text-primary" />
                {props.reraId}
              </span>
            ) : null}
          </div>

          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
            <h4
              {...bindSource?.('title')}
              className="text-sm font-medium text-foreground"
            >
              {props.title}
            </h4>
            {priceLabel ? (
              <span
                {...bindSource?.('budgetInr')}
                className="font-display text-2xl font-normal tabular-nums text-primary"
              >
                {priceLabel}
              </span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
            {props.locality ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3 shrink-0" />
                {props.locality}
              </span>
            ) : null}
            {props.bhk ? (
              <span className="font-medium text-foreground/85">{props.bhk}</span>
            ) : null}
            {areaLabel ? <span className="tabular-nums">{areaLabel}</span> : null}
            {rateLabel ? (
              <span className="tabular-nums text-muted-foreground">
                ({rateLabel})
              </span>
            ) : null}
          </div>

          {props.rationale ? (
            <p
              {...bindSource?.('rationale')}
              className="mt-2.5 text-xs leading-relaxed text-muted-foreground"
            >
              {props.rationale}
            </p>
          ) : null}

          <div className="mt-3 flex items-center justify-end border-t border-border/70 pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isStreaming}
              onClick={() =>
                void triggerAction(
                  `Propose a site visit for ${props.title}`,
                  undefined,
                  {
                    type: 'propose_visit',
                    params: {
                      catalogId: props.catalogId ?? null,
                      title: props.title,
                      locality: props.locality,
                      pincode: props.pincode ?? null,
                      listingType: props.listingType,
                      budgetInr: props.budgetInr,
                      bhk: props.bhk,
                    },
                  },
                )
              }
              className="border-primary/25 bg-primary-soft text-primary hover:bg-primary-soft-2"
            >
              <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
              Propose Visit
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}

function LeadScorecardView({
  props,
  bindSource,
}: ComponentRenderProps<LeadScorecardProps>) {
  const tempMeta = props.leadTemperature
    ? LEAD_TEMPERATURE_META[props.leadTemperature]
    : null;
  const statusMeta = props.visitStatus
    ? VISIT_STATUS_META[props.visitStatus]
    : null;
  const callHref = buildCallHref(props.phone);
  const waHref = buildWhatsAppHref(props.phone);
  const convUuid = toValidUuidOrNull(props.conversationId);

  return (
    <article
      {...bindSource?.()}
      className="rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4
            {...bindSource?.('buyerName')}
            className="truncate text-sm font-medium text-foreground"
          >
            {props.buyerName}
          </h4>
          {props.phone ? (
            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
              {props.phone}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {tempMeta ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                tempMeta.pillClass,
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', tempMeta.dotClass)} />
              {tempMeta.label}
            </span>
          ) : null}
          {statusMeta ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                statusMeta.pillClass,
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', statusMeta.dotClass)} />
              {statusMeta.label}
            </span>
          ) : null}
        </div>
      </div>

      <p
        {...bindSource?.('requirement')}
        className="mt-2.5 text-xs leading-relaxed text-foreground/90"
      >
        {props.requirement}
      </p>

      {(props.propertyName || props.assignedBroker) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/70 pt-2.5 text-xs text-muted-foreground">
          {props.propertyName ? (
            <span>
              Property:{' '}
              <strong className="font-medium text-foreground">
                {props.propertyName}
              </strong>
            </span>
          ) : null}
          {props.assignedBroker ? (
            <span>
              Broker:{' '}
              <strong className="font-medium text-foreground">
                {props.assignedBroker}
              </strong>
            </span>
          ) : null}
        </div>
      )}

      {(callHref || waHref || convUuid) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
          {callHref ? (
            <a
              href={callHref}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Phone className="h-3 w-3 text-primary" />
              Call
            </a>
          ) : null}
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-primary/25 bg-primary-soft px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary-soft-2"
            >
              <MessageCircle className="h-3 w-3" />
              WhatsApp
            </a>
          ) : null}
          {convUuid ? (
            <Link
              href={`/inbox?c=${encodeURIComponent(convUuid)}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <MessageSquare className="h-3 w-3 text-muted-foreground" />
              Open Inbox
            </Link>
          ) : null}
        </div>
      )}
    </article>
  );
}

function BudgetComparisonTableView({
  props,
  bindSource,
}: ComponentRenderProps<BudgetComparisonTableProps>) {
  const rows = Array.isArray(props.rows) ? props.rows : [];

  return (
    <div
      {...bindSource?.()}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      {props.caption ? (
        <div className="border-b border-border bg-muted/35 px-4 py-2.5">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {props.caption}
          </p>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
              <th className="px-4 py-2.5">Property</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">BHK</th>
              <th className="px-3 py-2.5 text-right">Price</th>
              <th className="px-3 py-2.5 text-right">₹/sq.ft</th>
              <th className="px-3 py-2.5">Locality</th>
              <th className="px-4 py-2.5">RERA</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/80">
            {rows.map((row, idx) => {
              const price = formatInrPrice(row.budgetInr, row.listingType);
              const rate = formatPricePerSqft(row.budgetInr, row.areaSqft);
              return (
                <tr key={`${row.title}-${idx}`} className="hover:bg-muted/20">
                  <td className="px-4 py-3 font-medium text-foreground">
                    {row.title}
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                        row.listingType === 'buy'
                          ? 'bg-primary-soft text-primary'
                          : 'bg-terracotta-soft text-terracotta',
                      )}
                    >
                      {row.listingType}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-medium text-foreground">
                    {row.bhk}
                  </td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums text-foreground">
                    {price ?? '—'}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                    {rate ?? '—'}
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">
                    {row.locality}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {row.reraId || '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SiteVisitProposalView({
  props,
  bindSource,
}: ComponentRenderProps<SiteVisitProposalProps>) {
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();

  const [visitDate, setVisitDate] = useState(props.visitDate || '');
  const [windowSlot, setWindowSlot] = useState(props.windowSlot || '15:00-17:00');
  const [addressText, setAddressText] = useState(props.addressText || '');
  const [pincode, setPincode] = useState(props.pincode || '');
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bookedJobId, setBookedJobId] = useState<string | null>(null);

  const effectiveDate = visitDate || props.visitDate || '';
  const effectiveWindow = windowSlot || props.windowSlot || '';
  const effectiveAddress = addressText || props.addressText || '';
  const effectivePincode = pincode || props.pincode || '';
  const needsInput =
    editing ||
    !effectiveDate ||
    !effectiveWindow ||
    !effectiveAddress ||
    !effectivePincode;

  const handleConfirm = async () => {
    setErrorMsg(null);
    const converted = windowSlotToRangeIso(
      effectiveDate,
      effectiveWindow,
      DEFAULT_TIMEZONE,
    );
    if (!converted) {
      setEditing(true);
      setErrorMsg('Enter a valid date (YYYY-MM-DD) and slot (HH:MM-HH:MM).');
      return;
    }
    if (!effectiveAddress.trim() || !effectivePincode.trim()) {
      setEditing(true);
      setErrorMsg('Site address and 6-digit pincode are required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: toValidUuidOrNull(props.contactId),
          conversation_id: toValidUuidOrNull(props.conversationId),
          catalog_id: toValidUuidOrNull(props.catalogId),
          job_mode: 'site_survey',
          window_start: converted.window_start,
          window_end: converted.window_end,
          address_text: effectiveAddress.trim(),
          pincode: effectivePincode.trim(),
          equipment_summary: props.requirementSummary?.trim() || undefined,
          assigned_broker: props.assignedBroker?.trim() || undefined,
          lead_temperature: props.leadTemperature ?? 'warm',
          visit_status: 'scheduled',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.error === 'SLOT_FULL') {
          setEditing(true);
          setErrorMsg('That arrival window is full. Pick another time slot.');
        } else if (data?.error === 'OUT_OF_SERVICE_AREA') {
          setEditing(true);
          setErrorMsg(
            `Pincode "${effectivePincode.trim()}" is outside your serviceable area.`,
          );
        } else {
          setErrorMsg(data?.error ?? 'Failed to book site visit');
        }
        return;
      }

      const jobId = String(data?.job?.id ?? 'scheduled');
      setBookedJobId(jobId);
      setEditing(false);
      void triggerAction(
        `Confirmed site visit for ${props.propertyTitle}`,
        undefined,
        {
          type: 'visit_booked',
          params: { jobId, propertyTitle: props.propertyTitle },
        },
      );
    } catch {
      setErrorMsg('Network error booking site visit');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <article
      {...bindSource?.()}
      className="rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Site Visit Proposal
          </p>
          <h4 className="mt-0.5 text-sm font-medium text-foreground">
            {props.propertyTitle}
          </h4>
          {props.buyerName ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Buyer: <span className="text-foreground">{props.buyerName}</span>
              {props.assignedBroker ? ` · Broker: ${props.assignedBroker}` : ''}
            </p>
          ) : null}
        </div>

        {!bookedJobId ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={isStreaming || submitting}
            onClick={() => {
              if (!visitDate) setVisitDate(props.visitDate || '');
              if (!windowSlot) setWindowSlot(props.windowSlot || '15:00-17:00');
              if (!addressText) setAddressText(props.addressText || '');
              if (!pincode) setPincode(props.pincode || '');
              setEditing((prev) => !prev);
            }}
          >
            <Pencil className="mr-1 h-3 w-3" />
            {editing ? 'Done' : 'Edit'}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-border/80 bg-muted/35 p-3 text-xs">
        <div>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Slot (IST)
          </span>
          <p className="mt-0.5 font-medium tabular-nums text-foreground">
            {effectiveDate || '—'} · {effectiveWindow || '—'}
          </p>
        </div>
        <div>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Location
          </span>
          <p className="mt-0.5 truncate text-foreground">
            {effectiveAddress || '—'}
            {effectivePincode ? (
              <span className="tabular-nums text-muted-foreground">
                {' '}
                · {effectivePincode}
              </span>
            ) : null}
          </p>
        </div>
      </div>

      {needsInput && !bookedJobId ? (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-[11px]">Date</Label>
            <Input
              type="date"
              value={effectiveDate}
              onChange={(e) => setVisitDate(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">Window (HH:MM-HH:MM)</Label>
            <Input
              value={effectiveWindow}
              onChange={(e) => setWindowSlot(e.target.value)}
              placeholder="15:00-17:00"
              className="h-8 text-xs tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">Site Address</Label>
            <Input
              value={effectiveAddress}
              onChange={(e) => setAddressText(e.target.value)}
              placeholder="Locality / street address"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">Pincode</Label>
            <Input
              value={effectivePincode}
              onChange={(e) => setPincode(e.target.value)}
              placeholder="769004"
              className="h-8 text-xs tabular-nums"
            />
          </div>
        </div>
      ) : null}

      {errorMsg ? (
        <p className="mt-2.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          {errorMsg}
        </p>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
        {bookedJobId ? (
          <div className="flex w-full items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
              <CalendarCheck2 className="h-4 w-4" />
              Visit scheduled in Site Visits
            </span>
            <Link
              href="/jobs"
              className="text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              View Desk
            </Link>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={isStreaming || submitting}
            onClick={() => void handleConfirm()}
            className="ml-auto"
          >
            {submitting ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Booking...
              </>
            ) : (
              <>
                <CalendarCheck2 className="mr-1.5 h-3.5 w-3.5" />
                Confirm &amp; Book Visit
              </>
            )}
          </Button>
        )}
      </div>
    </article>
  );
}

function FollowUpDraftCardView({
  props,
  bindSource,
}: ComponentRenderProps<FollowUpDraftCardProps>) {
  const triggerAction = useTriggerAction();
  const [copied, setCopied] = useState(false);

  const convUuid = toValidUuidOrNull(props.conversationId);
  const waHref = buildWhatsAppHref(props.phone);
  const chatHref = convUuid
    ? `/inbox?c=${encodeURIComponent(convUuid)}`
    : waHref ?? '/inbox';
  const isExternalChat = !convUuid && Boolean(waHref);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.messageText || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      void triggerAction(`Copied follow-up for ${props.buyerName}`, undefined, {
        type: 'copy_followup',
        params: { buyerName: props.buyerName },
      });
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  };

  return (
    <article
      {...bindSource?.()}
      className="rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">
            Follow-Up Draft · {props.buyerName}
          </p>
          {props.contextLabel ? (
            <p className="text-[11px] text-muted-foreground">
              {props.contextLabel}
            </p>
          ) : null}
        </div>
        {props.language ? (
          <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {props.language}
          </span>
        ) : null}
      </div>

      <blockquote
        {...bindSource?.('messageText')}
        className="mt-2.5 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-foreground"
      >
        {props.messageText}
      </blockquote>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => void handleCopy()}
        >
          {copied ? (
            <>
              <Check className="mr-1 h-3 w-3 text-primary" />
              Copied
            </>
          ) : (
            <>
              <Copy className="mr-1 h-3 w-3" />
              Copy
            </>
          )}
        </Button>

        {isExternalChat ? (
          <a
            href={chatHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-6 items-center gap-1 rounded-[min(var(--radius-md),10px)] border border-primary/25 bg-primary-soft px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary-soft-2"
          >
            <MessageCircle className="h-3 w-3" />
            Open Chat
          </a>
        ) : (
          <Link
            href={chatHref}
            className="inline-flex h-6 items-center gap-1 rounded-[min(var(--radius-md),10px)] border border-primary/25 bg-primary-soft px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary-soft-2"
          >
            <MessageSquare className="h-3 w-3" />
            Open Chat
          </Link>
        )}
      </div>
    </article>
  );
}

function CopilotSectionView({
  props,
  renderNode,
  bindSource,
}: ComponentRenderProps<CopilotSectionProps>) {
  return (
    <section {...bindSource?.()} className="space-y-4">
      <div className="border-b border-border pb-3">
        <h3
          {...bindSource?.('heading')}
          className="font-display text-2xl font-normal tracking-normal text-foreground"
        >
          {props.heading}
        </h3>
        {props.summary ? (
          <p
            {...bindSource?.('summary')}
            className="mt-1 text-xs leading-relaxed text-muted-foreground"
          >
            {props.summary}
          </p>
        ) : null}
      </div>

      <div className="space-y-3">{renderNode(props.children)}</div>
    </section>
  );
}

export const PropertyMatchCard = defineComponent({
  name: 'PropertyMatchCard',
  description:
    'Architectural card showcasing a single matching property listing with photo, ₹ price, BHK, carpet area, RERA badge, broker rationale, and a Propose Visit button.',
  props: PropertyMatchCardPropsSchema,
  component: PropertyMatchCardView,
});

export const LeadScorecard = defineComponent({
  name: 'LeadScorecard',
  description:
    'Buyer lead summary card showing buyer name, phone, extracted requirement, Hot/Warm/Cold badge, current visit stage, assigned broker, and Call/WhatsApp actions.',
  props: LeadScorecardPropsSchema,
  component: LeadScorecardView,
});

export const BudgetComparisonTable = defineComponent({
  name: 'BudgetComparisonTable',
  description:
    'Clean editorial table comparing 2 to 4 properties across Price (₹), ₹/sq.ft, BHK, Locality, Listing Type, and RERA ID.',
  props: BudgetComparisonTablePropsSchema,
  component: BudgetComparisonTableView,
});

export const SiteVisitProposal = defineComponent({
  name: 'SiteVisitProposal',
  description:
    'Interactive booking proposal card for confirming and scheduling a real estate site visit into Whistle-Desk.',
  props: SiteVisitProposalPropsSchema,
  component: SiteVisitProposalView,
});

export const FollowUpDraftCard = defineComponent({
  name: 'FollowUpDraftCard',
  description:
    'WhatsApp follow-up message draft card in Hinglish or English with one-tap Copy and Open Chat actions.',
  props: FollowUpDraftCardPropsSchema,
  component: FollowUpDraftCardView,
});

export const CopilotSection = defineComponent({
  name: 'CopilotSection',
  description:
    'Root editorial section container with a serif heading, grounded summary, and Real Estate child cards.',
  props: CopilotSectionPropsSchema,
  component: CopilotSectionView,
});

export const realEstateLibrary = createLibrary({
  id: 'whistle-desk-real-estate',
  root: 'CopilotSection',
  components: [
    CopilotSection,
    PropertyMatchCard,
    LeadScorecard,
    BudgetComparisonTable,
    SiteVisitProposal,
    FollowUpDraftCard,
  ],
  componentGroups: REAL_ESTATE_COMPONENT_GROUPS,
});
