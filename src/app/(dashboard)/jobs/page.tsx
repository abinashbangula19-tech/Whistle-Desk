'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';

import { PropertyThumbnail } from '@/components/real-estate/property-thumbnail';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import {
  buildCallHref,
  buildWhatsAppHref,
} from '@/lib/field-service/phone-links';
import {
  DEFAULT_TIMEZONE,
  DEFAULT_WORKING_WINDOWS,
  formatJobWindow,
  getZonedDateString,
  windowSlotToRangeIso,
  type JobsRange,
} from '@/lib/field-service/schedule';
import {
  formatAreaSqft,
  formatInrPrice,
  LEAD_TEMPERATURE_META,
  resolveEffectiveVisitStatus,
  VISIT_STATUS_META,
} from '@/lib/real-estate/format';
import {
  LEAD_TEMPERATURES,
  syncVisitStatusToJobStatus,
  VISIT_STATUSES,
} from '@/lib/real-estate/validation';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type {
  CatalogItem,
  LeadTemperature,
  ListingType,
  PropertyType,
  ServiceJob,
  VisitStatus,
  WorkingHours,
} from '@/types';

interface HydratedPropertySummary {
  id: string;
  name: string;
  bhk?: string | null;
  budget_inr?: number | null;
  locality?: string | null;
  listing_type?: ListingType | null;
  property_type?: PropertyType | null;
  area_sqft?: number | null;
  thumbnail_url?: string | null;
  rera_id?: string | null;
}

interface HydratedJob extends ServiceJob {
  contact?: { id: string; name: string | null; phone: string } | null;
  catalog?: HydratedPropertySummary | null;
}

interface ContactOption {
  id: string;
  name: string | null;
  phone: string;
}

interface JobsMetrics {
  window_days: number;
  auto_booked_jobs: number;
  auto_booked_value_inr: number;
  ai_replies_sent: number;
  lifecycle_nudges_sent: number;
  human_escalations: number;
}

const RANGE_OPTIONS: { value: JobsRange; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'all', label: 'All' },
];

const TEMP_FILTERS: { value: '' | LeadTemperature; label: string }[] = [
  { value: '', label: 'All Leads' },
  { value: 'hot', label: 'Hot' },
  { value: 'warm', label: 'Warm' },
  { value: 'cold', label: 'Cold' },
];

