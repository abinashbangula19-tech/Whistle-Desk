import type { WorkingHours } from '@/types';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const ALL_WORKING_DAYS = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
] as const;

export type WorkingDay = (typeof ALL_WORKING_DAYS)[number];

export const DEFAULT_WORKING_DAYS: WorkingDay[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
];

export const DEFAULT_WORKING_WINDOWS: string[] = [
  '10:00-12:00',
  '12:00-14:00',
  '15:00-17:00',
  '17:00-19:00',
];

export const DEFAULT_MAX_JOBS_PER_WINDOW = 2;

export const DEFAULT_WORKING_HOURS: WorkingHours = {
  timezone: DEFAULT_TIMEZONE,
  days: [...DEFAULT_WORKING_DAYS],
  windows: [...DEFAULT_WORKING_WINDOWS],
  max_jobs_per_window: DEFAULT_MAX_JOBS_PER_WINDOW,
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WINDOW_RE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function parseWindowSlot(
  slot: string,
): { start: string; end: string } | null {
  const trimmed = slot.trim();
  const m = WINDOW_RE.exec(trimmed);
  if (!m) return null;
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  if (endMin <= startMin) return null;
  return {
    start: `${m[1]}:${m[2]}`,
    end: `${m[3]}:${m[4]}`,
  };
}

function zonedPartsAsUtcMs(epochMs: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(new Date(epochMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return Date.UTC(
    map.year,
    map.month - 1,
    map.day,
    map.hour,
    map.minute,
    map.second,
    0,
  );
}

/**
 * Convert a wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) in `timeZone`
 * into an exact UTC ISO-8601 timestamp (`...Z`).
 */
export function zonedWallTimeToIso(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): string | null {
  const dm = DATE_RE.exec(dateStr.trim());
  const tm = TIME_RE.exec(timeStr.trim());
  if (!dm || !tm || !isValidTimeZone(timeZone)) return null;

  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);

  // Reject invalid calendar dates like 2026-02-30.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const diff1 = zonedPartsAsUtcMs(utcGuess, timeZone) - utcGuess;
  const pass1 = utcGuess - diff1;
  const diff2 = zonedPartsAsUtcMs(pass1, timeZone) - pass1;
  const exactMs = utcGuess - diff2;
  return new Date(exactMs).toISOString();
}

export function windowSlotToRangeIso(
  dateStr: string,
  slot: string,
  timeZone: string,
): { window_start: string; window_end: string } | null {
  const parsed = parseWindowSlot(slot);
  if (!parsed) return null;
  const window_start = zonedWallTimeToIso(dateStr, parsed.start, timeZone);
  const window_end = zonedWallTimeToIso(dateStr, parsed.end, timeZone);
  if (!window_start || !window_end) return null;
  if (Date.parse(window_end) <= Date.parse(window_start)) return null;
  return { window_start, window_end };
}

export function getZonedDateString(
  nowMs: number,
  timeZone: string,
): string {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function addDaysToDateString(dateStr: string, days: number): string {
  const dm = DATE_RE.exec(dateStr.trim());
  if (!dm) return dateStr;
  const d = new Date(
    Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]) + days),
  );
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export type JobsRange = 'today' | 'tomorrow' | 'upcoming' | 'all';

export function getJobsRangeBounds(
  range: JobsRange,
  timeZone: string,
  nowMs = Date.now(),
): { startIso: string | null; endIso: string | null } {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  if (range === 'all') {
    return { startIso: null, endIso: null };
  }
  const todayStr = getZonedDateString(nowMs, tz);
  const tomorrowStr = addDaysToDateString(todayStr, 1);
  const dayAfterStr = addDaysToDateString(todayStr, 2);

  if (range === 'today') {
    return {
      startIso: zonedWallTimeToIso(todayStr, '00:00', tz),
      endIso: zonedWallTimeToIso(tomorrowStr, '00:00', tz),
    };
  }
  if (range === 'tomorrow') {
    return {
      startIso: zonedWallTimeToIso(tomorrowStr, '00:00', tz),
      endIso: zonedWallTimeToIso(dayAfterStr, '00:00', tz),
    };
  }
  return {
    startIso: zonedWallTimeToIso(todayStr, '00:00', tz),
    endIso: null,
  };
}

export function formatJobWindow(
  windowStart: string,
  windowEnd: string,
  timeZone: string,
): { dateLabel: string; timeRangeLabel: string } {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const start = new Date(windowStart);
  const end = new Date(windowEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { dateLabel: windowStart, timeRangeLabel: '' };
  }
  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(start);
  const timeFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return {
    dateLabel,
    timeRangeLabel: `${timeFmt.format(start)} – ${timeFmt.format(end)}`,
  };
}

export function validateServicePincodes(
  raw: unknown,
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "'service_pincodes' must be an array of strings" };
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      return {
        ok: false,
        error: "'service_pincodes' entries must be strings",
      };
    }
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return { ok: true, value: out };
}

const VALID_DAYS_SET = new Set<string>(ALL_WORKING_DAYS);

export function validateWorkingHours(
  raw: unknown,
): { ok: true; value: WorkingHours | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: "'working_hours' must be an object or null" };
  }
  const obj = raw as Record<string, unknown>;

  const timezone =
    typeof obj.timezone === 'string' ? obj.timezone.trim() : '';
  if (!timezone || !isValidTimeZone(timezone)) {
    return {
      ok: false,
      error: "'working_hours.timezone' must be a valid IANA timezone",
    };
  }

  if (!Array.isArray(obj.days) || obj.days.length === 0) {
    return {
      ok: false,
      error: "'working_hours.days' must be a non-empty array",
    };
  }
  const days: string[] = [];
  const seenDays = new Set<string>();
  for (const d of obj.days) {
    if (typeof d !== 'string' || !VALID_DAYS_SET.has(d)) {
      return {
        ok: false,
        error:
          "'working_hours.days' entries must be mon, tue, wed, thu, fri, sat, or sun",
      };
    }
    if (!seenDays.has(d)) {
      seenDays.add(d);
      days.push(d);
    }
  }

  if (!Array.isArray(obj.windows) || obj.windows.length === 0) {
    return {
      ok: false,
      error: "'working_hours.windows' must be a non-empty array",
    };
  }
  const windows: string[] = [];
  const seenWindows = new Set<string>();
  for (const w of obj.windows) {
    if (typeof w !== 'string') {
      return {
        ok: false,
        error: "'working_hours.windows' entries must be strings",
      };
    }
    const parsed = parseWindowSlot(w);
    if (!parsed) {
      return {
        ok: false,
        error: `Invalid arrival window "${w}"; expected HH:MM-HH:MM with end > start`,
      };
    }
    const normalized = `${parsed.start}-${parsed.end}`;
    if (!seenWindows.has(normalized)) {
      seenWindows.add(normalized);
      windows.push(normalized);
    }
  }

  const maxJobs = obj.max_jobs_per_window;
  if (
    typeof maxJobs !== 'number' ||
    !Number.isInteger(maxJobs) ||
    maxJobs < 1
  ) {
    return {
      ok: false,
      error: "'working_hours.max_jobs_per_window' must be an integer >= 1",
    };
  }

  return {
    ok: true,
    value: {
      timezone,
      days,
      windows,
      max_jobs_per_window: maxJobs,
    },
  };
}
