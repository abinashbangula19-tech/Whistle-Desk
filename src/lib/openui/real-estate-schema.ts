import {
  createLibrary,
  defineComponent,
  type PromptOptions,
} from '@openuidev/lang-core';
import { z } from 'zod/v4';

// ============================================================
// Server + client shared Zod v4 component schemas for the
// Whistle-Desk Real Estate Broker Copilot (OpenUI Lang v1.3.0).
//
// IMPORTANT: Required fields MUST precede optional fields because
// OpenUI Lang maps positional arguments in Zod object key order.
// ============================================================

export const PropertyMatchCardPropsSchema = z.object({
  title: z.string().describe('Property or project title'),
  locality: z.string().describe('Neighborhood or locality name'),
  listingType: z.enum(['buy', 'rent']).describe('Listing mode: buy or rent'),
  budgetInr: z
    .number()
    .describe('Price in INR for buy, or monthly rent in INR for rent'),
  bhk: z.string().describe('Configuration label such as 2BHK, 3BHK, Plot, Commercial'),
  rationale: z
    .string()
    .describe('Concise 1-2 sentence broker rationale matching the buyer query'),
  areaSqft: z.number().optional().describe('Carpet or built-up area in sq.ft.'),
  propertyType: z
    .string()
    .optional()
    .describe('apartment, villa, plot, commercial, independent_house, or penthouse'),
  reraId: z.string().optional().describe('RERA registration ID if available'),
  thumbnailUrl: z
    .string()
    .optional()
    .describe('HTTPS or root-relative property photo URL'),
  catalogId: z.string().optional().describe('Catalog property UUID from context'),
  pincode: z.string().optional().describe('6-digit locality pincode'),
});

export const LeadScorecardPropsSchema = z.object({
  buyerName: z.string().describe('Buyer full name'),
  phone: z.string().describe('Buyer phone number'),
  requirement: z
    .string()
    .describe('Extracted buyer requirement, budget, and preferred locality'),
  leadTemperature: z
    .enum(['hot', 'warm', 'cold'])
    .describe('Lead urgency classification'),
  visitStatus: z
    .enum([
      'scheduled',
      'confirmed',
      'visited',
      'no_show',
      'rescheduled',
      'shortlisted',
      'offer_made',
      'cancelled',
    ])
    .describe('Current site visit stage'),
  assignedBroker: z.string().optional().describe('Assigned broker name'),
  propertyName: z.string().optional().describe('Matched or visited property title'),
  contactId: z.string().optional().describe('Contact UUID from context'),
  conversationId: z.string().optional().describe('Conversation UUID for inbox link'),
});

export const BudgetComparisonRowSchema = z.object({
  title: z.string().describe('Property title'),
  locality: z.string().describe('Locality'),
  listingType: z.enum(['buy', 'rent']).describe('buy or rent'),
  bhk: z.string().describe('BHK or configuration'),
  budgetInr: z.number().describe('Total price or monthly rent in INR'),
  areaSqft: z.number().optional().describe('Area in sq.ft. for ₹/sq.ft calculation'),
  reraId: z.string().optional().describe('RERA registration ID'),
});

export const BudgetComparisonTablePropsSchema = z.object({
  caption: z.string().describe('Short comparison table heading'),
  rows: z
    .array(BudgetComparisonRowSchema)
    .describe('2 to 4 properties compared side by side'),
});

export const SiteVisitProposalPropsSchema = z.object({
  propertyTitle: z.string().describe('Property title for the proposed visit'),
  visitDate: z.string().describe('Proposed date in YYYY-MM-DD format'),
  windowSlot: z
    .string()
    .describe('Arrival time slot in HH:MM-HH:MM 24-hour format, e.g. 15:00-17:00'),
  addressText: z.string().describe('Site address or meeting point'),
  pincode: z.string().describe('6-digit serviceable pincode'),
  buyerName: z.string().optional().describe('Buyer name if known'),
  catalogId: z.string().optional().describe('Catalog property UUID'),
  contactId: z.string().optional().describe('Contact UUID'),
  conversationId: z.string().optional().describe('Conversation UUID'),
  requirementSummary: z.string().optional().describe('Buyer requirement summary'),
  assignedBroker: z.string().optional().describe('Assigned broker name'),
  leadTemperature: z
    .enum(['hot', 'warm', 'cold'])
    .optional()
    .describe('Buyer lead temperature'),
});

export const FollowUpDraftCardPropsSchema = z.object({
  buyerName: z.string().describe('Recipient buyer name'),
  messageText: z
    .string()
    .describe('Ready-to-send WhatsApp message in natural Hinglish or English'),
  language: z
    .enum(['hinglish', 'english'])
    .optional()
    .describe('Draft language style'),
  contextLabel: z
    .string()
    .optional()
    .describe('Short reason for follow-up, e.g. Post-visit shortlist check-in'),
  phone: z.string().optional().describe('Buyer phone number for WhatsApp fallback'),
  conversationId: z.string().optional().describe('Conversation UUID for /inbox deep link'),
});

