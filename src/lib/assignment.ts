export interface RepCandidate {
  id: number;
  userId: number;
  fullName: string;
  isActive: boolean;
  territory: string;
  therapeuticExpertise: string;
  maxCapacity: number;
  availabilityStatus: string;
  activeLeadCount: number;
}

export interface AssignmentMatchResult {
  assignedRep: RepCandidate | null;
  matchScore: number | null;
  reason: string;
}

function tokenize(raw: string): string[] {
  return raw
    .split(/[,;/|]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeLocality(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\bshivamogga\b/g, 'shimoga')
    .replace(/\bbengaluru\b/g, 'bangalore')
    .replace(/\bbanagalore\b/g, 'bangalore')
    .replace(/\bbombay\b/g, 'mumbai');
}

function territoryMatches(repTerritoryRaw: string, inquiryTerritoryRaw: string): boolean {
  const repNorm = normalizeLocality(repTerritoryRaw);
  const inqNorm = normalizeLocality(inquiryTerritoryRaw);
  if (!inqNorm || !repNorm) return false;

  if (repNorm === inqNorm) return true;

  // Handle "City, Country" format without letting two different cities in the same country collide
  const repParts = repNorm.split(',').map((p) => p.trim()).filter(Boolean);
  const inqParts = inqNorm.split(',').map((p) => p.trim()).filter(Boolean);

  if (repParts.length >= 2) {
    const repCity = repParts[0];
    const repCountry = repParts[repParts.length - 1];
    const inqCity = inqParts[0];

    if (inqNorm.includes(repCity) || repCity.includes(inqCity)) {
      return true;
    }
    // Only match on country alone when the inquiry itself specifies only the country (no conflicting city)
    if (inqParts.length === 1 && inqNorm === repCountry) {
      return true;
    }
    return false;
  }

  const repTokens = tokenize(repNorm);
  if (repTokens.some((tok) => tok === inqNorm || tok.includes(inqNorm) || inqNorm.includes(tok))) {
    return true;
  }

  const naMatch =
    repTokens.some((t) => t.includes('north america')) &&
    (inqNorm.includes('north america') ||
      inqNorm === 'us' ||
      inqNorm === 'usa' ||
      inqNorm.includes('united states') ||
      inqNorm.includes('canada'));
  if (naMatch) return true;

  const apacMatch =
    repTokens.some((t) => t.includes('asia-pacific') || t.includes('singapore')) &&
    (inqNorm.includes('apac') ||
      inqNorm.includes('asia') ||
      inqNorm.includes('singapore') ||
      inqNorm.includes('india'));
  return apacMatch;
}

function expertiseMatches(
  repExpertiseRaw: string,
  therapeuticAreaRaw: string,
  productCategoryRaw: string
): boolean {
  const expTokens = tokenize(repExpertiseRaw);
  const areaNorm = therapeuticAreaRaw.trim().toLowerCase();
  const catNorm = productCategoryRaw.trim().toLowerCase();
  if (expTokens.length === 0) return false;
  return expTokens.some(
    (tok) =>
      (areaNorm && (tok === areaNorm || tok.includes(areaNorm) || areaNorm.includes(tok))) ||
      (catNorm && (tok === catNorm || tok.includes(catNorm) || catNorm.includes(tok)))
  );
}

export function selectEligibleRepresentative(params: {
  territory: string;
  therapeuticArea: string;
  productCategory: string;
  candidates: RepCandidate[];
  existingOrgRepIds: Set<number>;
}): AssignmentMatchResult {
  const eligible: { rep: RepCandidate; score: number; summary: string }[] = [];

  for (const rep of params.candidates) {
    if (!rep.isActive) continue;
    if (rep.availabilityStatus !== 'available') continue;
    if (rep.activeLeadCount >= rep.maxCapacity) continue;

    const hasTerritory = territoryMatches(rep.territory, params.territory);
    if (!hasTerritory) continue;

    const hasExpertise = expertiseMatches(
      rep.therapeuticExpertise,
      params.therapeuticArea,
      params.productCategory
    );
    const hasRelationship = params.existingOrgRepIds.has(rep.id);

    const territoryPts = 40;
    const expertisePts = hasExpertise ? 30 : 0;
    const relationshipPts = hasRelationship ? 20 : 0;
    const headroomRatio = Math.max(0, (rep.maxCapacity - rep.activeLeadCount) / Math.max(1, rep.maxCapacity));
    const capacityPts = Math.round(headroomRatio * 10);
    const totalScore = territoryPts + expertisePts + relationshipPts + capacityPts;

    const factors: string[] = [`territory (${rep.territory})`];
    if (hasExpertise) {
      factors.push(`expertise (${params.therapeuticArea})`);
    } else {
      factors.push(`regional coverage (${params.therapeuticArea})`);
    }
    if (hasRelationship) factors.push('existing organisation relationship');
    factors.push(`workload ${rep.activeLeadCount}/${rep.maxCapacity}`);

    eligible.push({
      rep,
      score: totalScore,
      summary: `Auto-assigned by chatbot routing to ${rep.fullName} (match ${totalScore}/100): ${factors.join(', ')}.`,
    });
  }

  if (eligible.length === 0) {
    return {
      assignedRep: null,
      matchScore: null,
      reason: `Unassigned queue: No available salesperson within capacity matches territory "${params.territory}" and therapeutic area "${params.therapeuticArea}".`,
    };
  }

  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.rep.activeLeadCount !== b.rep.activeLeadCount) {
      return a.rep.activeLeadCount - b.rep.activeLeadCount;
    }
    return a.rep.id - b.rep.id;
  });

  const best = eligible[0];
  return {
    assignedRep: best.rep,
    matchScore: best.score,
    reason: best.summary,
  };
}

