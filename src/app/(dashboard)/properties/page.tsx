'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { PropertyThumbnail } from '@/components/real-estate/property-thumbnail';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import {
  formatAreaSqft,
  formatInrPrice,
  PROPERTY_TYPE_LABELS,
} from '@/lib/real-estate/format';
import {
  validatePropertyMediaUpload,
  type PropertyMediaKind,
} from '@/lib/real-estate/property-media';
import {
  isValidHttpsUrl,
  isValidThumbnailUrl,
  PROPERTY_TYPES,
} from '@/lib/real-estate/validation';
import { cn } from '@/lib/utils';
import type { CatalogItem, ListingType, PropertyType } from '@/types';

function uploadPropertyMediaWithProgress(
  file: File,
  kind: PropertyMediaKind,
  onProgress: (pct: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/properties/upload');
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };
    xhr.onload = () => {
      let body: { url?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText || '{}') as {
          url?: string;
          error?: string;
        };
      } catch {
        // ignore non-JSON body
      }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body.url === 'string') {
        onProgress(100);
        resolve(body.url);
      } else {
        reject(new Error(body.error || 'Upload failed. Please try again.'));
      }
    };
    xhr.onerror = () => {
      reject(new Error('Network error during upload. Please try again.'));
    };
    const form = new FormData();
    form.append('file', file);
    form.append('kind', kind);
    xhr.send(form);
  });
}

type ListingFilter = 'all' | ListingType;

const LISTING_FILTERS: { value: ListingFilter; label: string }[] = [
  { value: 'all', label: 'All Listings' },
  { value: 'buy', label: 'Buy' },
  { value: 'rent', label: 'Rent' },
];

