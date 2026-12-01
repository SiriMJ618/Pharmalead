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
