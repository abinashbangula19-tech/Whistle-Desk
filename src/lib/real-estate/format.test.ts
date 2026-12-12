import { describe, expect, it } from 'vitest';

import {
  formatAreaSqft,
  formatInrPrice,
  resolveEffectiveVisitStatus,
} from './format';

describe('real-estate formatting helpers', () => {
  it('formats buy and rent INR prices cleanly', () => {
    expect(formatInrPrice(6_850_000, 'buy')).toBe('₹68.5 L');
    expect(formatInrPrice(14_500_000, 'buy')).toBe('₹1.45 Cr');
    expect(formatInrPrice(20_000_000)).toBe('₹2 Cr');
    expect(formatInrPrice(18_000, 'rent')).toBe('₹18,000/mo');
    expect(formatInrPrice(125_000, 'rent')).toBe('₹1.25 L/mo');
    expect(formatInrPrice(85_000, 'buy')).toBe('₹85,000');
    expect(formatInrPrice(null)).toBeNull();
    expect(formatInrPrice(-100)).toBeNull();
  });

  it('formats carpet/built-up area in sq.ft.', () => {
    expect(formatAreaSqft(1540)).toBe('1,540 sq.ft.');
    expect(formatAreaSqft(0)).toBeNull();
    expect(formatAreaSqft(undefined)).toBeNull();
  });

  it('resolves effective visit_status with fallback from coarse status', () => {
    expect(
      resolveEffectiveVisitStatus({ status: 'scheduled', visit_status: 'shortlisted' }),
    ).toBe('shortlisted');
    expect(resolveEffectiveVisitStatus({ status: 'completed', visit_status: null })).toBe(
      'visited',
    );
    expect(resolveEffectiveVisitStatus({ status: 'en_route' })).toBe('confirmed');
    expect(resolveEffectiveVisitStatus({ status: 'cancelled' })).toBe('cancelled');
    expect(resolveEffectiveVisitStatus({ status: 'scheduled' })).toBe('scheduled');
  });
});
