export type ScoreCategory = 'Hot' | 'Warm' | 'Cold';

export type BusinessPotentialStatus =
  | 'gross_profit_verified'
  | 'order_value_proxy'
  | 'pending_pricing';

export interface ScoreBreakdown {
  total: number;
  category: ScoreCategory;
  isProvisional: boolean;
  explanation: string;
  businessPotential: {
    score: number;
    max: 40;
    status: BusinessPotentialStatus;
    basisLabel: string;
    estimatedOrderValue: number | null;
    estimatedGrossProfit: number | null;
    verifiedSellingPrice: number | null;
    verifiedUnitCost: number | null;
    pricingSource: string;
  };
  purchaseIntent: {
    score: number;
    max: 20;
    value: string;
    label: string;
  };
  purchaseTimeline: {
    score: number;
    max: 15;
    value: string;
    label: string;
  };
  quantity: {
    score: number;
    max: 10;
    value: number;
    label: string;
  };
  engagement: {
    score: number;
    max: 15;
    label: string;
  };
}

// Configurable rule-based scoring thresholds (transparent, deterministic — no fabricated ML model)
export const SCORING_CONFIG = {
  weights: {
    businessPotential: 40,
    purchaseIntent: 20,
    purchaseTimeline: 15,
    quantity: 10,
    engagement: 15,
  },
  thresholds: {
    hotMin: 75,
    warmMin: 50,
  },
  grossProfitBands: [
    { min: 100000, points: 40, label: 'Tier 1 (>= ₹1,00,000 est. gross profit)' },
    { min: 50000, points: 34, label: 'Tier 2 (₹50,000–₹99,999 est. gross profit)' },
    { min: 20000, points: 26, label: 'Tier 3 (₹20,000–₹49,999 est. gross profit)' },
    { min: 5000, points: 18, label: 'Tier 4 (₹5,000–₹19,999 est. gross profit)' },
    { min: 1, points: 10, label: 'Tier 5 (< ₹5,000 est. gross profit)' },
  ],
  orderValueProxyBands: [
    { min: 250000, points: 40, label: 'Proxy Tier 1 (>= ₹2,50,000 est. order value)' },
    { min: 100000, points: 33, label: 'Proxy Tier 2 (₹1,00,000–₹2,49,999 est. order value)' },
    { min: 40000, points: 25, label: 'Proxy Tier 3 (₹40,000–₹99,999 est. order value)' },
    { min: 10000, points: 17, label: 'Proxy Tier 4 (₹10,000–₹39,999 est. order value)' },
    { min: 1, points: 9, label: 'Proxy Tier 5 (< ₹10,000 est. order value)' },
  ],
  quantityBands: [
    { min: 500, points: 10, label: 'Bulk institutional volume (>= 500 units)' },
    { min: 200, points: 8, label: 'High hospital volume (200–499 units)' },
    { min: 50, points: 6, label: 'Standard batch volume (50–199 units)' },
    { min: 10, points: 4, label: 'Initial pilot volume (10–49 units)' },
    { min: 1, points: 2, label: 'Low unit / equipment count (1–9 units)' },
  ],
} as const;