export function getAssignmentEmailDeliveryStatus(): 'email_not_configured' | 'pending' {
  const configured = Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_FROM?.trim());
  return configured ? 'pending' : 'email_not_configured';
}

export interface EmergencyLeadInput {
  leadId: number;
  assignmentId: number;
  leadName: string;
  orgId: number;
  orgName: string;
  inquiryId: number | null;
  referenceCode: string | null;
  territory: string;
  therapeuticArea: string;
  productCategory: string;
  productInterest: string | null;
  qualificationScore: number | null;
  scoreCategory: string | null;
  opportunityStage: string;
  previousRepId: number;
  previousRepName: string;
  previousRepTerritory: string;
}

export interface EmergencyPlannedLead {
  leadId: number;
  assignmentId: number;
  leadName: string;
  orgId: number;
  orgName: string;
  inquiryId: number | null;
  referenceCode: string | null;
  territory: string;
  therapeuticArea: string;
  productCategory: string;
  productInterest: string | null;
  qualificationScore: number | null;
  priority: 'Hot' | 'Warm' | 'Cold' | 'Unscored';
  opportunityStage: string;
  previousRepId: number;
  previousRepName: string;
  previousRepTerritory: string;
  recommendedRepId: number | null;
  recommendedRepName: string | null;
  recommendedRepTerritory: string | null;
  recommendedMatchScore: number | null;
  recommendationReason: string;
  canAutoReassign: boolean;
}

export interface EmergencyProjectedWorkload {
  id: number;
  fullName: string;
  territory: string;
  therapeuticExpertise: string;
  availabilityStatus: string;
  maxCapacity: number;
  currentActiveLeads: number;
  recommendedIncomingLeads: number;
  projectedActiveLeads: number;
  remainingCapacityAfter: number;
}

function normalizePriorityCategory(
  scoreCategory: string | null | undefined,
  qualificationScore: number | null | undefined
): 'Hot' | 'Warm' | 'Cold' | 'Unscored' {
  if (scoreCategory === 'Hot' || scoreCategory === 'Warm' || scoreCategory === 'Cold') {
    return scoreCategory;
  }
  if (typeof qualificationScore === 'number' && Number.isFinite(qualificationScore)) {
    if (qualificationScore >= 75) return 'Hot';
    if (qualificationScore >= 45) return 'Warm';
    return 'Cold';
  }
  return 'Unscored';
}

function priorityRank(priority: 'Hot' | 'Warm' | 'Cold' | 'Unscored'): number {
  switch (priority) {
    case 'Hot':
      return 0;
    case 'Warm':
      return 1;
    case 'Cold':
      return 2;
    default:
      return 3;
  }
}

function explainNoMatch(params: {
  territory: string;
  therapeuticArea: string;
  previousRepId: number;
  candidates: RepCandidate[];
  projectedWorkload: Map<number, number>;
}): string {
  const territoryReps = params.candidates.filter(
    (c) => c.id !== params.previousRepId && territoryMatches(c.territory, params.territory)
  );
  if (territoryReps.length === 0) {
    return `No other representative covers territory "${params.territory}". Recommend placing in Unassigned Queue or selecting a manual backup representative.`;
  }
  const availableTerritoryReps = territoryReps.filter(
    (c) => c.isActive && c.availabilityStatus === 'available'
  );
  if (availableTerritoryReps.length === 0) {
    return `All other representatives covering "${params.territory}" are currently on leave or unavailable. Recommend placing in Unassigned Queue.`;
  }
  const underCapacity = availableTerritoryReps.filter(
    (c) => (params.projectedWorkload.get(c.id) ?? c.activeLeadCount) < c.maxCapacity
  );
  if (underCapacity.length === 0) {
    return `All available representatives in "${params.territory}" have reached maximum workload capacity. Recommend placing in Unassigned Queue.`;
  }
  return `No eligible available representative matched territory "${params.territory}" and therapeutic area "${params.therapeuticArea}" within capacity limits.`;
}