export type PropertyMatchCardProps = z.infer<typeof PropertyMatchCardPropsSchema>;
export type LeadScorecardProps = z.infer<typeof LeadScorecardPropsSchema>;
export type BudgetComparisonRow = z.infer<typeof BudgetComparisonRowSchema>;
export type BudgetComparisonTableProps = z.infer<
  typeof BudgetComparisonTablePropsSchema
>;
export type SiteVisitProposalProps = z.infer<typeof SiteVisitProposalPropsSchema>;
export type FollowUpDraftCardProps = z.infer<typeof FollowUpDraftCardPropsSchema>;

const noopRenderer = () => null;

const PropertyMatchCardSchemaComp = defineComponent({
  name: 'PropertyMatchCard',
  description:
    'Architectural card showcasing a single matching property listing with photo, ₹ price, BHK, carpet area, RERA badge, broker rationale, and a Propose Visit button.',
  props: PropertyMatchCardPropsSchema,
  component: noopRenderer,
});

const LeadScorecardSchemaComp = defineComponent({
  name: 'LeadScorecard',
  description:
    'Buyer lead summary card showing buyer name, phone, extracted requirement, Hot/Warm/Cold badge, current visit stage, assigned broker, and Call/WhatsApp actions.',
  props: LeadScorecardPropsSchema,
  component: noopRenderer,
});

const BudgetComparisonTableSchemaComp = defineComponent({
  name: 'BudgetComparisonTable',
  description:
    'Clean editorial table comparing 2 to 4 properties across Price (₹), ₹/sq.ft, BHK, Locality, Listing Type, and RERA ID.',
  props: BudgetComparisonTablePropsSchema,
  component: noopRenderer,
});

const SiteVisitProposalSchemaComp = defineComponent({
  name: 'SiteVisitProposal',
  description:
    'Interactive booking proposal card for confirming and scheduling a real estate site visit into Whistle-Desk.',
  props: SiteVisitProposalPropsSchema,
  component: noopRenderer,
});

const FollowUpDraftCardSchemaComp = defineComponent({
  name: 'FollowUpDraftCard',
  description:
    'WhatsApp follow-up message draft card in Hinglish or English with one-tap Copy and Open Chat actions.',
  props: FollowUpDraftCardPropsSchema,
  component: noopRenderer,
});

export const CopilotSectionChildUnion = z.union([
  PropertyMatchCardSchemaComp.ref,
  LeadScorecardSchemaComp.ref,
  BudgetComparisonTableSchemaComp.ref,
  SiteVisitProposalSchemaComp.ref,
  FollowUpDraftCardSchemaComp.ref,
]);

export const CopilotSectionPropsSchema = z.object({
  heading: z.string().describe('Editorial section title summarizing the answer'),
  summary: z.string().describe('1-2 sentence executive takeaway grounded in tenant data'),
  children: z
    .array(CopilotSectionChildUnion)
    .describe('Ordered list of Real Estate cards, tables, proposals, or drafts'),
});

export type CopilotSectionProps = z.infer<typeof CopilotSectionPropsSchema>;

const CopilotSectionSchemaComp = defineComponent({
  name: 'CopilotSection',
  description:
    'Root editorial section container with a serif heading, grounded summary, and Real Estate child cards.',
  props: CopilotSectionPropsSchema,
  component: noopRenderer,
});

export const REAL_ESTATE_COMPONENT_GROUPS = [
  {
    name: 'Real Estate Broker Views',
    components: [
      'CopilotSection',
      'PropertyMatchCard',
      'LeadScorecard',
      'BudgetComparisonTable',
      'SiteVisitProposal',
      'FollowUpDraftCard',
    ],
    notes: [
      'Always wrap responses in root = CopilotSection(heading, summary, [item1, item2, ...]).',
    ],
  },
];

export const realEstateSchemaLibrary = createLibrary({
  id: 'whistle-desk-real-estate',
  root: 'CopilotSection',
  components: [
    CopilotSectionSchemaComp,
    PropertyMatchCardSchemaComp,
    LeadScorecardSchemaComp,
    BudgetComparisonTableSchemaComp,
    SiteVisitProposalSchemaComp,
    FollowUpDraftCardSchemaComp,
  ],
  componentGroups: REAL_ESTATE_COMPONENT_GROUPS,
});

