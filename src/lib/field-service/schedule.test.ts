import { describe, expect, it } from 'vitest';

import {
  getJobsRangeBounds,
  parseWindowSlot,
  validateServicePincodes,
  validateWorkingHours,
  windowSlotToRangeIso,
  zonedWallTimeToIso,
} from './schedule';

describe('field-service schedule helpers', () => {
  it('converts wall-clock date + window in Asia/Kolkata (+05:30) to exact UTC ISO timestamps', () => {
    expect(zonedWallTimeToIso('2026-12-09', '10:00', 'Asia/Kolkata')).toBe(
      '2026-12-09T04:30:00.000Z',
    );
    expect(
      windowSlotToRangeIso('2026-12-09', '10:00-12:00', 'Asia/Kolkata'),
    ).toEqual({
      window_start: '2026-12-09T04:30:00.000Z',
      window_end: '2026-12-09T06:30:00.000Z',
    });
  });

  it('rejects impossible calendar dates and invalid window ranges', () => {
    expect(zonedWallTimeToIso('2026-02-30', '10:00', 'Asia/Kolkata')).toBeNull();
    expect(parseWindowSlot('14:00-12:00')).toBeNull();
    expect(parseWindowSlot('14:00-14:00')).toBeNull();
    expect(parseWindowSlot('10:00-12:00')).toEqual({
      start: '10:00',
      end: '12:00',
    });
  });

  it('computes today, tomorrow, upcoming, and all range bounds in account timezone', () => {
    // 2026-12-09T19:00:00Z is already 2026-12-10 00:30 in Asia/Kolkata (+05:30)
    const nowMs = Date.parse('2026-12-09T19:00:00.000Z');
    expect(getJobsRangeBounds('today', 'Asia/Kolkata', nowMs)).toEqual({
      startIso: '2026-12-09T18:30:00.000Z',
      endIso: '2026-12-10T18:30:00.000Z',
    });
    expect(getJobsRangeBounds('tomorrow', 'Asia/Kolkata', nowMs)).toEqual({
      startIso: '2026-12-10T18:30:00.000Z',
      endIso: '2026-12-11T18:30:00.000Z',
    });
    expect(getJobsRangeBounds('upcoming', 'Asia/Kolkata', nowMs)).toEqual({
      startIso: '2026-12-09T18:30:00.000Z',
      endIso: null,
    });
    expect(getJobsRangeBounds('all', 'Asia/Kolkata', nowMs)).toEqual({
      startIso: null,
      endIso: null,
    });
  });

  it('validates service_pincodes and working_hours strictly', () => {
    expect(validateServicePincodes([' 560001 ', '560001', '', '560038'])).toEqual({
      ok: true,
      value: ['560001', '560038'],
    });
    expect(validateServicePincodes('560001').ok).toBe(false);

    expect(
      validateWorkingHours({
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue'],
        windows: ['10:00-12:00'],
        max_jobs_per_window: 2,
      }),
    ).toEqual({
      ok: true,
      value: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue'],
        windows: ['10:00-12:00'],
        max_jobs_per_window: 2,
      },
    });

    expect(
      validateWorkingHours({
        timezone: 'Invalid/Zone',
        days: ['mon'],
        windows: ['10:00-12:00'],
        max_jobs_per_window: 2,
      }).ok,
    ).toBe(false);
    expect(
      validateWorkingHours({
        timezone: 'Asia/Kolkata',
        days: ['mon'],
        windows: ['15:00-13:00'],
        max_jobs_per_window: 2,
      }).ok,
    ).toBe(false);
    expect(
      validateWorkingHours({
        timezone: 'Asia/Kolkata',
        days: ['mon'],
        windows: ['10:00-12:00'],
        max_jobs_per_window: 0,
      }).ok,
    ).toBe(false);
  });
});
