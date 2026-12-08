'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import {
  ALL_WORKING_DAYS,
  DEFAULT_MAX_JOBS_PER_WINDOW,
  DEFAULT_TIMEZONE,
  DEFAULT_WORKING_DAYS,
  DEFAULT_WORKING_WINDOWS,
  isValidTimeZone,
  parseWindowSlot,
  type WorkingDay,
} from '@/lib/field-service/schedule';
import type { CatalogItem, JobMode, WorkingHours } from '@/types';
import { SettingsPanelHead } from './settings-panel-head';

const DAY_LABELS: Record<WorkingDay, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

function parsePincodesText(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function FieldServiceSettings() {
  const { canEditSettings, profileLoading } = useAuth();
  const disabled = !canEditSettings || profileLoading;

  // Schedule & serviceability state
  const [loadingSchedule, setLoadingSchedule] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [pincodesText, setPincodesText] = useState('');
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [days, setDays] = useState<WorkingDay[]>([...DEFAULT_WORKING_DAYS]);
  const [windows, setWindows] = useState<string[]>([
    ...DEFAULT_WORKING_WINDOWS,
  ]);
  const [newWindowInput, setNewWindowInput] = useState('');
  const [maxJobsPerWindow, setMaxJobsPerWindow] = useState(
    String(DEFAULT_MAX_JOBS_PER_WINDOW),
  );

  // Catalog state
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogBusyId, setCatalogBusyId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null);
  const [savingCatalog, setSavingCatalog] = useState(false);

  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catMode, setCatMode] = useState<JobMode>('dispatch');
  const [catFee, setCatFee] = useState('0');
  const [catFeeWaived, setCatFeeWaived] = useState(false);
  const [catRequiresPhoto, setCatRequiresPhoto] = useState(false);
  const [catRepeatDays, setCatRepeatDays] = useState('');
  const [catActive, setCatActive] = useState(true);

  const parsedPincodes = useMemo(
    () => parsePincodesText(pincodesText),
    [pincodesText],
  );

  const loadAccountSchedule = useCallback(async () => {
    setLoadingSchedule(true);
    try {
      const res = await fetch('/api/account', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to load field-service settings');
        return;
      }
      const acct = data.account as {
        service_pincodes?: string[];
        working_hours?: WorkingHours | null;
      };
      setPincodesText((acct?.service_pincodes ?? []).join(', '));
      const wh = acct?.working_hours;
      if (wh) {
        setTimezone(wh.timezone || DEFAULT_TIMEZONE);
        setDays(
          wh.days && wh.days.length > 0
            ? (wh.days.filter((d): d is WorkingDay =>
                (ALL_WORKING_DAYS as readonly string[]).includes(d),
              ) as WorkingDay[])
            : [...DEFAULT_WORKING_DAYS],
        );
        setWindows(
          wh.windows && wh.windows.length > 0
            ? wh.windows
            : [...DEFAULT_WORKING_WINDOWS],
        );
        setMaxJobsPerWindow(
          String(wh.max_jobs_per_window ?? DEFAULT_MAX_JOBS_PER_WINDOW),
        );
      } else {
        setTimezone(DEFAULT_TIMEZONE);
        setDays([...DEFAULT_WORKING_DAYS]);
        setWindows([...DEFAULT_WORKING_WINDOWS]);
        setMaxJobsPerWindow(String(DEFAULT_MAX_JOBS_PER_WINDOW));
      }
    } catch {
      toast.error('Network error loading field-service settings');
    } finally {
      setLoadingSchedule(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const res = await fetch('/api/catalog', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to load service catalog');
        return;
      }
      setCatalog((data.items ?? []) as CatalogItem[]);
    } catch {
      toast.error('Network error loading service catalog');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void loadAccountSchedule();
    void loadCatalog();
  }, [loadAccountSchedule, loadCatalog]);

  const toggleDay = (day: WorkingDay, checked: boolean) => {
    setDays((prev) => {
      if (checked) {
        if (prev.includes(day)) return prev;
        return ALL_WORKING_DAYS.filter((d) => prev.includes(d) || d === day);
      }
      return prev.filter((d) => d !== day);
    });
  };

  const handleAddWindow = () => {
    const parsed = parseWindowSlot(newWindowInput);
    if (!parsed) {
      toast.error('Enter a valid window like 14:00-16:00 (end after start)');
      return;
    }
    const normalized = `${parsed.start}-${parsed.end}`;
    if (windows.includes(normalized)) {
      toast.error('That arrival window already exists');
      return;
    }
    setWindows((prev) => [...prev, normalized]);
    setNewWindowInput('');
  };

  const handleSaveSchedule = async () => {
    if (disabled) return;
    if (!isValidTimeZone(timezone)) {
      toast.error('Enter a valid IANA timezone (e.g. Asia/Kolkata)');
      return;
    }
    if (days.length === 0) {
      toast.error('Select at least one working day');
      return;
    }
    if (windows.length === 0) {
      toast.error('Add at least one arrival window');
      return;
    }
    const parsedMax = Number(maxJobsPerWindow);
    if (!Number.isInteger(parsedMax) || parsedMax < 1) {
      toast.error('Max jobs per window must be an integer >= 1');
      return;
    }

    setSavingSchedule(true);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_pincodes: parsedPincodes,
          working_hours: {
            timezone: timezone.trim(),
            days,
            windows,
            max_jobs_per_window: parsedMax,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to save field-service schedule');
        return;
      }
      toast.success('Service area & arrival windows saved');
    } catch {
      toast.error('Network error saving schedule');
    } finally {
      setSavingSchedule(false);
    }
  };

  const openCreateCatalog = () => {
    setEditingItem(null);
    setCatName('');
    setCatDesc('');
    setCatMode('dispatch');
    setCatFee('0');
    setCatFeeWaived(false);
    setCatRequiresPhoto(false);
    setCatRepeatDays('');
    setCatActive(true);
    setModalOpen(true);
  };

  const openEditCatalog = (item: CatalogItem) => {
    setEditingItem(item);
    setCatName(item.name);
    setCatDesc(item.description ?? '');
    setCatMode(item.job_mode);
    setCatFee(String(item.visiting_or_base_fee));
    setCatFeeWaived(item.fee_waived_on_service);
    setCatRequiresPhoto(item.requires_bill_or_photo);
    setCatRepeatDays(
      item.repeat_cycle_days != null ? String(item.repeat_cycle_days) : '',
    );
    setCatActive(item.is_active);
    setModalOpen(true);
  };

  const handleSaveCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = catName.trim();
    if (!trimmedName) {
      toast.error('Service name is required');
      return;
    }
    const feeInt = Number(catFee || '0');
    if (!Number.isInteger(feeInt) || feeInt < 0) {
      toast.error('Visiting / base fee must be an integer >= 0');
      return;
    }
    let repeatDays: number | null = null;
    if (catRepeatDays.trim()) {
      const n = Number(catRepeatDays.trim());
      if (!Number.isInteger(n) || n <= 0) {
        toast.error('Repeat cycle days must be a positive integer');
        return;
      }
      repeatDays = n;
    }

    setSavingCatalog(true);
    try {
      const payload = {
        name: trimmedName,
        description: catDesc.trim() || null,
        job_mode: catMode,
        visiting_or_base_fee: feeInt,
        fee_waived_on_service: catFeeWaived,
        requires_bill_or_photo: catRequiresPhoto,
        repeat_cycle_days: repeatDays,
        is_active: catActive,
      };
      const url = editingItem ? `/api/catalog/${editingItem.id}` : '/api/catalog';
      const method = editingItem ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to save catalog service');
        return;
      }
      const saved = data.item as CatalogItem;
      if (editingItem) {
        setCatalog((prev) =>
          prev.map((item) => (item.id === saved.id ? saved : item)),
        );
        toast.success('Service updated');
      } else {
        setCatalog((prev) => [saved, ...prev]);
        toast.success('Service added');
      }
      setModalOpen(false);
    } catch {
      toast.error('Network error saving service');
    } finally {
      setSavingCatalog(false);
    }
  };

  const handleToggleCatalogActive = async (
    item: CatalogItem,
    nextActive: boolean,
  ) => {
    if (disabled) return;
    setCatalogBusyId(item.id);
    try {
      const res = await fetch(`/api/catalog/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to update status');
        return;
      }
      setCatalog((prev) =>
        prev.map((row) =>
          row.id === item.id ? (data.item as CatalogItem) : row,
        ),
      );
    } catch {
      toast.error('Network error updating status');
    } finally {
      setCatalogBusyId(null);
    }
  };

  const handleDeleteCatalogItem = async (item: CatalogItem) => {
    if (disabled) return;
    setCatalogBusyId(item.id);
    try {
      const res = await fetch(`/api/catalog/${item.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to delete service');
        return;
      }
      setCatalog((prev) => prev.filter((row) => row.id !== item.id));
      toast.success('Service deleted');
    } catch {
      toast.error('Network error deleting service');
    } finally {
      setCatalogBusyId(null);
    }
  };

  return (
    <section className="max-w-3xl space-y-6 animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="Field service"
        description="Configure serviceable pincodes, technician arrival windows, and your service catalog for WhatsApp AI and manual scheduling."
      />

      {/* Card 1: Service Area & Arrival Windows */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <MapPin className="size-4 text-primary" />
            Service Area &amp; Arrival Windows
          </CardTitle>
          <CardDescription>
            Define where technicians operate and how many jobs fit in each arrival window.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {loadingSchedule ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading schedule configuration...
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="fs-pincodes">Serviceable Pincodes</Label>
                <Textarea
                  id="fs-pincodes"
                  rows={2}
                  disabled={disabled}
                  placeholder="560001, 560038, 560066 (leave empty to allow all pincodes)"
                  value={pincodesText}
                  onChange={(e) => setPincodesText(e.target.value)}
                />
                {parsedPincodes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {parsedPincodes.map((pin) => (
                      <Badge key={pin} variant="secondary" className="text-xs">
                        {pin}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No pincode restriction configured — all pincodes are accepted.
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="fs-timezone">Timezone (IANA)</Label>
                  <Input
                    id="fs-timezone"
                    disabled={disabled}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Asia/Kolkata"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fs-max-jobs">Max jobs per window</Label>
                  <Input
                    id="fs-max-jobs"
                    type="number"
                    min={1}
                    step={1}
                    disabled={disabled}
                    value={maxJobsPerWindow}
                    onChange={(e) => setMaxJobsPerWindow(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Working Days</Label>
                <div className="flex flex-wrap gap-3">
                  {ALL_WORKING_DAYS.map((day) => {
                    const checked = days.includes(day);
                    return (
                      <label
                        key={day}
                        className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
                      >
                        <Checkbox
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(val) =>
                            toggleDay(day, Boolean(val))
                          }
                        />
                        <span>{DAY_LABELS[day]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="flex items-center gap-1.5">
                  <Clock className="size-3.5 text-muted-foreground" />
                  Arrival Windows (24h HH:MM-HH:MM)
                </Label>
                <div className="flex flex-wrap gap-2">
                  {windows.map((slot) => (
                    <span
                      key={slot}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground"
                    >
                      {slot}
                      {!disabled && (
                        <button
                          type="button"
                          aria-label={`Remove window ${slot}`}
                          onClick={() =>
                            setWindows((prev) => prev.filter((w) => w !== slot))
                          }
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {!disabled && (
                  <div className="flex max-w-xs items-center gap-2 pt-1">
                    <Input
                      value={newWindowInput}
                      onChange={(e) => setNewWindowInput(e.target.value)}
                      placeholder="14:00-16:00"
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddWindow}
                    >
                      <Plus className="mr-1 size-3.5" />
                      Add
                    </Button>
                  </div>
                )}
              </div>

              {canEditSettings ? (
                <Button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  disabled={savingSchedule}
                >
                  {savingSchedule ? (
                    <>
                      <Loader2 className="mr-1.5 size-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    'Save schedule settings'
                  )}
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Only account admins or owners can edit field-service settings.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Card 2: Service Catalog */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-foreground">
              <Wrench className="size-4 text-primary" />
              Service Catalog
            </CardTitle>
            <CardDescription>
              AC/RO dispatch services and solar site-survey rules offered to customers.
            </CardDescription>
          </div>
          {canEditSettings && (
            <Button type="button" size="sm" onClick={openCreateCatalog}>
              <Plus className="mr-1.5 size-4" />
              Add service
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {loadingCatalog ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading catalog...
            </div>
          ) : catalog.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 text-center">
              <p className="text-sm font-medium text-foreground">
                No catalog services yet
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add your first service so AI and staff can schedule matching jobs.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {catalog.map((item) => {
                const isBusy = catalogBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {item.name}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {item.job_mode === 'site_survey'
                            ? 'Site Survey'
                            : 'Dispatch'}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          ₹{item.visiting_or_base_fee}
                        </Badge>
                        {item.fee_waived_on_service && (
                          <Badge variant="secondary" className="text-[10px]">
                            Fee waived on service
                          </Badge>
                        )}
                        {item.requires_bill_or_photo && (
                          <Badge variant="secondary" className="text-[10px]">
                            Requires bill / photo
                          </Badge>
                        )}
                        {item.repeat_cycle_days != null && (
                          <Badge variant="outline" className="text-[10px]">
                            Repeat {item.repeat_cycle_days}d
                          </Badge>
                        )}
                      </div>
                      {item.description ? (
                        <p className="text-xs text-muted-foreground">
                          {item.description}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        aria-label={`Toggle ${item.name} active`}
                        checked={item.is_active}
                        disabled={disabled || isBusy}
                        onCheckedChange={(checked) =>
                          void handleToggleCatalogActive(item, Boolean(checked))
                        }
                      />
                      {canEditSettings && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Edit ${item.name}`}
                            disabled={isBusy}
                            onClick={() => openEditCatalog(item)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${item.name}`}
                            disabled={isBusy}
                            onClick={() => void handleDeleteCatalogItem(item)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Catalog Add/Edit Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? 'Edit Service' : 'Add Service'}
            </DialogTitle>
            <DialogDescription>
              Configure pricing, mode, and pre-visit requirements.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveCatalogItem} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="cat-name">Service Name</Label>
              <Input
                id="cat-name"
                required
                placeholder="AC Foam Jet Service"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-desc">Description</Label>
              <Textarea
                id="cat-desc"
                rows={2}
                placeholder="Includes indoor & outdoor unit pressure wash..."
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="cat-mode">Job Mode</Label>
                <select
                  id="cat-mode"
                  value={catMode}
                  onChange={(e) => setCatMode(e.target.value as JobMode)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="dispatch">Dispatch</option>
                  <option value="site_survey">Site Survey</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cat-fee">Visiting / Base Fee (₹)</Label>
                <Input
                  id="cat-fee"
                  type="number"
                  min={0}
                  step={1}
                  value={catFee}
                  onChange={(e) => setCatFee(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cat-repeat">Repeat Cycle (days)</Label>
                <Input
                  id="cat-repeat"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="Optional"
                  value={catRepeatDays}
                  onChange={(e) => setCatRepeatDays(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={catFeeWaived}
                  onCheckedChange={(v) => setCatFeeWaived(Boolean(v))}
                />
                <span>Visiting fee waived on service approval</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={catRequiresPhoto}
                  onCheckedChange={(v) => setCatRequiresPhoto(Boolean(v))}
                />
                <span>Requires electricity bill or equipment photo first</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={catActive}
                  onCheckedChange={(v) => setCatActive(Boolean(v))}
                />
                <span>Active in catalog</span>
              </label>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
                disabled={savingCatalog}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingCatalog}>
                {savingCatalog ? (
                  <>
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                    Saving...
                  </>
                ) : editingItem ? (
                  'Save changes'
                ) : (
                  'Create service'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
