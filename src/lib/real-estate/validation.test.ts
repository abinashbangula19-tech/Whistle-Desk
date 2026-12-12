import { describe, expect, it } from 'vitest';

import {
  isValidHttpsUrl,
  isValidThumbnailUrl,
  parseCatalogRealEstateFields,
  parseOptionalLeadTemperature,
  parseOptionalVisitStatus,
  syncVisitStatusToJobStatus,
} from './validation';

describe('real-estate validation helpers', () => {
  it('maps visit_status values onto coarse service_jobs.status', () => {
    expect(syncVisitStatusToJobStatus('scheduled')).toBe('scheduled');
    expect(syncVisitStatusToJobStatus('confirmed')).toBe('scheduled');
    expect(syncVisitStatusToJobStatus('rescheduled')).toBe('scheduled');
    expect(syncVisitStatusToJobStatus('visited')).toBe('completed');
    expect(syncVisitStatusToJobStatus('shortlisted')).toBe('completed');
    expect(syncVisitStatusToJobStatus('offer_made')).toBe('completed');
    expect(syncVisitStatusToJobStatus('cancelled')).toBe('cancelled');
    expect(syncVisitStatusToJobStatus('no_show')).toBe('cancelled');
  });

  it('validates thumbnail URLs to allow https:// or root-relative paths only', () => {
    expect(
      isValidThumbnailUrl('https://images.unsplash.com/photo-1545324418-cc1a3fa10c00'),
    ).toBe(true);
    expect(isValidThumbnailUrl('/properties/villa.svg')).toBe(true);
    expect(isValidThumbnailUrl('http://example.com/a.jpg')).toBe(false);
    expect(isValidThumbnailUrl('//cdn.example.com/a.jpg')).toBe(false);
    expect(isValidThumbnailUrl('javascript:alert(1)')).toBe(false);
    expect(isValidThumbnailUrl('data:image/png;base64,abc')).toBe(false);
    expect(isValidThumbnailUrl('   ')).toBe(false);
  });

  it('parses only explicitly provided real-estate catalog fields and rejects invalid values', () => {
    expect(parseCatalogRealEstateFields({ name: 'AC Service' })).toEqual({
      ok: true,
      fields: {},
    });

    expect(
      parseCatalogRealEstateFields({
        bhk: ' 3BHK ',
        budget_inr: 6850000,
        locality: ' Civil Township ',
        listing_type: 'buy',
        property_type: 'apartment',
        area_sqft: 1540,
        thumbnail_url: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00',
        rera_id: ' RP/27/2025/01142 ',
      }),
    ).toEqual({
      ok: true,
      fields: {
        bhk: '3BHK',
        budget_inr: 6850000,
        locality: 'Civil Township',
        listing_type: 'buy',
        property_type: 'apartment',
        area_sqft: 1540,
        thumbnail_url: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00',
        rera_id: 'RP/27/2025/01142',
      },
    });

    expect(
      parseCatalogRealEstateFields({
        bhk: null,
        budget_inr: null,
        thumbnail_url: '',
      }),
    ).toEqual({
      ok: true,
      fields: {
        bhk: null,
        budget_inr: null,
        thumbnail_url: null,
      },
    });

    expect(parseCatalogRealEstateFields({ budget_inr: -1 }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ budget_inr: 12.5 }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ listing_type: 'lease' }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ property_type: 'castle' }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ area_sqft: 0 }).ok).toBe(false);
    expect(
      parseCatalogRealEstateFields({ thumbnail_url: 'http://insecure.test/x.jpg' }).ok,
    ).toBe(false);

    expect(isValidHttpsUrl('https://maps.google.com/?q=22.2275,84.8202')).toBe(true);
    expect(isValidHttpsUrl('/relative/path.mp4')).toBe(false);
    expect(isValidHttpsUrl('http://insecure.test/tour.mp4')).toBe(false);

    expect(
      parseCatalogRealEstateFields({
        video_url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
        google_maps_url: 'https://maps.google.com/?q=22.2275,84.8202',
        location_lat: 22.2275,
        location_lng: 84.8202,
      }),
    ).toEqual({
      ok: true,
      fields: {
        video_url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
        google_maps_url: 'https://maps.google.com/?q=22.2275,84.8202',
        location_lat: 22.2275,
        location_lng: 84.8202,
      },
    });
    expect(parseCatalogRealEstateFields({ video_url: 'http://insecure.test/a.mp4' }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ google_maps_url: '/local-map' }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ location_lat: 91 }).ok).toBe(false);
    expect(parseCatalogRealEstateFields({ location_lng: -181 }).ok).toBe(false);
  });

  it('validates visit_status and lead_temperature enums', () => {
    expect(parseOptionalVisitStatus('shortlisted')).toEqual({
      ok: true,
      value: 'shortlisted',
    });
    expect(parseOptionalVisitStatus(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalVisitStatus('invalid_stage').ok).toBe(false);

    expect(parseOptionalLeadTemperature('hot')).toEqual({
      ok: true,
      value: 'hot',
    });
    expect(parseOptionalLeadTemperature(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalLeadTemperature('lukewarm').ok).toBe(false);
  });
});
