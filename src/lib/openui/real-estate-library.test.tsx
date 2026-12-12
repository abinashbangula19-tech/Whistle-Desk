import { createParser } from '@openuidev/react-lang';
import { describe, expect, it } from 'vitest';

import { realEstateLibrary } from './real-estate-library';
import {
  buildRealEstateCopilotSystemPrompt,
  REAL_ESTATE_PROMPT_OPTIONS,
  realEstateSchemaLibrary,
  stripOpenUiFences,
} from './real-estate-schema';

const EXPECTED_COMPONENTS = [
  'CopilotSection',
  'PropertyMatchCard',
  'LeadScorecard',
  'BudgetComparisonTable',
  'SiteVisitProposal',
  'FollowUpDraftCard',
] as const;

describe('Atelier Real Estate OpenUI Library', () => {
  it('registers all 6 components identically on server schema library and client React library', () => {
    expect(realEstateSchemaLibrary.root).toBe('CopilotSection');
    expect(realEstateLibrary.root).toBe('CopilotSection');

    for (const name of EXPECTED_COMPONENTS) {
      expect(realEstateSchemaLibrary.components[name]).toBeDefined();
      expect(realEstateLibrary.components[name]).toBeDefined();
    }
  });

  it('generates a grounded system prompt containing component specs and tenant JSON', () => {
    const prompt = buildRealEstateCopilotSystemPrompt({
      account: {
        id: 'acc-1',
        name: 'Rourkela Prime Properties',
        service_pincodes: ['769004'],
        working_hours: {
          timezone: 'Asia/Kolkata',
          days: ['mon', 'tue'],
          windows: ['10:00-12:00', '15:00-17:00'],
          max_jobs_per_window: 3,
        },
      },
      properties: [
        {
          id: 'prop-1',
          name: 'Kalinga Enclave 3BHK — Civil Township',
          bhk: '3BHK',
          budget_inr: 6850000,
          locality: 'Civil Township',
          listing_type: 'buy',
          rera_id: 'RP/27/2025/01142',
        },
      ],
      site_visits: [
        {
          id: 'visit-1',
          lead_temperature: 'hot',
          visit_status: 'shortlisted',
        },
      ],
      recent_conversations: [],
    });

    for (const name of EXPECTED_COMPONENTS) {
      expect(prompt).toContain(name);
    }
    expect(prompt).toContain('ONLY cite properties');
    expect(prompt).toContain('Kalinga Enclave 3BHK — Civil Township');
    expect(prompt).toContain('RP/27/2025/01142');
    expect(prompt).toContain('769004');
  });

  it('parses all OpenUI Lang prompt examples with zero schema validation errors', () => {
    const parser = createParser(
      realEstateLibrary.toJSONSchema(),
      realEstateLibrary.root,
    );

    const examples = REAL_ESTATE_PROMPT_OPTIONS.examples ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(3);

    for (const example of examples) {
      const result = parser.parse(example);
      expect(result.root).not.toBeNull();
      expect(result.meta.errors).toEqual([]);
    }
  });

  it('strips markdown code fences cleanly around OpenUI Lang responses', () => {
    const fenced = '```openui\nroot = CopilotSection("Title", "Summary", [])\n```';
    expect(stripOpenUiFences(fenced)).toBe(
      'root = CopilotSection("Title", "Summary", [])',
    );
  });
});
