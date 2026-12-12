import type {
  LeadTemperature,
  ListingType,
  PropertyType,
  ServiceJobStatus,
  VisitStatus,
} from '@/types';

function trimDecimals(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Format an INR amount into Indian Crores / Lakhs or monthly rent display.
 * Examples: `₹68.5 L`, `₹1.45 Cr`, `₹18,000/mo`.
 */
export function formatInrPrice(
  amountInr: number | null | undefined,
  listingType?: ListingType | null,
): string | null {
  if (amountInr == null || !Number.isFinite(amountInr) || amountInr < 0) {
    return null;
  }

  if (listingType === 'rent') {
    if (amountInr >= 100_000) {
      return `₹${trimDecimals(amountInr / 100_000)} L/mo`;
    }
    return `₹${Math.round(amountInr).toLocaleString('en-IN')}/mo`;
  }

  if (amountInr >= 10_000_000) {
    return `₹${trimDecimals(amountInr / 10_000_000)} Cr`;
  }
  if (amountInr >= 100_000) {
    return `₹${trimDecimals(amountInr / 100_000)} L`;
  }
  return `₹${Math.round(amountInr).toLocaleString('en-IN')}`;
}

export function formatAreaSqft(
  areaSqft: number | null | undefined,
): string | null {
  if (areaSqft == null || !Number.isFinite(areaSqft) || areaSqft <= 0) {
    return null;
  }
  return `${Math.round(areaSqft).toLocaleString('en-IN')} sq.ft.`;
}

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  apartment: 'Apartment',
  villa: 'Villa',
  plot: 'Plot',
  commercial: 'Commercial',
  independent_house: 'Independent House',
  penthouse: 'Penthouse',
};

export const VISIT_STATUS_META: Record<
  VisitStatus,
  { label: string; dotClass: string; pillClass: string }
> = {
  scheduled: {
    label: 'Scheduled',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    pillClass:
      'border-amber-600/25 bg-amber-500/10 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300',
  },
  confirmed: {
    label: 'Confirmed',
    dotClass: 'bg-primary',
    pillClass:
      'border-primary/25 bg-primary-soft text-primary dark:border-primary/35',
  },
  visited: {
    label: 'Visited',
    dotClass: 'bg-emerald-700 dark:bg-emerald-400',
    pillClass:
      'border-emerald-700/25 bg-emerald-600/10 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
  },
  shortlisted: {
    label: 'Shortlisted',
    dotClass: 'bg-terracotta',
    pillClass:
      'border-terracotta/30 bg-terracotta-soft text-terracotta',
  },
  offer_made: {
    label: 'Offer Made',
    dotClass: 'bg-emerald-800 dark:bg-emerald-300',
    pillClass:
      'border-emerald-800/30 bg-emerald-700/15 text-emerald-900 dark:border-emerald-300/35 dark:bg-emerald-400/20 dark:text-emerald-200',
  },
  rescheduled: {
    label: 'Rescheduled',
    dotClass: 'bg-amber-700 dark:bg-amber-300',
    pillClass:
      'border-amber-700/25 bg-amber-500/10 text-amber-900 dark:border-amber-300/30 dark:bg-amber-400/15 dark:text-amber-200',
  },
  no_show: {
    label: 'No Show',
    dotClass: 'bg-stone-500 dark:bg-stone-400',
    pillClass:
      'border-border bg-muted text-muted-foreground',
  },
  cancelled: {
    label: 'Cancelled',
    dotClass: 'bg-rose-700 dark:bg-rose-400',
    pillClass:
      'border-rose-700/25 bg-rose-500/10 text-rose-800 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
  },
};

export const LEAD_TEMPERATURE_META: Record<
  LeadTemperature,
  { label: string; dotClass: string; pillClass: string }
> = {
  hot: {
    label: 'Hot',
    dotClass: 'bg-terracotta',
    pillClass:
      'border-terracotta/35 bg-terracotta-soft text-terracotta',
  },
  warm: {
    label: 'Warm',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    pillClass:
      'border-amber-600/30 bg-amber-500/10 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300',
  },
  cold: {
    label: 'Cold',
    dotClass: 'bg-slate-500 dark:bg-slate-400',
    pillClass:
      'border-border bg-muted/80 text-muted-foreground',
  },
};

/**
 * Resolve the effective 8-stage `VisitStatus` for legacy rows where only
 * `service_jobs.status` is populated.
 */
export function resolveEffectiveVisitStatus(job: {
  status: ServiceJobStatus;
  visit_status?: VisitStatus | null;
}): VisitStatus {
  if (job.visit_status) return job.visit_status;
  switch (job.status) {
    case 'completed':
      return 'visited';
    case 'cancelled':
      return 'cancelled';
    case 'en_route':
      return 'confirmed';
    case 'scheduled':
    default:
      return 'scheduled';
  }
}