function VisitStatusDropdown({
  job,
  disabled,
  onSelect,
}: {
  job: HydratedJob;
  disabled: boolean;
  onSelect: (job: HydratedJob, nextVisitStatus: VisitStatus) => void;
}) {
  const effective = resolveEffectiveVisitStatus(job);
  const meta = VISIT_STATUS_META[effective];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Visit status for ${job.contact?.name || 'buyer'}: ${meta.label}`}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
          meta.pillClass,
        )}
      >
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClass)} />
        <span>{meta.label}</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {VISIT_STATUSES.map((statusOption) => {
          const optMeta = VISIT_STATUS_META[statusOption];
          const isCurrent = effective === statusOption;
          return (
            <DropdownMenuItem
              key={statusOption}
              onClick={() => onSelect(job, statusOption)}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="flex items-center gap-2">
                <span className={cn('h-1.5 w-1.5 rounded-full', optMeta.dotClass)} />
                <span>{optMeta.label}</span>
              </span>
              {isCurrent ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LeadTemperatureDropdown({
  job,
  disabled,
  onSelect,
}: {
  job: HydratedJob;
  disabled: boolean;
  onSelect: (job: HydratedJob, nextTemp: LeadTemperature | null) => void;
}) {
  const current = job.lead_temperature ?? null;
  const meta = current ? LEAD_TEMPERATURE_META[current] : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Lead temperature for ${job.contact?.name || 'buyer'}`}
        className={cn(
          'inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
          meta
            ? meta.pillClass
            : 'border-dashed border-border bg-background text-muted-foreground hover:bg-muted',
        )}
      >
        {meta ? (
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClass)} />
        ) : null}
        <span>{meta ? `${meta.label} Lead` : 'Set temp'}</span>
        <ChevronDown className="h-2.5 w-2.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36">
        {LEAD_TEMPERATURES.map((temp) => {
          const optMeta = LEAD_TEMPERATURE_META[temp];
          const active = current === temp;
          return (
            <DropdownMenuItem
              key={temp}
              onClick={() => onSelect(job, temp)}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="flex items-center gap-2">
                <span className={cn('h-1.5 w-1.5 rounded-full', optMeta.dotClass)} />
                <span>{optMeta.label}</span>
              </span>
              {active ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
        {current ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => onSelect(job, null)}
              className="text-xs text-muted-foreground"
            >
              Clear temperature
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function JobsPage() {
  const { accountId } = useAuth();
  const canEditJobs = useCan('send-messages');

  const [range, setRange] = useState<JobsRange>('upcoming');
  const [visitStatusFilter, setVisitStatusFilter] = useState<string>('');
  const [tempFilter, setTempFilter] = useState<'' | LeadTemperature>('');

  const [jobs, setJobs] = useState<HydratedJob[]>([]);
  const [allJobs, setAllJobs] = useState<HydratedJob[]>([]);
  const [timeZone, setTimeZone] = useState<string>(DEFAULT_TIMEZONE);
  const [workingHours, setWorkingHours] = useState<WorkingHours | null>(null);
  const [servicePincodes, setServicePincodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<JobsMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [pendingJobIds, setPendingJobIds] = useState<Record<string, boolean>>({});
  const [brokerDrafts, setBrokerDrafts] = useState<Record<string, string>>({});

  // Modal & property catalog lookup state
  const [modalOpen, setModalOpen] = useState(false);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [allCatalogItems, setAllCatalogItems] = useState<CatalogItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const catalogItems = useMemo(
    () => allCatalogItems.filter((item) => item.is_active),
    [allCatalogItems],
  );

  const availableWindows = useMemo(() => {
    const w = workingHours?.windows;
    return w && w.length > 0 ? w : DEFAULT_WORKING_WINDOWS;
  }, [workingHours]);

  // Modal form state
  const [contactId, setContactId] = useState('');
  const [catalogId, setCatalogId] = useState('');
  const [visitDate, setVisitDate] = useState(() =>
    getZonedDateString(Date.now(), DEFAULT_TIMEZONE),
  );
  const [windowSlot, setWindowSlot] = useState(DEFAULT_WORKING_WINDOWS[0]);
  const [addressText, setAddressText] = useState('');
  const [pincode, setPincode] = useState('');
  const [requirementSummary, setRequirementSummary] = useState('');
  const [assignedBroker, setAssignedBroker] = useState('');
  const [leadTemperature, setLeadTemperature] = useState<LeadTemperature>('warm');
  const [initialVisitStatus, setInitialVisitStatus] =
    useState<VisitStatus>('scheduled');
  const [notes, setNotes] = useState('');

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ range });
      const [filteredRes, allRes] = await Promise.all([
        fetch(`/api/jobs?${params.toString()}`, { cache: 'no-store' }),
        range === 'all'
          ? Promise.resolve(null)
          : fetch('/api/jobs?range=all', { cache: 'no-store' }),
      ]);

      const data = await filteredRes.json().catch(() => ({}));
      if (!filteredRes.ok) {
        toast.error(data?.error ?? 'Failed to load site visits');
        return;
      }

      const nextJobs = (data.jobs ?? []) as HydratedJob[];
      setJobs(nextJobs);
      setTimeZone(data.timezone || DEFAULT_TIMEZONE);
      setWorkingHours(data.working_hours ?? null);
      setServicePincodes(data.service_pincodes ?? []);

      if (allRes) {
        const allData = await allRes.json().catch(() => ({}));
        if (allRes.ok && Array.isArray(allData?.jobs)) {
          setAllJobs(allData.jobs as HydratedJob[]);
        } else {
          setAllJobs(nextJobs);
        }
      } else {
        setAllJobs(nextJobs);
      }

      const drafts: Record<string, string> = {};
      for (const j of nextJobs) {
        drafts[j.id] = j.assigned_tech_name ?? '';
      }
      setBrokerDrafts(drafts);
    } catch {
      toast.error('Network error loading site visits');
    } finally {
      setLoading(false);
    }
  }, [range]);

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    try {
      const res = await fetch('/api/jobs/metrics', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && typeof data === 'object') {
        setMetrics(data as JobsMetrics);
      }
    } catch {
      // Non-blocking summary strip.
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/catalog', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.items)) {
        setAllCatalogItems(data.items as CatalogItem[]);
      }
    } catch {
      // Non-blocking inventory lookup.
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const loadModalOptions = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [contactsRes, catalogRes] = await Promise.allSettled([
      supabase
        .from('contacts')
        .select('id, name, phone')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(200),
      fetch('/api/catalog', { cache: 'no-store' }).then((r) => r.json()),
    ]);

    if (
      contactsRes.status === 'fulfilled' &&
      Array.isArray(contactsRes.value.data)
    ) {
      setContacts(contactsRes.value.data as ContactOption[]);
    }
    if (
      catalogRes.status === 'fulfilled' &&
      Array.isArray(catalogRes.value?.items)
    ) {
      setAllCatalogItems(catalogRes.value.items as CatalogItem[]);
    }
  }, [accountId]);

  const openAddModal = () => {
    setFormError(null);
    setContactId('');
    setCatalogId('');
    setVisitDate(getZonedDateString(Date.now(), timeZone));
    setWindowSlot(availableWindows[0] ?? DEFAULT_WORKING_WINDOWS[0]);
    setAddressText('');
    setPincode('');
    setRequirementSummary('');
    setAssignedBroker('');
    setLeadTemperature('warm');
    setInitialVisitStatus('scheduled');
    setNotes('');
    setModalOpen(true);
    void loadModalOptions();
  };

  const setJobPending = useCallback((jobId: string, pending: boolean) => {
    setPendingJobIds((prev) => {
      if (pending) return { ...prev, [jobId]: true };
      const next = { ...prev };
      delete next[jobId];
      return next;
    });
  }, []);

  const syncUpdatedJob = useCallback((updated: HydratedJob) => {
    setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    setAllJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    setBrokerDrafts((prev) => ({
      ...prev,
      [updated.id]: updated.assigned_tech_name ?? '',
    }));
  }, []);

  const patchJob = async (
    jobId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> => {
    setJobPending(jobId, true);
    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to update site visit');
        return false;
      }
      if (data?.job) {
        syncUpdatedJob(data.job as HydratedJob);
      }
      void loadMetrics();
      return true;
    } catch {
      toast.error('Network error updating site visit');
      return false;
    } finally {
      setJobPending(jobId, false);
    }
  };

  const handleVisitStatusUpdate = useCallback(
    async (job: HydratedJob, nextVisitStatus: VisitStatus) => {
      const current = resolveEffectiveVisitStatus(job);
      if (!canEditJobs || current === nextVisitStatus || pendingJobIds[job.id]) {
        return;
      }
      const previousJob = job;
      const optimistic: HydratedJob = {
        ...job,
        visit_status: nextVisitStatus,
        status: syncVisitStatusToJobStatus(nextVisitStatus),
      };

      syncUpdatedJob(optimistic);
      setJobPending(job.id, true);

      try {
        const res = await fetch(`/api/jobs/${job.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visit_status: nextVisitStatus }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          syncUpdatedJob(previousJob);
          toast.error(data?.error ?? 'Failed to update visit status');
          return;
        }
        if (data?.job) {
          syncUpdatedJob(data.job as HydratedJob);
        }
        void loadMetrics();
      } catch {
        syncUpdatedJob(previousJob);
        toast.error('Network error updating visit status');
      } finally {
        setJobPending(job.id, false);
      }
    },
    [canEditJobs, pendingJobIds, setJobPending, syncUpdatedJob, loadMetrics],
  );

  const handleLeadTempUpdate = useCallback(
    async (job: HydratedJob, nextTemp: LeadTemperature | null) => {
      if (
        !canEditJobs ||
        (job.lead_temperature ?? null) === nextTemp ||
        pendingJobIds[job.id]
      ) {
        return;
      }
      const previousJob = job;
      syncUpdatedJob({ ...job, lead_temperature: nextTemp });
      setJobPending(job.id, true);

      try {
        const res = await fetch(`/api/jobs/${job.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lead_temperature: nextTemp }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          syncUpdatedJob(previousJob);
          toast.error(data?.error ?? 'Failed to update lead temperature');
          return;
        }
        if (data?.job) {
          syncUpdatedJob(data.job as HydratedJob);
        }
      } catch {
        syncUpdatedJob(previousJob);
        toast.error('Network error updating lead temperature');
      } finally {
        setJobPending(job.id, false);
      }
    },
    [canEditJobs, pendingJobIds, setJobPending, syncUpdatedJob],
  );

  const handleBrokerSave = async (job: HydratedJob) => {
    if (!canEditJobs) return;
    const nextVal = (brokerDrafts[job.id] ?? '').trim();
    const prevVal = (job.assigned_tech_name ?? '').trim();
    if (nextVal === prevVal) return;
    const ok = await patchJob(job.id, {
      assigned_broker: nextVal || null,
    });
    if (ok) toast.success('Assigned broker updated');
  };

  const handleCreateVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const converted = windowSlotToRangeIso(visitDate, windowSlot, timeZone);
    if (!converted) {
      setFormError('Select a valid date and visit window.');
      return;
    }
    if (!addressText.trim() || !pincode.trim()) {
      setFormError('Site address and pincode are required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: contactId || null,
          catalog_id: catalogId || null,
          job_mode: 'site_survey',
          window_start: converted.window_start,
          window_end: converted.window_end,
          address_text: addressText.trim(),
          pincode: pincode.trim(),
          equipment_summary: requirementSummary.trim() || undefined,
          assigned_broker: assignedBroker.trim() || undefined,
          lead_temperature: leadTemperature,
          visit_status: initialVisitStatus,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.error === 'SLOT_FULL') {
          const active = data?.details?.active_count;
          const max = data?.details?.max_jobs_per_window;
          setFormError(
            active != null && max != null
              ? `Visit window is full (${active}/${max} visits booked). Pick another slot or date.`
              : 'Visit window is full. Pick another slot or date.',
          );
        } else if (data?.error === 'OUT_OF_SERVICE_AREA') {
          setFormError(
            servicePincodes.length > 0
              ? `Pincode "${pincode.trim()}" is outside your serviceable area (${servicePincodes.join(', ')}).`
              : `Pincode "${pincode.trim()}" is outside your serviceable area.`,
          );
        } else {
          setFormError(data?.error ?? 'Failed to schedule site visit');
        }
        return;
      }

      toast.success('Site visit scheduled');
      setModalOpen(false);
      await Promise.all([loadJobs(), loadMetrics()]);
    } catch {
      setFormError('Network error scheduling site visit');
    } finally {
      setSubmitting(false);
    }
  };

  // Client-side filter for granular visit_status + lead_temperature
  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (visitStatusFilter) {
        if (resolveEffectiveVisitStatus(job) !== visitStatusFilter) return false;
      }
      if (tempFilter) {
        if (job.lead_temperature !== tempFilter) return false;
      }
      return true;
    });
  }, [jobs, visitStatusFilter, tempFilter]);

  // Editorial Ledger Strip aggregates
  const ledger = useMemo(() => {
    const ledgerSource = allJobs.length > 0 ? allJobs : jobs;
    let scheduledCount = 0;
    let hotCount = 0;
    let warmCount = 0;
    let buyVisitBudgetSum = 0;
    let buyVisitCount = 0;

    for (const job of ledgerSource) {
      const eff = resolveEffectiveVisitStatus(job);
      if (eff === 'scheduled' || eff === 'confirmed' || eff === 'rescheduled') {
        scheduledCount += 1;
      }
      if (eff !== 'cancelled' && eff !== 'no_show') {
        if (job.lead_temperature === 'hot') hotCount += 1;
        if (job.lead_temperature === 'warm') warmCount += 1;

        const budget = job.catalog?.budget_inr;
        if (
          typeof budget === 'number' &&
          Number.isFinite(budget) &&
          budget > 0 &&
          job.catalog?.listing_type !== 'rent'
        ) {
          buyVisitBudgetSum += budget;
          buyVisitCount += 1;
        }
      }
    }

    const activeListings = catalogItems.length;
    const buyListings = catalogItems.filter(
      (i) => i.listing_type !== 'rent',
    ).length;
    const rentListings = catalogItems.filter(
      (i) => i.listing_type === 'rent',
    ).length;
    const inventoryBuySum = catalogItems.reduce((sum, item) => {
      if (item.listing_type === 'rent') return sum;
      return sum + (item.budget_inr ?? 0);
    }, 0);

    const pipelineAmount =
      buyVisitBudgetSum > 0 ? buyVisitBudgetSum : inventoryBuySum;
    const pipelineBasis =
      buyVisitCount > 0
        ? `${buyVisitCount} active buy ${buyVisitCount === 1 ? 'visit' : 'visits'}`
        : `${buyListings} active buy ${buyListings === 1 ? 'listing' : 'listings'}`;

    return {
      scheduledCount,
      hotCount,
      warmCount,
      activeListings,
      buyListings,
      rentListings,
      pipelineLabel: formatInrPrice(pipelineAmount, 'buy') ?? '₹0',
      pipelineBasis,
    };
  }, [allJobs, jobs, catalogItems]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Brokerage Desk · {timeZone}
          </p>
          <h2 className="mt-1 font-display text-3xl font-normal tracking-normal text-foreground sm:text-4xl">
            Site Visits
          </h2>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void loadJobs();
              void loadMetrics();
              void loadCatalog();
            }}
            disabled={loading}
          >
            <RefreshCw
              className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')}
            />
            Refresh
          </Button>
          <GatedButton
            type="button"
            size="sm"
            canAct={canEditJobs}
            gateReason="Agents and above can schedule site visits"
            onClick={openAddModal}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Schedule Visit
          </GatedButton>
        </div>
      </div>

      {/* Editorial Ledger Strip */}
      <section
        aria-label="Site visits ledger"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid grid-cols-2 lg:grid-cols-4">
          <div className="border-r border-b border-border px-3.5 py-3 sm:px-5 sm:py-4 lg:border-b-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground sm:text-[11px] sm:tracking-[0.12em]">
              Scheduled Visits
            </p>
            {loading && allJobs.length === 0 ? (
              <Skeleton className="mt-2 h-8 w-14 sm:h-9 sm:w-16" />
            ) : (
              <p className="mt-1.5 font-display text-2xl font-normal tabular-nums text-foreground sm:text-3xl lg:text-4xl">
                {ledger.scheduledCount}
              </p>
            )}
            <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
              {metricsLoading && !metrics
                ? 'WhatsApp AI · 30d'
                : `${metrics?.auto_booked_jobs ?? 0} AI-booked · ${metrics?.window_days ?? 30}d`}
            </p>
          </div>

          <div className="border-b border-border px-3.5 py-3 sm:px-5 sm:py-4 lg:border-r lg:border-b-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground sm:text-[11px] sm:tracking-[0.12em]">
              Hot Leads
            </p>
            {loading && allJobs.length === 0 ? (
              <Skeleton className="mt-2 h-8 w-14 sm:h-9 sm:w-16" />
            ) : (
              <p
                className={cn(
                  'mt-1.5 font-display text-2xl font-normal tabular-nums sm:text-3xl lg:text-4xl',
                  ledger.hotCount > 0 ? 'text-terracotta' : 'text-foreground',
                )}
              >
                {ledger.hotCount}
              </p>
            )}
            <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
              {ledger.warmCount} warm · {metrics?.human_escalations ?? 0} escalated
            </p>
          </div>

          <div className="border-r border-border px-3.5 py-3 sm:px-5 sm:py-4">
            <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground sm:text-[11px] sm:tracking-[0.12em]">
              Active Inventory
            </p>
            <p className="mt-1.5 font-display text-2xl font-normal tabular-nums text-foreground sm:text-3xl lg:text-4xl">
              {ledger.activeListings}
            </p>
            <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
              {ledger.buyListings} buy · {ledger.rentListings} rent
            </p>
          </div>

          <div className="px-3.5 py-3 sm:px-5 sm:py-4">
            <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground sm:text-[11px] sm:tracking-[0.12em]">
              Pipeline Value
            </p>
            {loading && allJobs.length === 0 ? (
              <Skeleton className="mt-2 h-8 w-20 sm:h-9 sm:w-24" />
            ) : (
              <p className="mt-1.5 font-display text-2xl font-normal tabular-nums text-foreground sm:text-3xl lg:text-4xl">
                {ledger.pipelineLabel}
              </p>
            )}
            <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
              {ledger.pipelineBasis}
            </p>
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={cn(
                  'whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3',
                  range === opt.value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1">
            {TEMP_FILTERS.map((opt) => (
              <button
                key={opt.value || 'all'}
                type="button"
                onClick={() => setTempFilter(opt.value)}
                className={cn(
                  'whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                  tempFilter === opt.value
                    ? opt.value === 'hot'
                      ? 'bg-terracotta-soft text-terracotta'
                      : 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Label
            htmlFor="visits-status-filter"
            className="text-xs text-muted-foreground"
          >
            Stage
          </Label>
          <select
            id="visits-status-filter"
            value={visitStatusFilter}
            onChange={(e) => setVisitStatusFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-card px-2.5 text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="">All stages</option>
            {VISIT_STATUSES.map((statusOption) => (
              <option key={statusOption} value={statusOption}>
                {VISIT_STATUS_META[statusOption].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Site Visits Ledger List */}
      {loading ? (
        <div
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
          aria-busy="true"
          aria-label="Loading site visits"
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5"
            >
              <Skeleton className="aspect-[4/3] w-28 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3.5 w-72" />
              </div>
              <Skeleton className="h-7 w-28 rounded-full" />
            </div>
          ))}
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-14 text-center">
          <p className="font-display text-2xl font-normal text-foreground">
            No site visits in this view
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Visits booked by WhatsApp AI or scheduled manually will appear here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {filteredJobs.map((job) => {
            const formatted = formatJobWindow(
              job.window_start,
              job.window_end,
              timeZone,
            );
            const isBusy = Boolean(pendingJobIds[job.id]);
            const priceLabel = formatInrPrice(
              job.catalog?.budget_inr,
              job.catalog?.listing_type,
            );
            const areaLabel = formatAreaSqft(job.catalog?.area_sqft);
            const callHref = buildCallHref(job.contact?.phone);
            const waHref = buildWhatsAppHref(job.contact?.phone);

            return (
              <article
                key={job.id}
                className="group/card grid grid-cols-1 gap-4 p-3.5 transition-colors hover:bg-muted/25 sm:p-5 lg:grid-cols-[minmax(280px,1.35fr)_minmax(210px,1fr)_minmax(230px,1fr)_auto] lg:items-center lg:gap-6"
              >
                {/* Column 1: 4:3 Property Thumbnail & Listing Hierarchy */}
                <div className="flex min-w-0 items-start gap-3">
                  <PropertyThumbnail
                    src={job.catalog?.thumbnail_url}
                    alt={job.catalog?.name || 'Property thumbnail'}
                    aspect="4/3"
                    className="w-20 shrink-0 rounded-lg border border-border/80 sm:w-28"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {job.catalog?.listing_type ? (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                            job.catalog.listing_type === 'buy'
                              ? 'bg-primary-soft text-primary'
                              : 'bg-terracotta-soft text-terracotta',
                          )}
                        >
                          {job.catalog.listing_type}
                        </span>
                      ) : null}
                      {priceLabel ? (
                        <span className="text-sm font-semibold tabular-nums text-foreground">
                          {priceLabel}
                        </span>
                      ) : null}
                    </div>

                    <h3 className="truncate text-sm font-medium text-foreground">
                      {job.catalog?.name || 'General Property Visit'}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {job.catalog?.locality ? (
                        <span>{job.catalog.locality}</span>
                      ) : null}
                      {job.catalog?.bhk ? (
                        <span className="font-medium text-foreground/80">
                          {job.catalog.bhk}
                        </span>
                      ) : null}
                      {areaLabel ? (
                        <span className="tabular-nums">{areaLabel}</span>
                      ) : null}
                    </div>

                    <div className="flex items-start gap-1 text-[11px] text-muted-foreground">
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                      <span className="line-clamp-1">
                        {job.address_text || '—'}
                        {job.pincode ? (
                          <span className="tabular-nums"> · {job.pincode}</span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Column 2: Buyer & Requirement Summary */}
                <div className="min-w-0 space-y-1.5 border-t border-border/60 pt-3 lg:border-t-0 lg:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {job.contact?.name || 'Walk-in Buyer'}
                    </span>
                    <Badge variant="outline" className="text-[10px] font-normal">
                      {job.source === 'whatsapp_ai' ? 'WhatsApp AI' : 'Manual'}
                    </Badge>
                  </div>

                  {job.contact?.phone ? (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {job.contact.phone}
                    </p>
                  ) : null}

                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {job.equipment_summary || 'No buyer preference note'}
                  </p>

                  <div>
                    <LeadTemperatureDropdown
                      job={job}
                      disabled={!canEditJobs || isBusy}
                      onSelect={(target, nextTemp) =>
                        void handleLeadTempUpdate(target, nextTemp)
                      }
                    />
                  </div>
                </div>

                {/* Column 3: Visit Window & Assigned Broker */}
                <div className="min-w-0 space-y-2 border-t border-border/60 pt-3 lg:border-t-0 lg:pt-0">
                  <div className="tabular-nums">
                    <p className="text-xs font-medium text-foreground">
                      {formatted.dateLabel}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatted.timeRangeLabel}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <Label
                      htmlFor={`broker-${job.id}`}
                      className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground"
                    >
                      Assigned Broker
                    </Label>
                    <Input
                      id={`broker-${job.id}`}
                      value={brokerDrafts[job.id] ?? ''}
                      disabled={!canEditJobs || isBusy}
                      placeholder="Assign broker"
                      onChange={(e) =>
                        setBrokerDrafts((prev) => ({
                          ...prev,
                          [job.id]: e.target.value,
                        }))
                      }
                      onBlur={() => void handleBrokerSave(job)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      className="h-8 bg-background text-xs"
                    />
                  </div>
                </div>

                {/* Column 4: Status Pill Dropdown & Call/WhatsApp Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/60 pt-3 lg:flex-col lg:items-end lg:justify-center lg:border-t-0 lg:pt-0">
                  <VisitStatusDropdown
                    job={job}
                    disabled={!canEditJobs || isBusy}
                    onSelect={(target, nextStatus) =>
                      void handleVisitStatusUpdate(target, nextStatus)
                    }
                  />

                  {(callHref || waHref) && (
                    <div className="flex items-center gap-1.5">
                      {callHref ? (
                        <a
                          href={callHref}
                          aria-label={`Call ${job.contact?.name || job.contact?.phone || 'buyer'}`}
                          title={`Call ${job.contact?.phone}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-foreground transition-colors hover:bg-muted"
                        >
                          <Phone className="h-3.5 w-3.5 text-primary" />
                        </a>
                      ) : null}
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`WhatsApp ${job.contact?.name || job.contact?.phone || 'buyer'}`}
                          title={`WhatsApp ${job.contact?.phone}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-primary/25 bg-primary-soft text-primary transition-colors hover:bg-primary-soft-2"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Schedule Site Visit Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl font-normal">
              Schedule Site Visit
            </DialogTitle>
            <DialogDescription>
              Slot capacity and serviceable pincodes are checked atomically in{' '}
              {timeZone}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateVisit} className="space-y-3">
            {formError ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="visit-contact">Buyer (optional)</Label>
                <select
                  id="visit-contact"
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="">Walk-in Buyer</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name ? `${c.name} (${c.phone})` : c.phone}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="visit-property">Property (optional)</Label>
                <select
                  id="visit-property"
                  value={catalogId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setCatalogId(nextId);
                    const found = catalogItems.find((i) => i.id === nextId);
                    if (found?.locality && !addressText) {
                      setAddressText(found.locality);
                    }
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="">General Property Tour</option>
                  {catalogItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="visit-date">Visit Date</Label>
                <Input
                  id="visit-date"
                  type="date"
                  required
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="visit-window">Arrival Window</Label>
                <select
                  id="visit-window"
                  value={windowSlot}
                  onChange={(e) => setWindowSlot(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  {availableWindows.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_130px]">
              <div className="space-y-1.5">
                <Label htmlFor="visit-address">Site Address / Meeting Point</Label>
                <Input
                  id="visit-address"
                  required
                  placeholder="Kalinga Enclave, Civil Township..."
                  value={addressText}
                  onChange={(e) => setAddressText(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="visit-pincode">Pincode</Label>
                <Input
                  id="visit-pincode"
                  required
                  placeholder="769004"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="visit-requirement">Buyer Requirement</Label>
                <Input
                  id="visit-requirement"
                  placeholder="3BHK Buy · ₹70L · Ready-to-move"
                  value={requirementSummary}
                  onChange={(e) => setRequirementSummary(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="visit-broker">Assigned Broker</Label>
                <Input
                  id="visit-broker"
                  placeholder="Optional"
                  value={assignedBroker}
                  onChange={(e) => setAssignedBroker(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="visit-temp">Lead Temperature</Label>
                <select
                  id="visit-temp"
                  value={leadTemperature}
                  onChange={(e) =>
                    setLeadTemperature(e.target.value as LeadTemperature)
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  {LEAD_TEMPERATURES.map((temp) => (
                    <option key={temp} value={temp}>
                      {LEAD_TEMPERATURE_META[temp].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="visit-stage">Initial Stage</Label>
                <select
                  id="visit-stage"
                  value={initialVisitStatus}
                  onChange={(e) =>
                    setInitialVisitStatus(e.target.value as VisitStatus)
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  {VISIT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {VISIT_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="visit-notes">Notes</Label>
              <Textarea
                id="visit-notes"
                rows={2}
                placeholder="Loan pre-approval, family visit notes, gate instructions..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    Scheduling...
                  </>
                ) : (
                  'Schedule Visit'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
