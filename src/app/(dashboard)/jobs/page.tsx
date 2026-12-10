'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Bot,
  CalendarCheck2,
  CalendarClock,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  UserRoundCheck,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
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
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type {
  CatalogItem,
  JobMode,
  ServiceJob,
  ServiceJobStatus,
  WorkingHours,
} from '@/types';

interface HydratedJob extends ServiceJob {
  contact?: { id: string; name: string | null; phone: string } | null;
  catalog?: { id: string; name: string } | null;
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

const STATUS_OPTIONS: { value: ServiceJobStatus; label: string }[] = [
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'en_route', label: 'En route' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

function statusBadgeClass(status: ServiceJobStatus): string {
  switch (status) {
    case 'scheduled':
      return 'border-amber-500/40 bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400';
    case 'en_route':
      return 'border-amber-500/50 bg-amber-100/80 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300';
    case 'completed':
      return 'border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400';
    case 'cancelled':
      return 'border-rose-500/30 bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400';
  }
}

function statusPillClass(status: ServiceJobStatus, active: boolean): string {
  if (active) {
    return cn(
      statusBadgeClass(status),
      'ring-1 ring-current/30 font-semibold shadow-2xs',
    );
  }
  return 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground';
}

function formatInrFee(fee: number | undefined): string | null {
  if (fee == null || !Number.isFinite(fee)) return null;
  return `₹${fee.toLocaleString('en-IN')}`;
}

function JobStatusPills({
  job,
  disabled,
  onSelect,
  compact = false,
}: {
  job: HydratedJob;
  disabled: boolean;
  onSelect: (job: HydratedJob, nextStatus: ServiceJobStatus) => void;
  compact?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={`Status for ${job.contact?.name || 'service job'}`}
      className={cn(
        'grid grid-cols-2 gap-1.5',
        compact && 'min-w-[172px]',
      )}
    >
      {STATUS_OPTIONS.map((opt) => {
        const active = job.status === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onSelect(job, opt.value)}
            className={cn(
              'inline-flex items-center justify-center rounded-md border px-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60',
              compact ? 'h-7 text-[11px]' : 'min-h-[36px] font-medium',
              statusPillClass(opt.value, active),
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default function JobsPage() {
  const { accountId } = useAuth();
  const canEditJobs = useCan('send-messages');

  const [range, setRange] = useState<JobsRange>('upcoming');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [jobs, setJobs] = useState<HydratedJob[]>([]);
  const [timeZone, setTimeZone] = useState<string>(DEFAULT_TIMEZONE);
  const [workingHours, setWorkingHours] = useState<WorkingHours | null>(null);
  const [servicePincodes, setServicePincodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<JobsMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [pendingJobIds, setPendingJobIds] = useState<Record<string, boolean>>({});
  const [techDrafts, setTechDrafts] = useState<Record<string, string>>({});

  // Modal & fee lookup state
  const [modalOpen, setModalOpen] = useState(false);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [allCatalogItems, setAllCatalogItems] = useState<CatalogItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const catalogItems = useMemo(
    () => allCatalogItems.filter((item) => item.is_active),
    [allCatalogItems],
  );

  const catalogFeeById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of allCatalogItems) {
      map.set(item.id, item.visiting_or_base_fee);
    }
    return map;
  }, [allCatalogItems]);

  const availableWindows = useMemo(() => {
    const w = workingHours?.windows;
    return w && w.length > 0 ? w : DEFAULT_WORKING_WINDOWS;
  }, [workingHours]);

  const [contactId, setContactId] = useState('');
  const [catalogId, setCatalogId] = useState('');
  const [jobMode, setJobMode] = useState<JobMode>('dispatch');
  const [visitDate, setVisitDate] = useState(() =>
    getZonedDateString(Date.now(), DEFAULT_TIMEZONE),
  );
  const [windowSlot, setWindowSlot] = useState(DEFAULT_WORKING_WINDOWS[0]);
  const [addressText, setAddressText] = useState('');
  const [pincode, setPincode] = useState('');
  const [equipmentSummary, setEquipmentSummary] = useState('');
  const [assignedTechName, setAssignedTechName] = useState('');
  const [notes, setNotes] = useState('');

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ range });
      if (statusFilter) params.set('status', statusFilter);
      const res = await fetch(`/api/jobs?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to load service jobs');
        return;
      }
      const nextJobs = (data.jobs ?? []) as HydratedJob[];
      setJobs(nextJobs);
      setTimeZone(data.timezone || DEFAULT_TIMEZONE);
      setWorkingHours(data.working_hours ?? null);
      setServicePincodes(data.service_pincodes ?? []);
      const drafts: Record<string, string> = {};
      for (const j of nextJobs) {
        drafts[j.id] = j.assigned_tech_name ?? '';
      }
      setTechDrafts(drafts);
    } catch {
      toast.error('Network error loading service jobs');
    } finally {
      setLoading(false);
    }
  }, [range, statusFilter]);

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    try {
      const res = await fetch('/api/jobs/metrics', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && typeof data === 'object') {
        setMetrics(data as JobsMetrics);
      }
    } catch {
      // Non-blocking summary strip; keep table usable even if metrics fail.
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
      // Non-blocking fee lookup; jobs board works without catalog prices.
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
    setJobMode('dispatch');
    setVisitDate(getZonedDateString(Date.now(), timeZone));
    setWindowSlot(availableWindows[0] ?? DEFAULT_WORKING_WINDOWS[0]);
    setAddressText('');
    setPincode('');
    setEquipmentSummary('');
    setAssignedTechName('');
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
        toast.error(data?.error ?? 'Failed to update job');
        return false;
      }
      const updated = data.job as HydratedJob;
      setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
      setTechDrafts((prev) => ({
        ...prev,
        [jobId]: updated.assigned_tech_name ?? '',
      }));
      void loadMetrics();
      return true;
    } catch {
      toast.error('Network error updating job');
      return false;
    } finally {
      setJobPending(jobId, false);
    }
  };

  const handleStatusUpdate = useCallback(
    async (job: HydratedJob, nextStatus: ServiceJobStatus) => {
      if (!canEditJobs || job.status === nextStatus || pendingJobIds[job.id]) {
        return;
      }
      const previousJob = job;

      // Optimistic status update so field technicians get instant feedback.
      setJobs((prev) =>
        prev.map((j) => (j.id === job.id ? { ...j, status: nextStatus } : j)),
      );
      setJobPending(job.id, true);

      try {
        const res = await fetch(`/api/jobs/${job.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setJobs((prev) =>
            prev.map((j) => (j.id === job.id ? previousJob : j)),
          );
          toast.error(data?.error ?? 'Failed to update job status');
          return;
        }
        if (data?.job) {
          const updated = data.job as HydratedJob;
          setJobs((prev) =>
            prev.map((j) => (j.id === job.id ? updated : j)),
          );
        }
        void loadMetrics();
      } catch {
        setJobs((prev) =>
          prev.map((j) => (j.id === job.id ? previousJob : j)),
        );
        toast.error('Network error updating job status');
      } finally {
        setJobPending(job.id, false);
      }
    },
    [canEditJobs, pendingJobIds, setJobPending, loadMetrics],
  );

  const handleTechSave = async (job: HydratedJob) => {
    if (!canEditJobs) return;
    const nextVal = (techDrafts[job.id] ?? '').trim();
    const prevVal = (job.assigned_tech_name ?? '').trim();
    if (nextVal === prevVal) return;
    const ok = await patchJob(job.id, {
      assigned_tech_name: nextVal || null,
    });
    if (ok) toast.success('Technician updated');
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const converted = windowSlotToRangeIso(visitDate, windowSlot, timeZone);
    if (!converted) {
      setFormError('Select a valid date and arrival window.');
      return;
    }
    if (!addressText.trim() || !pincode.trim()) {
      setFormError('Address and pincode are required.');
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
          job_mode: jobMode,
          window_start: converted.window_start,
          window_end: converted.window_end,
          address_text: addressText.trim(),
          pincode: pincode.trim(),
          equipment_summary: equipmentSummary.trim() || undefined,
          assigned_tech_name: assignedTechName.trim() || undefined,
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
              ? `Arrival window is full (${active}/${max} jobs booked). Pick another slot or date.`
              : 'Arrival window is full. Pick another slot or date.',
          );
        } else if (data?.error === 'OUT_OF_SERVICE_AREA') {
          setFormError(
            servicePincodes.length > 0
              ? `Pincode "${pincode.trim()}" is outside your serviceable area (${servicePincodes.join(', ')}).`
              : `Pincode "${pincode.trim()}" is outside your serviceable area.`,
          );
        } else {
          setFormError(data?.error ?? 'Failed to schedule job');
        }
        return;
      }

      toast.success('Service job scheduled');
      setModalOpen(false);
      await Promise.all([loadJobs(), loadMetrics()]);
    } catch {
      setFormError('Network error scheduling job');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-primary" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Service Jobs
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Arrival windows shown in {timeZone}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void loadJobs();
              void loadMetrics();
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
            gateReason="Agents and above can schedule service jobs"
            onClick={openAddModal}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add Manual Job
          </GatedButton>
        </div>
      </div>

      {/* Owner ROI & Automation Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="min-w-0">
          <CardContent className="flex items-start justify-between gap-2 p-3 sm:gap-3 sm:p-4">
            <div className="min-w-0 space-y-1">
              <p className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                Auto-Booked Jobs
              </p>
              {metricsLoading && !metrics ? (
                <>
                  <Skeleton className="h-7 w-14" />
                  <Skeleton className="h-3 w-24" />
                </>
              ) : (
                <>
                  <p className="text-xl font-bold tracking-tight tabular-nums text-foreground sm:text-2xl">
                    {metrics?.auto_booked_jobs ?? 0}
                  </p>
                  <p className="truncate text-[11px] tabular-nums text-muted-foreground">
                    {metrics && metrics.auto_booked_value_inr > 0
                      ? `₹${metrics.auto_booked_value_inr.toLocaleString('en-IN')} quoted · ${metrics.window_days}d`
                      : `WhatsApp AI · last ${metrics?.window_days ?? 30}d`}
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 rounded-md bg-emerald-500/10 p-1.5 text-emerald-600 dark:text-emerald-400 sm:p-2">
              <CalendarCheck2 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="flex items-start justify-between gap-2 p-3 sm:gap-3 sm:p-4">
            <div className="min-w-0 space-y-1">
              <p className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                AI Replies Sent
              </p>
              {metricsLoading && !metrics ? (
                <>
                  <Skeleton className="h-7 w-14" />
                  <Skeleton className="h-3 w-24" />
                </>
              ) : (
                <>
                  <p className="text-xl font-bold tracking-tight tabular-nums text-foreground sm:text-2xl">
                    {metrics?.ai_replies_sent ?? 0}
                  </p>
                  <p className="truncate text-[11px] tabular-nums text-muted-foreground">
                    Automated WhatsApp · {metrics?.window_days ?? 30}d
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 rounded-md bg-primary-soft p-1.5 text-primary sm:p-2">
              <Bot className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="flex items-start justify-between gap-2 p-3 sm:gap-3 sm:p-4">
            <div className="min-w-0 space-y-1">
              <p className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                Lifecycle Nudges Sent
              </p>
              {metricsLoading && !metrics ? (
                <>
                  <Skeleton className="h-7 w-14" />
                  <Skeleton className="h-3 w-24" />
                </>
              ) : (
                <>
                  <p className="text-xl font-bold tracking-tight tabular-nums text-foreground sm:text-2xl">
                    {metrics?.lifecycle_nudges_sent ?? 0}
                  </p>
                  <p className="truncate text-[11px] tabular-nums text-muted-foreground">
                    Reminders &amp; follow-ups · {metrics?.window_days ?? 30}d
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 rounded-md bg-amber-500/10 p-1.5 text-amber-600 dark:text-amber-400 sm:p-2">
              <BellRing className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="flex items-start justify-between gap-2 p-3 sm:gap-3 sm:p-4">
            <div className="min-w-0 space-y-1">
              <p className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                Human Escalations
              </p>
              {metricsLoading && !metrics ? (
                <>
                  <Skeleton className="h-7 w-14" />
                  <Skeleton className="h-3 w-24" />
                </>
              ) : (
                <>
                  <p
                    className={cn(
                      'text-xl font-bold tracking-tight tabular-nums sm:text-2xl',
                      (metrics?.human_escalations ?? 0) > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground',
                    )}
                  >
                    {metrics?.human_escalations ?? 0}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    Paused conversations (AI off)
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 rounded-md bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-400 sm:p-2">
              <UserRoundCheck className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setRange(opt.value)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                range === opt.value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="jobs-status-filter" className="text-xs text-muted-foreground">
            Status
          </Label>
          <select
            id="jobs-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Responsive Jobs Board: stacked cards on mobile (<md), full table on desktop */}
      {loading ? (
        <>
          <div className="space-y-3 md:hidden" aria-busy="true" aria-label="Loading jobs">
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-5 w-20 rounded-full" />
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-5 w-12 rounded-md" />
                  </div>
                  <div className="space-y-1.5">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3.5 w-28" />
                  </div>
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-3/4" />
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Skeleton className="h-10 w-full rounded-md" />
                    <Skeleton className="h-10 w-full rounded-md" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="hidden md:block" aria-busy="true" aria-label="Loading jobs">
            <CardContent className="divide-y divide-border p-0">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="grid grid-cols-8 items-center gap-4 px-4 py-3.5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-7 w-24" />
                  <Skeleton className="h-12 w-36" />
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      ) : jobs.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No service jobs in this view
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Jobs booked by WhatsApp AI or manually will appear here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile thumb-friendly cards */}
          <div className="space-y-3 md:hidden">
            {jobs.map((job) => {
              const formatted = formatJobWindow(
                job.window_start,
                job.window_end,
                timeZone,
              );
              const isBusy = Boolean(pendingJobIds[job.id]);
              const feeLabel = formatInrFee(
                job.catalog_id ? catalogFeeById.get(job.catalog_id) : undefined,
              );
              const callHref = buildCallHref(job.contact?.phone);
              const waHref = buildWhatsAppHref(job.contact?.phone);
              const currentStatusLabel =
                STATUS_OPTIONS.find((opt) => opt.value === job.status)?.label ??
                job.status;

              return (
                <Card key={job.id} className="overflow-hidden">
                  <CardContent className="space-y-3 p-4">
                    {/* Top row: status badge, IST slot window, optional ₹ fee */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[11px] font-semibold',
                          statusBadgeClass(job.status),
                        )}
                      >
                        {currentStatusLabel}
                      </Badge>
                      <span className="text-xs font-medium tabular-nums text-foreground">
                        {formatted.dateLabel} · {formatted.timeRangeLabel}
                      </span>
                      {feeLabel ? (
                        <span className="rounded-md bg-primary-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
                          {feeLabel}
                        </span>
                      ) : null}
                    </div>

                    {/* Customer & Service summary */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {job.contact?.name || 'Walk-in / Unlinked'}
                        </p>
                        {job.contact?.phone ? (
                          <p className="text-xs tabular-nums text-muted-foreground">
                            {job.contact.phone}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant="secondary" className="shrink-0 text-[10px]">
                        {job.source === 'whatsapp_ai' ? 'WhatsApp AI' : 'Manual'}
                      </Badge>
                    </div>

                    {/* Equipment & Service details */}
                    <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/30 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-medium text-foreground">
                          {job.catalog?.name || 'General service'}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {job.job_mode === 'site_survey'
                            ? 'Site Survey'
                            : 'Dispatch'}
                        </Badge>
                      </div>
                      {job.equipment_summary ? (
                        <div className="flex items-start gap-1.5 text-muted-foreground">
                          <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{job.equipment_summary}</span>
                        </div>
                      ) : null}
                      <div className="flex items-start gap-1.5 text-foreground">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <div>
                          <span>{job.address_text || '—'}</span>
                          {job.pincode ? (
                            <span className="ml-1.5 font-medium tabular-nums text-muted-foreground">
                              · PIN {job.pincode}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Technician assignment */}
                    <div className="space-y-1">
                      <Label
                        htmlFor={`mobile-tech-${job.id}`}
                        className="text-[11px] text-muted-foreground"
                      >
                        Assigned technician
                      </Label>
                      <Input
                        id={`mobile-tech-${job.id}`}
                        value={techDrafts[job.id] ?? ''}
                        disabled={!canEditJobs || isBusy}
                        placeholder="Assign tech"
                        onChange={(e) =>
                          setTechDrafts((prev) => ({
                            ...prev,
                            [job.id]: e.target.value,
                          }))
                        }
                        onBlur={() => void handleTechSave(job)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="h-9 text-xs"
                      />
                    </div>

                    {/* Optimistic status quick-pills */}
                    <JobStatusPills
                      job={job}
                      disabled={!canEditJobs || isBusy}
                      onSelect={(target, nextStatus) =>
                        void handleStatusUpdate(target, nextStatus)
                      }
                    />

                    {/* One-tap Call & WhatsApp field actions */}
                    {(callHref || waHref) && (
                      <div className="grid grid-cols-2 gap-2 pt-0.5">
                        {callHref ? (
                          <a
                            href={callHref}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                          >
                            <Phone className="h-3.5 w-3.5 text-primary" />
                            Call
                          </a>
                        ) : (
                          <span />
                        )}
                        {waHref ? (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            WhatsApp
                          </a>
                        ) : null}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop Schedule Table */}
          <Card className="hidden md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Arrival Window</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Service &amp; Fee</TableHead>
                    <TableHead>Equipment</TableHead>
                    <TableHead>Address</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Technician</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map((job) => {
                    const formatted = formatJobWindow(
                      job.window_start,
                      job.window_end,
                      timeZone,
                    );
                    const isBusy = Boolean(pendingJobIds[job.id]);
                    const feeLabel = formatInrFee(
                      job.catalog_id
                        ? catalogFeeById.get(job.catalog_id)
                        : undefined,
                    );
                    const callHref = buildCallHref(job.contact?.phone);
                    const waHref = buildWhatsAppHref(job.contact?.phone);

                    return (
                      <TableRow key={job.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          <div className="text-xs font-medium text-foreground">
                            {formatted.dateLabel}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatted.timeRangeLabel}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium text-foreground">
                            {job.contact?.name || 'Walk-in / Unlinked'}
                          </div>
                          {job.contact?.phone ? (
                            <div className="text-xs tabular-nums text-muted-foreground">
                              {job.contact.phone}
                            </div>
                          ) : null}
                          {(callHref || waHref) && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              {callHref && (
                                <a
                                  href={callHref}
                                  className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                                  title={`Call ${job.contact?.phone}`}
                                >
                                  <Phone className="h-3 w-3 text-primary" />
                                  Call
                                </a>
                              )}
                              {waHref && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-6 items-center gap-1 rounded border border-emerald-500/30 bg-emerald-50 px-1.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                                  title={`WhatsApp ${job.contact?.phone}`}
                                >
                                  <MessageCircle className="h-3 w-3" />
                                  WA
                                </a>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <span className="text-xs font-medium text-foreground">
                              {job.catalog?.name || 'General service'}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline" className="text-[10px]">
                                {job.job_mode === 'site_survey'
                                  ? 'Site Survey'
                                  : 'Dispatch'}
                              </Badge>
                              {feeLabel ? (
                                <span className="rounded bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                                  {feeLabel}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[180px]">
                          <span className="line-clamp-2 text-xs text-muted-foreground">
                            {job.equipment_summary || '—'}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-[220px]">
                          <div className="line-clamp-2 text-xs text-foreground">
                            {job.address_text || '—'}
                          </div>
                          {job.pincode ? (
                            <div className="text-[11px] tabular-nums text-muted-foreground">
                              PIN {job.pincode}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="text-[10px]">
                            {job.source === 'whatsapp_ai'
                              ? 'WhatsApp AI'
                              : 'Manual'}
                          </Badge>
                        </TableCell>
                        <TableCell className="min-w-[140px]">
                          <Input
                            value={techDrafts[job.id] ?? ''}
                            disabled={!canEditJobs || isBusy}
                            placeholder="Assign tech"
                            onChange={(e) =>
                              setTechDrafts((prev) => ({
                                ...prev,
                                [job.id]: e.target.value,
                              }))
                            }
                            onBlur={() => void handleTechSave(job)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="h-7 text-xs"
                          />
                        </TableCell>
                        <TableCell>
                          <JobStatusPills
                            compact
                            job={job}
                            disabled={!canEditJobs || isBusy}
                            onSelect={(target, nextStatus) =>
                              void handleStatusUpdate(target, nextStatus)
                            }
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      {/* Add Manual Job Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Schedule Manual Service Job</DialogTitle>
            <DialogDescription>
              Slot capacity and serviceable pincodes are checked atomically in{' '}
              {timeZone}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateJob} className="space-y-3">
            {formError ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="job-contact">Customer (optional)</Label>
                <select
                  id="job-contact"
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="">Unlinked / Walk-in</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name ? `${c.name} (${c.phone})` : c.phone}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="job-catalog">Service (optional)</Label>
                <select
                  id="job-catalog"
                  value={catalogId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setCatalogId(nextId);
                    const found = catalogItems.find((i) => i.id === nextId);
                    if (found) setJobMode(found.job_mode);
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="">General service</option>
                  {catalogItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="job-mode">Mode</Label>
                <select
                  id="job-mode"
                  value={jobMode}
                  onChange={(e) => setJobMode(e.target.value as JobMode)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="dispatch">Dispatch</option>
                  <option value="site_survey">Site Survey</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="job-date">Visit Date</Label>
                <Input
                  id="job-date"
                  type="date"
                  required
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="job-window">Arrival Window</Label>
                <select
                  id="job-window"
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
                <Label htmlFor="job-address">Address</Label>
                <Input
                  id="job-address"
                  required
                  placeholder="Flat 402, Green Park Apartments..."
                  value={addressText}
                  onChange={(e) => setAddressText(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="job-pincode">Pincode</Label>
                <Input
                  id="job-pincode"
                  required
                  placeholder="560001"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="job-equipment">Equipment Summary</Label>
                <Input
                  id="job-equipment"
                  placeholder="LG 1.5T Split AC / Kent RO"
                  value={equipmentSummary}
                  onChange={(e) => setEquipmentSummary(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="job-tech">Technician Name</Label>
                <Input
                  id="job-tech"
                  placeholder="Optional"
                  value={assignedTechName}
                  onChange={(e) => setAssignedTechName(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="job-notes">Notes</Label>
              <Textarea
                id="job-notes"
                rows={2}
                placeholder="Customer instructions or issue summary..."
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
                  'Schedule Job'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