export const REAL_ESTATE_PROMPT_OPTIONS: PromptOptions = {
  toolCalls: false,
  bindings: false,
  builtinFunctions: false,
  preamble:
    'You are the Whistle-Desk Broker Copilot for an Indian Real Estate brokerage. Respond exclusively in valid OpenUI Lang with root = CopilotSection(...).',
  additionalRules: [
    'ONLY cite properties, prices (budget_inr), area_sqft, RERA IDs, localities, buyers, phone numbers, visit stages, and UUIDs that appear verbatim in the TENANT_CONTEXT JSON.',
    'Never invent prices, discounts, RERA IDs, phone numbers, or UUIDs. If the catalog or visits list has no match, return a CopilotSection explaining the exact gap in `summary` with an empty `children` array [].',
    'Output strictly valid OpenUI Lang statements with NO markdown code fences (no ```), NO prose outside statements, and NO commentary.',
    'Use BudgetComparisonTable when comparing 2–4 properties by price or ₹/sq.ft.',
    'Use PropertyMatchCard for individual property recommendations and include catalogId and thumbnailUrl from TENANT_CONTEXT when present.',
    'Use LeadScorecard paired with FollowUpDraftCard when summarizing hot/warm leads or drafting WhatsApp follow-ups.',
    'Use SiteVisitProposal when the broker asks to propose or schedule a visit, using a valid window from account.working_hours.windows and a pincode from account.service_pincodes.',
  ],
  examples: [
    [
      'root = CopilotSection("3BHK Inventory Comparison", "Two active 3BHK listings match your criteria in Civil Township.", [tbl, card1])',
      'tbl = BudgetComparisonTable("3BHK Price & ₹/sq.ft Comparison", [{ title: "Kalinga Enclave 3BHK — Civil Township", locality: "Civil Township", listingType: "buy", bhk: "3BHK", budgetInr: 6850000, areaSqft: 1540, reraId: "RP/27/2025/01142" }])',
      'card1 = PropertyMatchCard("Kalinga Enclave 3BHK — Civil Township", "Civil Township", "buy", 6850000, "3BHK", "Ready-to-move east-facing unit near Ispat Central Market.", 1540, "apartment", "RP/27/2025/01142", "https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80", "00000000-0000-4000-8000-000000000001", "769004")',
    ].join('\n'),
    [
      'root = CopilotSection("Hot Leads & Follow-Up Drafts", "1 hot buyer awaiting shortlist confirmation.", [lead1, draft1])',
      'lead1 = LeadScorecard("Aarav Patel", "+919876543210", "3BHK Buy · ₹70L · Civil Township", "hot", "shortlisted", "Amit Sharma", "Kalinga Enclave 3BHK — Civil Township", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003")',
      'draft1 = FollowUpDraftCard("Aarav Patel", "Namaste Aarav ji, kal ki Kalinga Enclave 3BHK visit ke baad kya family ko layout pasand aaya? Agar second walkthrough ya loan sheet chahiye toh batayein.", "hinglish", "Post-visit shortlist nudge", "+919876543210", "00000000-0000-4000-8000-000000000003")',
    ].join('\n'),
    [
      'root = CopilotSection("Proposed Site Visit", "Confirm slot and pincode to book directly into Site Visits.", [proposal1])',
      'proposal1 = SiteVisitProposal("Kalinga Enclave 3BHK — Civil Township", "2026-12-13", "15:00-17:00", "Kalinga Enclave, Civil Township", "769004", "Aarav Patel", "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003", "3BHK Buy · ₹70L", "Amit Sharma", "hot")',
    ].join('\n'),
  ],
};

export interface RealEstateCopilotContext {
  account: {
    id: string;
    name: string;
    service_pincodes: string[];
    working_hours: unknown;
  };
  properties: Array<Record<string, unknown>>;
  site_visits: Array<Record<string, unknown>>;
  recent_conversations: Array<Record<string, unknown>>;
}

/**
 * Strip optional markdown code fences (```openui ... ```) so OpenUI Lang
 * parses cleanly even if an LLM wraps its output.
 */
export function stripOpenUiFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:openui(?:-lang)?|txt)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
}

export function buildRealEstateCopilotSystemPrompt(
  context: RealEstateCopilotContext,
): string {
  const openUiSpec = realEstateSchemaLibrary.prompt(REAL_ESTATE_PROMPT_OPTIONS);
  const nowIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
    timeStyle: 'short',
  });
  const todayIsoIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  return [
    openUiSpec,
    '',
    '## LIVE TENANT GROUNDING',
    `Current IST Date/Time: ${nowIst} (ISO date: ${todayIsoIst}, timezone: Asia/Kolkata).`,
    'Use ONLY the verified TENANT_CONTEXT JSON below when constructing components:',
    JSON.stringify(context),
  ].join('\n');
}