export interface LeadScoringInput {
  productId: number | null;
  verifiedSellingPrice: number | null;
  verifiedUnitCost: number | null;
  pricingSource: string;
  quantity: number;
  purchaseIntent: string;
  expectedTimeline: string;
  productCategory: string;
  productInterest: string;
  therapeuticArea: string;
  territory: string;
  businessRequirements: string;
  captureChannel?: string;
  hasOrgPhone?: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function scoreIntent(raw: string): { score: number; label: string } {
  const norm = raw.trim().toLowerCase();
  if (norm === 'urgent_procurement' || norm.includes('urgent')) {
    return { score: 20, label: 'Urgent procurement (20/20)' };
  }
  if (norm === 'annual_contract' || norm.includes('contract')) {
    return { score: 18, label: 'Annual formulary contract (18/20)' };
  }
  if (norm === 'budget_approved' || norm.includes('budget') || norm.includes('approved')) {
    return { score: 16, label: 'Budget approved (16/20)' };
  }
  if (norm === 'exploratory' || norm.includes('explor')) {
    return { score: 8, label: 'Exploratory evaluation (8/20)' };
  }
  return { score: 10, label: 'Standard commercial intent (10/20)' };
}

function scoreTimeline(raw: string): { score: number; label: string } {
  const norm = raw.trim().toLowerCase();
  if (
    norm.includes('14') ||
    norm.includes('7 ') ||
    norm.includes('immediate') ||
    norm.includes('asap') ||
    norm.includes('week')
  ) {
    return { score: 15, label: 'Immediate / <= 14 days (15/15)' };
  }
  if (norm.includes('30') || norm.includes('1 month') || norm.includes('one month')) {
    return { score: 12, label: 'Near-term / <= 30 days (12/15)' };
  }
  if (norm.includes('45') || norm.includes('60') || norm.includes('2 month')) {
    return { score: 9, label: 'Mid-term / 30–60 days (9/15)' };
  }
  if (norm.includes('90') || norm.includes('quarter') || norm.includes('3 month')) {
    return { score: 6, label: 'Quarterly horizon / 60–90 days (6/15)' };
  }
  return { score: 4, label: 'Longer / flexible horizon (4/15)' };
}

function scoreQuantity(qty: number): { score: number; label: string } {
  const cleanQty = Number.isFinite(qty) && qty > 0 ? Math.round(qty) : 0;
  for (const band of SCORING_CONFIG.quantityBands) {
    if (cleanQty >= band.min) {
      return { score: band.points, label: `${band.label} (${band.points}/10)` };
    }
  }
  return { score: 0, label: 'Unspecified quantity (0/10)' };
}

function scoreEngagement(input: LeadScoringInput): { score: number; label: string } {
  const coreFields = [
    input.productCategory,
    input.productInterest,
    input.therapeuticArea,
    input.territory,
    input.purchaseIntent,
    input.expectedTimeline,
    input.businessRequirements,
  ];
  const filledCount = coreFields.filter((v) => v && v.trim().length > 0).length;
  let pts = filledCount === 7 && input.quantity > 0 ? 6 : Math.min(5, filledCount);

  if (input.productId !== null) {
    pts += 3;
  }

  const reqLen = input.businessRequirements.trim().length;
  if (reqLen >= 60) {
    pts += 4;
  } else if (reqLen >= 25) {
    pts += 2;
  } else if (reqLen > 0) {
    pts += 1;
  }

  if (input.hasOrgPhone || input.captureChannel === 'chatbot_form') {
    pts += 2;
  }

  const clamped = Math.min(15, pts);
  const parts: string[] = [];
  parts.push(`${filledCount}/7 fields`);
  parts.push(input.productId !== null ? 'catalog SKU linked' : 'custom product');
  parts.push(reqLen >= 60 ? 'detailed specs' : 'basic specs');
  return { score: clamped, label: `${parts.join(', ')} (${clamped}/15)` };
}

export function classifyLeadScore(total: number): ScoreCategory {
  if (total >= SCORING_CONFIG.thresholds.hotMin) return 'Hot';
  if (total >= SCORING_CONFIG.thresholds.warmMin) return 'Warm';
  return 'Cold';
}

export function calculateLeadScore(input: LeadScoringInput): ScoreBreakdown {
  const cleanQty = Number.isFinite(input.quantity) && input.quantity > 0 ? Math.round(input.quantity) : 0;
  const hasSellingPrice =
    input.productId !== null &&
    typeof input.verifiedSellingPrice === 'number' &&
    Number.isFinite(input.verifiedSellingPrice) &&
    input.verifiedSellingPrice > 0;
  const hasUnitCost =
    hasSellingPrice &&
    typeof input.verifiedUnitCost === 'number' &&
    Number.isFinite(input.verifiedUnitCost) &&
    input.verifiedUnitCost >= 0;

  let bpScore = 0;
  let bpStatus: BusinessPotentialStatus = 'pending_pricing';
  let bpBasisLabel = 'Pending pricing — score is provisional until verified product pricing is available';
  let estimatedOrderValue: number | null = null;
  let estimatedGrossProfit: number | null = null;
  let isProvisional = true;

  if (hasSellingPrice && cleanQty > 0) {
    const unitPrice = input.verifiedSellingPrice!;
    estimatedOrderValue = round2(unitPrice * cleanQty);
    isProvisional = false;

    if (hasUnitCost) {
      const unitCost = input.verifiedUnitCost!;
      estimatedGrossProfit = round2((unitPrice - unitCost) * cleanQty);
      bpStatus = 'gross_profit_verified';

      let matched = SCORING_CONFIG.grossProfitBands[SCORING_CONFIG.grossProfitBands.length - 1];
      if (estimatedGrossProfit <= 0) {
        bpScore = 4;
        bpBasisLabel = `Verified gross profit (₹${estimatedGrossProfit.toLocaleString('en-IN')}) — margin <= ₹0 (4/40)`;
      } else {
        for (const band of SCORING_CONFIG.grossProfitBands) {
          if (estimatedGrossProfit >= band.min) {
            matched = band;
            break;
          }
        }
        bpScore = matched.points;
        bpBasisLabel = `${matched.label} — ₹${estimatedGrossProfit.toLocaleString('en-IN')} est. profit (${bpScore}/40)`;
      }
    } else {
      bpStatus = 'order_value_proxy';
      let matched =
        SCORING_CONFIG.orderValueProxyBands[SCORING_CONFIG.orderValueProxyBands.length - 1];
      for (const band of SCORING_CONFIG.orderValueProxyBands) {
        if (estimatedOrderValue >= band.min) {
          matched = band;
          break;
        }
      }
      bpScore = matched.points;
      bpBasisLabel = `Order value proxy (unit cost unavailable): ${matched.label} (${bpScore}/40)`;
    }
  }

  const intentResult = scoreIntent(input.purchaseIntent);
  const timelineResult = scoreTimeline(input.expectedTimeline);
  const qtyResult = scoreQuantity(cleanQty);
  const engagementResult = scoreEngagement(input);

  const total = Math.max(
    0,
    Math.min(
      100,
      bpScore +
        intentResult.score +
        timelineResult.score +
        qtyResult.score +
        engagementResult.score
    )
  );
  const category = classifyLeadScore(total);

  const explanationParts: string[] = [];
  if (isProvisional) {
    explanationParts.push(
      `Provisional ${category} score (${total}/100): Pending pricing (0/40 business potential).`
    );
  } else if (bpStatus === 'gross_profit_verified') {
    explanationParts.push(
      `${category} (${total}/100) driven by ₹${estimatedGrossProfit!.toLocaleString('en-IN')} est. gross profit (${bpScore}/40)`
    );
  } else {
    explanationParts.push(
      `${category} (${total}/100) using ₹${estimatedOrderValue!.toLocaleString('en-IN')} order-value proxy (${bpScore}/40)`
    );
  }
  explanationParts.push(
    `Intent ${intentResult.score}/20, Timeline ${timelineResult.score}/15, Qty ${qtyResult.score}/10, Completeness ${engagementResult.score}/15.`
  );

  return {
    total,
    category,
    isProvisional,
    explanation: explanationParts.join(' '),
    businessPotential: {
      score: bpScore,
      max: 40,
      status: bpStatus,
      basisLabel: bpBasisLabel,
      estimatedOrderValue,
      estimatedGrossProfit,
      verifiedSellingPrice: hasSellingPrice ? input.verifiedSellingPrice : null,
      verifiedUnitCost: hasUnitCost ? input.verifiedUnitCost : null,
      pricingSource: input.pricingSource || 'pending_pricing',
    },
    purchaseIntent: {
      score: intentResult.score,
      max: 20,
      value: input.purchaseIntent,
      label: intentResult.label,
    },
    purchaseTimeline: {
      score: timelineResult.score,
      max: 15,
      value: input.expectedTimeline,
      label: timelineResult.label,
    },
    quantity: {
      score: qtyResult.score,
      max: 10,
      value: cleanQty,
      label: qtyResult.label,
    },
    engagement: {
      score: engagementResult.score,
      max: 15,
      label: engagementResult.label,
    },
  };
}

export function computeRecommendedNextAction(params: {
  scoreCategory: string | null;
  isScoreProvisional: boolean;
  opportunityStage: string;
  duplicateFlag: boolean;
  expectedTimeline?: string | null;
}): string {
  if (params.opportunityStage === 'closed_won') {
    return 'Account won — coordinate post-award onboarding and delivery schedule.';
  }
  if (params.opportunityStage === 'closed_lost') {
    return 'Closed lost — document buyer feedback and set quarterly re-engagement reminder.';
  }
  if (params.duplicateFlag) {
    return 'Coordinate with manager on duplicate account alert before sending separate commercial terms.';
  }
  if (params.isScoreProvisional) {
    return 'Request verified unit pricing from commercial team to finalize score, then qualify buyer.';
  }
  if (params.opportunityStage === 'negotiation') {
    return 'Finalize institutional contract terms and confirm cold-chain / compliance requirements.';
  }
  if (params.opportunityStage === 'proposal_review') {
    return 'Follow up with buyer procurement committee on submitted commercial proposal.';
  }
  if (params.scoreCategory === 'Hot') {
    return `Priority outreach within 24 hours (${params.expectedTimeline || 'urgent timeline'}) — schedule clinical & procurement call.`;
  }
  if (params.scoreCategory === 'Warm') {
    return 'Send product regulatory dossier and confirm budget & delivery window within 48 hours.';
  }
  return 'Send introductory product summary and schedule exploratory qualification follow-up.';
}
