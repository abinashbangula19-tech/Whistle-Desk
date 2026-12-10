'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Bot,
  CalendarCheck2,
  CalendarClock,
  Loader2,
  Plus,
  RefreshCw,
  UserRoundCheck,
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
      return 'border-primary/40 bg-primary/10 text-primary';
    case 'en_route':
      return 'border-amber-500/40 bg-amber-500/10 text-amber-500';
    case 'completed':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500';
    case 'cancelled':
      return 'border-border bg-muted text-muted-foreground';
  }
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
  const [updatingJobId, setUpdatingJobId] = useState<string | null>(null);
  const [techDrafts, setTechDrafts] = useState<Record<string, string>>({});

  // Modal state for Add Manual Job
  const [modalOpen, setModalOpen] = useState(false);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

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
      const active = (catalogRes.value.items as CatalogItem[]).filter(
        (i) => i.is_active,
      );
      setCatalogItems(active);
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

  const patchJob = async (
    jobId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> => {
    setUpdatingJobId(jobId);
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
      setUpdatingJobId(null);
    }
  };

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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                Auto-Booked Jobs
              </p>
              <p className="text-2xl font-bold tracking-tight text-foreground">
                {metricsLoading && !metrics
                  ? '—'
                  : (metrics?.auto_booked_jobs ?? 0)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {metrics && metrics.auto_booked_value_inr > 0
                  ? `₹${metrics.auto_booked_value_inr.toLocaleString('en-IN')} quoted · ${metrics.window_days}d`
                  : `WhatsApp AI · last ${metrics?.window_days ?? 30}d`}
              </p>
            </div>
            <div className="rounded-md bg-emerald-500/10 p-2 text-emerald-500">
              <CalendarCheck2 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                AI Replies Sent
              </p>
              <p className="text-2xl font-bold tracking-tight text-foreground">
                {metricsLoading && !metrics
                  ? '—'
                  : (metrics?.ai_replies_sent ?? 0)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Automated WhatsApp · {metrics?.window_days ?? 30}d
              </p>
            </div>
            <div className="rounded-md bg-primary/10 p-2 text-primary">
              <Bot className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                Lifecycle Nudges Sent
              </p>
              <p className="text-2xl font-bold tracking-tight text-foreground">
                {metricsLoading && !metrics
                  ? '—'
                  : (metrics?.lifecycle_nudges_sent ?? 0)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Reminders &amp; follow-ups · {metrics?.window_days ?? 30}d
              </p>
            </div>
            <div className="rounded-md bg-sky-500/10 p-2 text-sky-500">
              <BellRing className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between gap-3 p-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                Human Escalations
              </p>
              <p
                className={cn(
                  'text-2xl font-bold tracking-tight',
                  (metrics?.human_escalations ?? 0) > 0
                    ? 'text-amber-500'
                    : 'text-foreground',
                )}
              >
                {metricsLoading && !metrics
                  ? '—'
                  : (metrics?.human_escalations ?? 0)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Paused conversations (AI off)
              </p>
            </div>
            <div className="rounded-md bg-amber-500/10 p-2 text-amber-500">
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

      {/* Jobs table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading jobs...
            </div>
          ) : jobs.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-foreground">
                No service jobs in this view
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Jobs booked by WhatsApp AI or manually will appear here.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Arrival Window</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Service &amp; Mode</TableHead>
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
                  const isBusy = updatingJobId === job.id;
                  return (
                    <TableRow key={job.id}>
                      <TableCell className="whitespace-nowrap">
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
                          <div className="text-xs text-muted-foreground">
                            {job.contact.phone}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-xs font-medium text-foreground">
                            {job.catalog?.name || 'General service'}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {job.job_mode === 'site_survey'
                              ? 'Site Survey'
                              : 'Dispatch'}
                          </Badge>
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
                          <div className="text-[11px] text-muted-foreground">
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
                        <select
                          aria-label="Job status"
                          value={job.status}
                          disabled={!canEditJobs || isBusy}
                          onChange={(e) =>
                            void patchJob(job.id, {
                              status: e.target.value as ServiceJobStatus,
                            })
                          }
                          className={cn(
                            'h-7 rounded-md border px-2 text-xs font-medium outline-none',
                            statusBadgeClass(job.status),
                          )}
                        >
                          {STATUS_OPTIONS.map((opt) => (
                            <option
                              key={opt.value}
                              value={opt.value}
                              className="bg-popover text-popover-foreground"
                            >
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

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
