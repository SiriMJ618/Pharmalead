export interface CatalogProductForMatch {
  id: number;
  sku: string;
  name: string;
  formulation: string;
  category: string;
  therapeuticArea: string;
  unitOfMeasure: string;
  regulatoryClass: string;
  availableStockQuantity: number | null;
  verifiedSellingPrice: number | null;
  pricingSource: string;
  erpStatus: string;
  isDemoData: boolean;
  updatedAt: string | Date;
}

export interface InquiryForMatch {
  productId: number | null;
  requestedSku?: string | null;
  productInterest: string;
  productCategory: string;
  therapeuticArea: string;
  businessRequirements: string;
  quantity: number;
}

export type CatalogMatchStatus = 'sku_matched' | 'suggested_match' | 'unmatched';

export interface CatalogMatchResult {
  status: CatalogMatchStatus;
  requiresConfirmation: boolean;
  matchReason: string;
  product: CatalogProductForMatch | null;
  requestedQuantity: number;
  stockStatus: 'demo_available' | 'pending_verification';
  pricingStatus: 'demo_available' | 'pending_verification';
  estimatedOrderValue: number | null;
}

function normalizeTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function matchCatalogProduct(
  inquiry: InquiryForMatch,
  catalog: CatalogProductForMatch[]
): CatalogMatchResult {
  const qty = Number.isFinite(inquiry.quantity) && inquiry.quantity > 0 ? Math.round(inquiry.quantity) : 0;

  const buildResult = (
    status: CatalogMatchStatus,
    requiresConfirmation: boolean,
    matchReason: string,
    product: CatalogProductForMatch | null
  ): CatalogMatchResult => {
    if (!product) {
      return {
        status,
        requiresConfirmation,
        matchReason,
        product: null,
        requestedQuantity: qty,
        stockStatus: 'pending_verification',
        pricingStatus: 'pending_verification',
        estimatedOrderValue: null,
      };
    }

    const hasStock =
      typeof product.availableStockQuantity === 'number' &&
      Number.isFinite(product.availableStockQuantity) &&
      product.availableStockQuantity >= 0;
    const hasPrice =
      typeof product.verifiedSellingPrice === 'number' &&
      Number.isFinite(product.verifiedSellingPrice) &&
      product.verifiedSellingPrice > 0;

    return {
      status,
      requiresConfirmation,
      matchReason,
      product,
      requestedQuantity: qty,
      stockStatus: hasStock ? 'demo_available' : 'pending_verification',
      pricingStatus: hasPrice ? 'demo_available' : 'pending_verification',
      estimatedOrderValue: hasPrice && qty > 0 ? round2(product.verifiedSellingPrice! * qty) : null,
    };
  };

  // 1. Exact SKU match against manager catalog (no confirmation required)
  const reqSkuNorm = (inquiry.requestedSku || '').trim().toLowerCase();
  if (reqSkuNorm) {
    const bySku = catalog.find((p) => p.sku.trim().toLowerCase() === reqSkuNorm);
    if (bySku) {
      return buildResult(
        'sku_matched',
        false,
        `Matched automatically by exact SKU ${bySku.sku}.`,
        bySku
      );
    }
  }

  // Fallback: linked catalog productId (e.g. previously confirmed catalog match)
  if (inquiry.productId !== null) {
    const byId = catalog.find((p) => p.id === inquiry.productId);
    if (byId) {
      return buildResult(
        'sku_matched',
        false,
        `Matched automatically by catalog SKU ${byId.sku}.`,
        byId
      );
    }
  }

  // Also check if an exact SKU code appears inside productInterest
  const interestUpper = inquiry.productInterest.trim().toUpperCase();
  if (interestUpper) {
    const skuInText = catalog.find(
      (p) => p.sku.trim().length >= 3 && interestUpper.includes(p.sku.trim().toUpperCase())
    );
    if (skuInText) {
      return buildResult(
        'sku_matched',
        false,
        `Matched automatically by SKU ${skuInText.sku} referenced in inquiry.`,
        skuInText
      );
    }
  }

  // 2. Suggest match by product name and formulation (requires salesperson confirmation)
  const inquiryNameNorm = inquiry.productInterest.trim().toLowerCase();
  const inquiryTokens = new Set([
    ...normalizeTokens(inquiry.productInterest),
    ...normalizeTokens(inquiry.businessRequirements),
  ]);

  let bestCandidate: CatalogProductForMatch | null = null;
  let bestScore = 0;

  for (const prod of catalog) {
    const prodNameNorm = prod.name.trim().toLowerCase();
    const prodFormNorm = prod.formulation.trim().toLowerCase();

    let score = 0;
    if (
      inquiryNameNorm &&
      (prodNameNorm === inquiryNameNorm ||
        prodNameNorm.includes(inquiryNameNorm) ||
        inquiryNameNorm.includes(prodNameNorm))
    ) {
      score += 65;
    }

    const nameTokens = normalizeTokens(prod.name);
    const formTokens = normalizeTokens(prod.formulation);

    const nameHits = nameTokens.filter((t) => inquiryTokens.has(t)).length;
    const formHits = formTokens.filter((t) => inquiryTokens.has(t)).length;

    if (nameTokens.length > 0 && nameHits > 0) {
      score += Math.round((nameHits / nameTokens.length) * 50);
    }
    if (formTokens.length > 0 && formHits > 0) {
      score += Math.round((formHits / formTokens.length) * 35);
    }

    // Small bonus if therapeuticArea aligns, only when name/formulation already overlapped
    if (
      score > 0 &&
      prod.therapeuticArea.trim().toLowerCase() === inquiry.therapeuticArea.trim().toLowerCase()
    ) {
      score += 10;
    }

    if (score >= 25 && score > bestScore) {
      bestScore = score;
      bestCandidate = prod;
    }

    // Exact formulation phrase mention without full name
    if (!bestCandidate && prodFormNorm && inquiryNameNorm.includes(prodFormNorm)) {
      bestScore = 40;
      bestCandidate = prod;
    }
  }

  if (bestCandidate) {
    return buildResult(
      'suggested_match',
      true,
      `Suggested match by product name and formulation (${bestCandidate.name} — ${bestCandidate.formulation}). Confirm match before quoting.`,
      bestCandidate
    );
  }

  // 3. No catalog match found
  return buildResult('unmatched', false, 'Catalog match required.', null);
}