export default function PropertiesPage() {
  const { canEditSettings, profileLoading } = useAuth();
  const canManage = canEditSettings && !profileLoading;

  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters
  const [listingFilter, setListingFilter] = useState<ListingFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);

  // Slide-over drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [listingType, setListingType] = useState<ListingType>('buy');
  const [propertyType, setPropertyType] = useState<PropertyType>('apartment');
  const [bhk, setBhk] = useState('3BHK');
  const [budgetInr, setBudgetInr] = useState('');
  const [areaSqft, setAreaSqft] = useState('');
  const [locality, setLocality] = useState('');
  const [reraId, setReraId] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [googleMapsUrl, setGoogleMapsUrl] = useState('');
  const [locationLat, setLocationLat] = useState('');
  const [locationLng, setLocationLng] = useState('');
  const [isActive, setIsActive] = useState(true);

  // Media upload & Google Maps share link resolution state
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const mapResolveSeqRef = useRef(0);
  const lastResolvedInputRef = useRef('');

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<number | null>(null);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [showPhotoUrlFallback, setShowPhotoUrlFallback] = useState(false);

  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoUploadError, setVideoUploadError] = useState<string | null>(null);
  const [showVideoUrlFallback, setShowVideoUrlFallback] = useState(false);

  const [resolvingMap, setResolvingMap] = useState(false);
  const [mapResolveError, setMapResolveError] = useState<string | null>(null);
  const [showManualCoords, setShowManualCoords] = useState(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/catalog', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to load property inventory');
        return;
      }
      setItems((data.items ?? []) as CatalogItem[]);
    } catch {
      toast.error('Network error loading property inventory');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const resetUploadAndMapHelpers = () => {
    mapResolveSeqRef.current += 1;
    lastResolvedInputRef.current = '';
    setUploadingPhoto(false);
    setPhotoProgress(null);
    setPhotoUploadError(null);
    setShowPhotoUrlFallback(false);
    setUploadingVideo(false);
    setVideoProgress(null);
    setVideoUploadError(null);
    setShowVideoUrlFallback(false);
    setResolvingMap(false);
    setMapResolveError(null);
    setShowManualCoords(false);
  };

  const openCreateDrawer = () => {
    setEditingItem(null);
    setFormError(null);
    setName('');
    setDescription('');
    setListingType('buy');
    setPropertyType('apartment');
    setBhk('3BHK');
    setBudgetInr('');
    setAreaSqft('');
    setLocality('');
    setReraId('');
    setThumbnailUrl('');
    setVideoUrl('');
    setGoogleMapsUrl('');
    setLocationLat('');
    setLocationLng('');
    setIsActive(true);
    resetUploadAndMapHelpers();
    setDrawerOpen(true);
  };

  const openEditDrawer = (item: CatalogItem) => {
    setEditingItem(item);
    setFormError(null);
    setName(item.name);
    setDescription(item.description ?? '');
    setListingType(item.listing_type ?? 'buy');
    setPropertyType(item.property_type ?? 'apartment');
    setBhk(item.bhk ?? '');
    setBudgetInr(item.budget_inr != null ? String(item.budget_inr) : '');
    setAreaSqft(item.area_sqft != null ? String(item.area_sqft) : '');
    setLocality(item.locality ?? '');
    setReraId(item.rera_id ?? '');
    setThumbnailUrl(item.thumbnail_url ?? '');
    setVideoUrl(item.video_url ?? '');
    setGoogleMapsUrl(item.google_maps_url ?? '');
    setLocationLat(item.location_lat != null ? String(item.location_lat) : '');
    setLocationLng(item.location_lng != null ? String(item.location_lng) : '');
    setIsActive(item.is_active);
    resetUploadAndMapHelpers();
    lastResolvedInputRef.current =
      item.google_maps_url &&
      item.location_lat != null &&
      item.location_lng != null
        ? item.google_maps_url.trim()
        : '';
    setDrawerOpen(true);
  };

  const handleMediaFileSelected = async (
    kind: PropertyMediaKind,
    file: File | undefined,
  ) => {
    if (!file) return;
    const isImage = kind === 'image';
    if (isImage) {
      setPhotoUploadError(null);
    } else {
      setVideoUploadError(null);
    }

    const check = validatePropertyMediaUpload({
      kind,
      mimeType: file.type,
      size: file.size,
    });
    if (!check.ok) {
      if (isImage) {
        setPhotoUploadError(check.error);
      } else {
        setVideoUploadError(check.error);
      }
      return;
    }

    if (isImage) {
      setUploadingPhoto(true);
      setPhotoProgress(0);
    } else {
      setUploadingVideo(true);
      setVideoProgress(0);
    }

    try {
      const uploadedUrl = await uploadPropertyMediaWithProgress(
        file,
        kind,
        (pct) => {
          if (isImage) setPhotoProgress(pct);
          else setVideoProgress(pct);
        },
      );
      if (isImage) {
        setThumbnailUrl(uploadedUrl);
        toast.success('Photo uploaded');
      } else {
        setVideoUrl(uploadedUrl);
        toast.success('Walkthrough video uploaded');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      if (isImage) setPhotoUploadError(msg);
      else setVideoUploadError(msg);
    } finally {
      if (isImage) {
        setUploadingPhoto(false);
        setPhotoProgress(null);
      } else {
        setUploadingVideo(false);
        setVideoProgress(null);
      }
    }
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const trimmed = googleMapsUrl.trim();
    if (!trimmed) {
      setResolvingMap(false);
      setMapResolveError(null);
      lastResolvedInputRef.current = '';
      return;
    }
    if (trimmed === lastResolvedInputRef.current) return;
    if (!isValidHttpsUrl(trimmed)) return;

    const seq = ++mapResolveSeqRef.current;
    const timer = window.setTimeout(async () => {
      setResolvingMap(true);
      setMapResolveError(null);
      try {
        const res = await fetch('/api/properties/resolve-map', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
        });
        const data = await res.json().catch(() => ({}));
        if (mapResolveSeqRef.current !== seq) return;
        if (!res.ok) {
          setMapResolveError(
            data?.error ?? 'Could not read coordinates from this Maps link.',
          );
          return;
        }
        if (
          typeof data.location_lat === 'number' &&
          typeof data.location_lng === 'number'
        ) {
          setLocationLat(String(data.location_lat));
          setLocationLng(String(data.location_lng));
          const canonicalUrl =
            typeof data.resolved_url === 'string' && data.resolved_url
              ? data.resolved_url
              : trimmed;
          lastResolvedInputRef.current = trimmed;
          if (canonicalUrl !== trimmed) {
            lastResolvedInputRef.current = canonicalUrl;
            setGoogleMapsUrl(canonicalUrl);
          }
          setMapResolveError(null);
        }
      } catch {
        if (mapResolveSeqRef.current !== seq) return;
        setMapResolveError('Network error resolving Google Maps link.');
      } finally {
        if (mapResolveSeqRef.current === seq) {
          setResolvingMap(false);
        }
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [drawerOpen, googleMapsUrl]);

  const handleSaveProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Property title is required.');
      return;
    }

    let parsedBudget: number | null = null;
    if (budgetInr.trim()) {
      const n = Number(budgetInr.trim());
      if (!Number.isSafeInteger(n) || n < 0) {
        setFormError('Budget / Rent (INR) must be a non-negative whole number.');
        return;
      }
      parsedBudget = n;
    }

    let parsedArea: number | null = null;
    if (areaSqft.trim()) {
      const n = Number(areaSqft.trim());
      if (!Number.isInteger(n) || n <= 0) {
        setFormError('Area (sq.ft.) must be a positive whole number.');
        return;
      }
      parsedArea = n;
    }

    const trimmedThumb = thumbnailUrl.trim();
    if (trimmedThumb && !isValidThumbnailUrl(trimmedThumb)) {
      setFormError(
        'Thumbnail URL must start with https:// or be a root-relative /path.',
      );
      return;
    }

    const trimmedVideo = videoUrl.trim();
    if (trimmedVideo && !isValidHttpsUrl(trimmedVideo)) {
      setFormError('Walkthrough Video URL must start with https://.');
      return;
    }

    const trimmedMapsUrl = googleMapsUrl.trim();
    if (trimmedMapsUrl && !isValidHttpsUrl(trimmedMapsUrl)) {
      setFormError('Google Maps URL must start with https://.');
      return;
    }

    let parsedLat: number | null = null;
    if (locationLat.trim()) {
      const n = Number(locationLat.trim());
      if (!Number.isFinite(n) || n < -90 || n > 90) {
        setFormError('Latitude must be a number between -90 and 90.');
        return;
      }
      parsedLat = n;
    }

    let parsedLng: number | null = null;
    if (locationLng.trim()) {
      const n = Number(locationLng.trim());
      if (!Number.isFinite(n) || n < -180 || n > 180) {
        setFormError('Longitude must be a number between -180 and 180.');
        return;
      }
      parsedLng = n;
    }

    const payload = {
      name: trimmedName,
      description: description.trim() || null,
      job_mode: 'site_survey' as const,
      visiting_or_base_fee: editingItem?.visiting_or_base_fee ?? 0,
      fee_waived_on_service: editingItem?.fee_waived_on_service ?? true,
      requires_bill_or_photo: editingItem?.requires_bill_or_photo ?? false,
      repeat_cycle_days: editingItem?.repeat_cycle_days ?? null,
      is_active: isActive,
      listing_type: listingType,
      property_type: propertyType,
      bhk: bhk.trim() || null,
      budget_inr: parsedBudget,
      area_sqft: parsedArea,
      locality: locality.trim() || null,
      rera_id: reraId.trim() || null,
      thumbnail_url: trimmedThumb || null,
      video_url: trimmedVideo || null,
      google_maps_url: trimmedMapsUrl || null,
      location_lat: parsedLat,
      location_lng: parsedLng,
    };

    setSaving(true);
    try {
      const url = editingItem ? `/api/catalog/${editingItem.id}` : '/api/catalog';
      const method = editingItem ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data?.error ?? 'Failed to save property');
        return;
      }
      const saved = data.item as CatalogItem;
      if (editingItem) {
        setItems((prev) => prev.map((it) => (it.id === saved.id ? saved : it)));
        toast.success('Property updated');
      } else {
        setItems((prev) => [saved, ...prev]);
        toast.success('Property added to inventory');
      }
      setDrawerOpen(false);
    } catch {
      setFormError('Network error saving property');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: CatalogItem, nextActive: boolean) => {
    if (!canManage) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/catalog/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to update listing status');
        return;
      }
      const saved = data.item as CatalogItem;
      setItems((prev) => prev.map((it) => (it.id === saved.id ? saved : it)));
    } catch {
      toast.error('Network error updating listing status');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: CatalogItem) => {
    if (!canManage) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/catalog/${item.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to delete property');
        return;
      }
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      toast.success('Property removed');
    } catch {
      toast.error('Network error deleting property');
    } finally {
      setBusyId(null);
    }
  };

  const counts = useMemo(() => {
    const active = items.filter((i) => i.is_active).length;
    const buy = items.filter((i) => i.listing_type === 'buy').length;
    const rent = items.filter((i) => i.listing_type === 'rent').length;
    return { total: items.length, active, buy, rent };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeOnly && !item.is_active) return false;
      if (listingFilter !== 'all' && item.listing_type !== listingFilter) {
        return false;
      }
      if (q) {
        const haystack = [
          item.name,
          item.locality,
          item.bhk,
          item.rera_id,
          item.property_type,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, activeOnly, listingFilter, searchQuery]);

  const liveBudgetPreview = useMemo(() => {
    const raw = budgetInr.trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 0) return null;
    return formatInrPrice(n, listingType);
  }, [budgetInr, listingType]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Catalog · {counts.active} Active · {counts.buy} Buy · {counts.rent}{' '}
            Rent
          </p>
          <h2 className="mt-1 font-display text-3xl font-normal tracking-normal text-foreground sm:text-4xl">
            Property Inventory
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadCatalog()}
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
            canAct={canManage}
            gateReason="Account admins or owners can add or edit properties"
            onClick={openCreateDrawer}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add Property
          </GatedButton>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1">
            {LISTING_FILTERS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setListingFilter(opt.value)}
                className={cn(
                  'whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3',
                  listingFilter === opt.value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setActiveOnly((prev) => !prev)}
            aria-pressed={activeOnly}
            className={cn(
              'h-9 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors',
              activeOnly
                ? 'border-primary/35 bg-primary-soft text-primary'
                : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            Active only
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search locality, BHK, RERA ID..."
            aria-label="Search properties by locality, title, BHK, or RERA ID"
            className="h-9 bg-card pl-8 text-xs"
          />
        </div>
      </div>

      {/* Photo-Led 3-Column Gallery */}
      {loading ? (
        <div
          className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3"
          aria-busy="true"
          aria-label="Loading property inventory"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="overflow-hidden rounded-xl border border-border bg-card"
            >
              <Skeleton className="aspect-[16/10] w-full rounded-none" />
              <div className="space-y-3 p-5">
                <Skeleton className="h-6 w-28" />
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-9 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-14 text-center">
          <p className="font-display text-2xl font-normal text-foreground">
            {items.length === 0
              ? 'No properties in your catalog yet'
              : 'No matching properties'}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {items.length === 0
              ? 'Add listings with BHK, budget, locality, and photos so WhatsApp AI can match buyers and book site visits.'
              : 'Try clearing the locality search or switching the Buy/Rent filter.'}
          </p>
          {items.length === 0 && canManage ? (
            <Button
              type="button"
              size="sm"
              className="mt-4"
              onClick={openCreateDrawer}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Add First Property
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const isBusy = busyId === item.id;
            const priceLabel = formatInrPrice(
              item.budget_inr,
              item.listing_type,
            );
            const areaLabel = formatAreaSqft(item.area_sqft);
            const propTypeLabel = item.property_type
              ? PROPERTY_TYPE_LABELS[item.property_type]
              : null;

            return (
              <article
                key={item.id}
                className={cn(
                  'group/card flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-shadow hover:shadow-sm',
                  !item.is_active && 'opacity-75',
                )}
              >
                {/* 16:10 Architectural Cover Photo */}
                <div className="relative border-b border-border/80">
                  <PropertyThumbnail
                    src={item.thumbnail_url}
                    alt={item.name}
                    aspect="16/10"
                    className="w-full"
                  />

                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    {item.listing_type ? (
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] shadow-xs',
                          item.listing_type === 'buy'
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-terracotta text-white',
                        )}
                      >
                        {item.listing_type}
                      </span>
                    ) : null}
                    {propTypeLabel ? (
                      <span className="rounded-full bg-card/92 px-2.5 py-0.5 text-[10px] font-medium text-foreground backdrop-blur-xs">
                        {propTypeLabel}
                      </span>
                    ) : null}
                  </div>

                  {!item.is_active ? (
                    <Badge
                      variant="secondary"
                      className="absolute top-3 right-3 text-[10px]"
                    >
                      Inactive
                    </Badge>
                  ) : null}
                </div>

                {/* Editorial Details */}
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-display text-2xl font-normal tabular-nums text-foreground">
                      {priceLabel ?? 'Price on request'}
                    </span>
                    {item.rera_id ? (
                      <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                        <ShieldCheck className="h-3 w-3 text-primary" />
                        {item.rera_id}
                      </span>
                    ) : null}
                  </div>

                  <h3 className="mt-1.5 line-clamp-1 text-base font-medium text-foreground">
                    {item.name}
                  </h3>

                  {item.locality ? (
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <p className="flex min-w-0 items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.locality}</span>
                      </p>
                      {(item.video_url || item.google_maps_url) && (
                        <div className="flex shrink-0 items-center gap-2 text-[11px]">
                          {item.video_url ? (
                            <span className="inline-flex items-center gap-0.5 text-primary">
                              <Video className="h-3 w-3" />
                              Tour
                            </span>
                          ) : null}
                          {item.google_maps_url &&
                          isValidHttpsUrl(item.google_maps_url) ? (
                            <a
                              href={item.google_maps_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-primary hover:underline"
                            >
                              Map
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Hairline Spec Strip */}
                  {(item.bhk || areaLabel) && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-border/80 py-2 text-xs">
                      {item.bhk ? (
                        <span className="font-medium text-foreground">
                          {item.bhk}
                        </span>
                      ) : null}
                      {item.bhk && areaLabel ? (
                        <span className="text-border">·</span>
                      ) : null}
                      {areaLabel ? (
                        <span className="tabular-nums text-muted-foreground">
                          {areaLabel}
                        </span>
                      ) : null}
                    </div>
                  )}

                  {item.description ? (
                    <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  ) : null}

                  {/* Card Footer Actions */}
                  <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                    <div className="flex items-center gap-2">
                      <Switch
                        aria-label={`Toggle ${item.name} active`}
                        checked={item.is_active}
                        disabled={!canManage || isBusy}
                        onCheckedChange={(checked) =>
                          void handleToggleActive(item, Boolean(checked))
                        }
                      />
                      <span className="text-xs text-muted-foreground">
                        {item.is_active ? 'Active' : 'Paused'}
                      </span>
                    </div>

                    {canManage ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit ${item.name}`}
                          disabled={isBusy}
                          onClick={() => openEditDrawer(item)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete ${item.name}`}
                          disabled={isBusy}
                          onClick={() => void handleDelete(item)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Property Slide-Over Drawer */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent
          side="right"
          className="flex flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border px-4 py-4 pr-12 sm:px-6 sm:py-5">
            <SheetTitle className="font-display text-2xl font-normal">
              {editingItem ? 'Edit Property' : 'Add Property Listing'}
            </SheetTitle>
            <SheetDescription>
              Saved to your catalog for WhatsApp AI matching, Site Visits, and
              the Broker Copilot.
            </SheetDescription>
          </SheetHeader>

          <form
            onSubmit={handleSaveProperty}
            className="flex flex-1 flex-col overflow-hidden"
          >
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              {formError ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {formError}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="prop-name">Property Title</Label>
                <Input
                  id="prop-name"
                  required
                  placeholder="Kalinga Enclave 3BHK — Civil Township"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="prop-listing-type">Listing Type</Label>
                  <select
                    id="prop-listing-type"
                    value={listingType}
                    onChange={(e) =>
                      setListingType(e.target.value as ListingType)
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                  >
                    <option value="buy">Buy (Sale)</option>
                    <option value="rent">Rent (Monthly)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="prop-type">Property Type</Label>
                  <select
                    id="prop-type"
                    value={propertyType}
                    onChange={(e) =>
                      setPropertyType(e.target.value as PropertyType)
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary"
                  >
                    {PROPERTY_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {PROPERTY_TYPE_LABELS[pt]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="prop-bhk">BHK / Config</Label>
                  <Input
                    id="prop-bhk"
                    placeholder="3BHK"
                    value={bhk}
                    onChange={(e) => setBhk(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="prop-budget">
                    {listingType === 'rent' ? 'Rent / mo (₹)' : 'Price (₹)'}
                  </Label>
                  <Input
                    id="prop-budget"
                    type="number"
                    min={0}
                    step={1}
                    placeholder={listingType === 'rent' ? '18000' : '6850000'}
                    value={budgetInr}
                    onChange={(e) => setBudgetInr(e.target.value)}
                    className="tabular-nums"
                  />
                  {liveBudgetPreview ? (
                    <p className="text-[11px] font-medium tabular-nums text-primary">
                      {liveBudgetPreview}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="prop-area">Area (sq.ft.)</Label>
                  <Input
                    id="prop-area"
                    type="number"
                    min={1}
                    step={1}
                    placeholder="1540"
                    value={areaSqft}
                    onChange={(e) => setAreaSqft(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="prop-locality">Locality</Label>
                  <Input
                    id="prop-locality"
                    placeholder="Civil Township"
                    value={locality}
                    onChange={(e) => setLocality(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="prop-rera">RERA ID</Label>
                  <Input
                    id="prop-rera"
                    placeholder="RP/27/2025/01142"
                    value={reraId}
                    onChange={(e) => setReraId(e.target.value)}
                  />
                </div>
              </div>

              {/* Cover Photo Picker */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Cover Photo</Label>
                  <button
                    type="button"
                    onClick={() => setShowPhotoUrlFallback((prev) => !prev)}
                    className="text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    {showPhotoUrlFallback ? 'Hide URL input' : 'or paste URL'}
                  </button>
                </div>

                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  aria-label="Upload cover photo file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleMediaFileSelected('image', file);
                  }}
                />

                {thumbnailUrl.trim() ? (
                  <div className="space-y-2">
                    <PropertyThumbnail
                      src={thumbnailUrl}
                      alt="Property cover preview"
                      aspect="16/10"
                      className="w-full rounded-lg border border-border"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={uploadingPhoto || saving}
                        onClick={() => photoInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" />
                        Replace Photo
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={uploadingPhoto || saving}
                        onClick={() => {
                          setThumbnailUrl('');
                          setPhotoUploadError(null);
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="mr-1 h-3.5 w-3.5" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={uploadingPhoto || saving}
                    onClick={() => photoInputRef.current?.click()}
                    className="flex w-full items-center justify-between gap-2.5 rounded-lg border border-dashed border-border bg-muted/25 px-3 py-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/45 disabled:opacity-60 sm:px-4"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-primary">
                        <ImagePlus className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          Upload Photo
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          JPG, PNG, or WebP · max 5 MB
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 whitespace-nowrap rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground">
                      Choose file
                    </span>
                  </button>
                )}

                {uploadingPhoto ? (
                  <div className="space-y-1" role="status" aria-live="polite">
                    <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                      <span>Uploading photo...</span>
                      <span>{photoProgress ?? 0}%</span>
                    </div>
                    <progress
                      max={100}
                      value={photoProgress ?? 0}
                      aria-label="Cover photo upload progress"
                      className="h-1.5 w-full accent-primary"
                    />
                  </div>
                ) : null}

                {photoUploadError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {photoUploadError}
                  </p>
                ) : null}

                {showPhotoUrlFallback ? (
                  <div className="space-y-1 pt-1">
                    <Label htmlFor="prop-thumbnail" className="text-xs">
                      Cover Photo URL (optional fallback)
                    </Label>
                    <Input
                      id="prop-thumbnail"
                      placeholder="https://images.unsplash.com/photo-..."
                      value={thumbnailUrl}
                      onChange={(e) => setThumbnailUrl(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>

              {/* Walkthrough Video Picker */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Walkthrough Video</Label>
                  <button
                    type="button"
                    onClick={() => setShowVideoUrlFallback((prev) => !prev)}
                    className="text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    {showVideoUrlFallback ? 'Hide URL input' : 'or paste URL'}
                  </button>
                </div>

                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4"
                  className="sr-only"
                  aria-label="Upload walkthrough video file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleMediaFileSelected('video', file);
                  }}
                />

                {videoUrl.trim() && isValidHttpsUrl(videoUrl) ? (
                  <div className="space-y-2">
                    <video
                      src={videoUrl.trim()}
                      controls
                      playsInline
                      preload="metadata"
                      className="aspect-video w-full rounded-lg border border-border bg-black/90 object-contain"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={uploadingVideo || saving}
                        onClick={() => videoInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" />
                        Replace Video
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={uploadingVideo || saving}
                        onClick={() => {
                          setVideoUrl('');
                          setVideoUploadError(null);
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="mr-1 h-3.5 w-3.5" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={uploadingVideo || saving}
                    onClick={() => videoInputRef.current?.click()}
                    className="flex w-full items-center justify-between gap-2.5 rounded-lg border border-dashed border-border bg-muted/25 px-3 py-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/45 disabled:opacity-60 sm:px-4"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-primary">
                        <Video className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          Upload Video (MP4, max 16 MB)
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Sent directly on WhatsApp when buyers ask for a tour
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 whitespace-nowrap rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground">
                      Choose file
                    </span>
                  </button>
                )}

                {uploadingVideo ? (
                  <div className="space-y-1" role="status" aria-live="polite">
                    <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                      <span>Uploading video...</span>
                      <span>{videoProgress ?? 0}%</span>
                    </div>
                    <progress
                      max={100}
                      value={videoProgress ?? 0}
                      aria-label="Walkthrough video upload progress"
                      className="h-1.5 w-full accent-primary"
                    />
                  </div>
                ) : null}

                {videoUploadError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {videoUploadError}
                  </p>
                ) : null}

                {showVideoUrlFallback ? (
                  <div className="space-y-1 pt-1">
                    <Label htmlFor="prop-video" className="text-xs">
                      Walkthrough Video URL (optional fallback)
                    </Label>
                    <Input
                      id="prop-video"
                      placeholder="https://.../walkthrough.mp4"
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>

              {/* Google Maps Share Link + Auto Coordinates */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="prop-maps-url">
                    Paste Google Maps Share Link
                  </Label>
                  <button
                    type="button"
                    onClick={() => setShowManualCoords((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    <span>Manual coordinates</span>
                    <ChevronDown
                      className={cn(
                        'h-3 w-3 transition-transform',
                        showManualCoords && 'rotate-180',
                      )}
                    />
                  </button>
                </div>

                <div className="relative">
                  <Input
                    id="prop-maps-url"
                    placeholder="https://maps.app.goo.gl/... or Google Maps URL"
                    value={googleMapsUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGoogleMapsUrl(val);
                      if (!val.trim()) {
                        setLocationLat('');
                        setLocationLng('');
                        setMapResolveError(null);
                      }
                    }}
                    className={cn(resolvingMap && 'pr-8')}
                  />
                  {resolvingMap ? (
                    <Loader2 className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                  ) : null}
                </div>

                {locationLat.trim() &&
                locationLng.trim() &&
                Number.isFinite(Number(locationLat)) &&
                Number.isFinite(Number(locationLng)) &&
                Number(locationLat) >= -90 &&
                Number(locationLat) <= 90 &&
                Number(locationLng) >= -180 &&
                Number(locationLng) <= 180 ? (
                  <div
                    className="flex items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary-soft px-3 py-1.5 text-xs text-primary"
                    role="status"
                    aria-live="polite"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-medium tabular-nums">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        Location pinned ({Number(locationLat).toFixed(4)},{' '}
                        {Number(locationLng).toFixed(4)})
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setGoogleMapsUrl('');
                        setLocationLat('');
                        setLocationLng('');
                        setMapResolveError(null);
                        lastResolvedInputRef.current = '';
                      }}
                      className="shrink-0 text-[11px] font-medium text-primary/80 hover:text-primary hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                ) : null}

                {mapResolveError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {mapResolveError}
                  </p>
                ) : null}

                {showManualCoords ? (
                  <div className="grid gap-3 rounded-lg border border-border bg-muted/25 p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="prop-lat" className="text-xs">
                        Latitude
                      </Label>
                      <Input
                        id="prop-lat"
                        type="number"
                        step="any"
                        min={-90}
                        max={90}
                        placeholder="22.2275"
                        value={locationLat}
                        onChange={(e) => setLocationLat(e.target.value)}
                        className="tabular-nums"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="prop-lng" className="text-xs">
                        Longitude
                      </Label>
                      <Input
                        id="prop-lng"
                        type="number"
                        step="any"
                        min={-180}
                        max={180}
                        placeholder="84.8202"
                        value={locationLng}
                        onChange={(e) => setLocationLng(e.target.value)}
                        className="tabular-nums"
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prop-description">Description & Highlights</Label>
                <Textarea
                  id="prop-description"
                  rows={3}
                  placeholder="East-facing layout, modular kitchen, covered parking, walking distance to..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3.5 py-2.5">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Active in catalog
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Visible to WhatsApp AI and Site Visit scheduling
                  </p>
                </div>
                <Switch
                  aria-label="Active in catalog"
                  checked={isActive}
                  onCheckedChange={(v) => setIsActive(Boolean(v))}
                />
              </div>
            </div>

            <SheetFooter className="flex-row justify-end gap-2 border-t border-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDrawerOpen(false)}
                disabled={saving || uploadingPhoto || uploadingVideo}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving || uploadingPhoto || uploadingVideo}
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : editingItem ? (
                  'Save Changes'
                ) : (
                  'Create Property'
                )}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