/**
 * Prioritizes affected leads (Hot -> Warm -> Cold, highest score first) and computes
 * capacity-aware intelligent reassignment recommendations using selectEligibleRepresentative.
 */
export function planEmergencyReassignments(params: {
  affectedLeads: EmergencyLeadInput[];
  candidates: RepCandidate[];
  orgHistoryRepIdsByOrg: Map<number, Set<number>>;
}): {
  plannedLeads: EmergencyPlannedLead[];
  priorityCounts: { Hot: number; Warm: number; Cold: number; Unscored: number };
  projectedWorkloads: EmergencyProjectedWorkload[];
} {
  const sortedInputs = [...params.affectedLeads].sort((a, b) => {
    const pA = priorityRank(normalizePriorityCategory(a.scoreCategory, a.qualificationScore));
    const pB = priorityRank(normalizePriorityCategory(b.scoreCategory, b.qualificationScore));
    if (pA !== pB) return pA - pB;
    const scoreA = a.qualificationScore ?? -1;
    const scoreB = b.qualificationScore ?? -1;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.leadId - b.leadId;
  });

  const projectedWorkload = new Map<number, number>();
  const incomingCount = new Map<number, number>();
  for (const rep of params.candidates) {
    projectedWorkload.set(rep.id, rep.activeLeadCount);
    incomingCount.set(rep.id, 0);
  }

  const priorityCounts = { Hot: 0, Warm: 0, Cold: 0, Unscored: 0 };
  const plannedLeads: EmergencyPlannedLead[] = [];

  for (const item of sortedInputs) {
    const priority = normalizePriorityCategory(item.scoreCategory, item.qualificationScore);
    priorityCounts[priority] += 1;

    const existingOrgRepIds = params.orgHistoryRepIdsByOrg.get(item.orgId) ?? new Set<number>();

    // Exclude the outgoing representative and pass live projected workloads to respect maxCapacity
    const eligibleCandidates: RepCandidate[] = params.candidates
      .filter((c) => c.id !== item.previousRepId)
      .map((c) => ({
        ...c,
        activeLeadCount: projectedWorkload.get(c.id) ?? c.activeLeadCount,
      }));

    const match = selectEligibleRepresentative({
      territory: item.territory,
      therapeuticArea: item.therapeuticArea,
      productCategory: item.productCategory,
      candidates: eligibleCandidates,
      existingOrgRepIds,
    });

    if (match.assignedRep) {
      const targetId = match.assignedRep.id;
      const beforeLoad = projectedWorkload.get(targetId) ?? match.assignedRep.activeLeadCount;
      projectedWorkload.set(targetId, beforeLoad + 1);
      incomingCount.set(targetId, (incomingCount.get(targetId) ?? 0) + 1);

      const cleanReason = match.reason.replace(
        /^Auto-assigned by chatbot routing to /,
        'Recommended for emergency handover to '
      );

      plannedLeads.push({
        ...item,
        priority,
        recommendedRepId: match.assignedRep.id,
        recommendedRepName: match.assignedRep.fullName,
        recommendedRepTerritory: match.assignedRep.territory,
        recommendedMatchScore: match.matchScore,
        recommendationReason: cleanReason,
        canAutoReassign: true,
      });
    } else {
      const reason = explainNoMatch({
        territory: item.territory,
        therapeuticArea: item.therapeuticArea,
        previousRepId: item.previousRepId,
        candidates: params.candidates,
        projectedWorkload,
      });

      plannedLeads.push({
        ...item,
        priority,
        recommendedRepId: null,
        recommendedRepName: null,
        recommendedRepTerritory: null,
        recommendedMatchScore: null,
        recommendationReason: reason,
        canAutoReassign: false,
      });
    }
  }

  const projectedWorkloads: EmergencyProjectedWorkload[] = params.candidates
    .filter((c) => c.isActive && c.availabilityStatus === 'available')
    .map((c) => {
      const incoming = incomingCount.get(c.id) ?? 0;
      const projected = c.activeLeadCount + incoming;
      return {
        id: c.id,
        fullName: c.fullName,
        territory: c.territory,
        therapeuticExpertise: c.therapeuticExpertise,
        availabilityStatus: c.availabilityStatus,
        maxCapacity: c.maxCapacity,
        currentActiveLeads: c.activeLeadCount,
        recommendedIncomingLeads: incoming,
        projectedActiveLeads: projected,
        remainingCapacityAfter: Math.max(0, c.maxCapacity - projected),
      };
    });

  return { plannedLeads, priorityCounts, projectedWorkloads };
}

