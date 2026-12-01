export type UserRoleCode = 'lead' | 'sales_rep' | 'manager';

export type OrganisationType =
  | 'hospital'
  | 'clinic'
  | 'diagnostic_laboratory'
  | 'pharmacy'
  | 'distributor'
  | 'healthcare_professional'
  | 'research_institution';

export const ORGANISATION_TYPE_OPTIONS: { value: OrganisationType; label: string }[] = [
  { value: 'hospital', label: 'Hospital' },
  { value: 'clinic', label: 'Clinic' },
  { value: 'diagnostic_laboratory', label: 'Diagnostic Laboratory' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'distributor', label: 'Distributor' },
  { value: 'healthcare_professional', label: 'Healthcare Professional' },
  { value: 'research_institution', label: 'Research Institution' },
];

export interface Organisation {
  id: number;
  name: string;
  orgType: OrganisationType | string;
  territory: string;
  contactEmail: string;
  phone: string | null;
}

export interface RepresentativeProfile {
  id: number;
  userId: number;
  territory: string;
  therapeuticExpertise: string;
  maxCapacity: number;
  availabilityStatus: string;
}

export interface SessionUser {
  id: number;
  email: string;
  fullName: string;
  role: UserRoleCode;
  roleName: string;
  isDemo: boolean;
  organisation: Organisation | null;
  representative: RepresentativeProfile | null;
}

export interface ProductItem {
  id: number;
  sku: string;
  name: string;
  formulation: string;
  category: string;
  therapeuticArea: string;
  unitOfMeasure: string;
  regulatoryClass: string;
  availableStockQuantity?: number | null;
  verifiedSellingPrice?: number | null;
  verifiedUnitCost?: number | null;
  pricingSource?: string;
  erpStatus: string;
  isDemoData?: boolean;
  updatedAt?: string;
}

export interface ScoreBreakdown {
  total: number;
  category: 'Hot' | 'Warm' | 'Cold';
  isProvisional: boolean;
  explanation: string;
  businessPotential: {
    score: number;
    max: 40;
    status: 'gross_profit_verified' | 'order_value_proxy' | 'pending_pricing';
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

export interface NotificationItem {
  id: number;
  userId: number;
  title: string;
  message: string;
  category: string;
  isRead: boolean;
  relatedEntityType: string | null;
  relatedEntityId: number | null;
  createdAt: string;
}

export interface LeadInquiryItem {
  id: number;
  referenceCode: string;
  requestedSku?: string | null;
  productCategory: string;
  productInterest: string;
  therapeuticArea: string;
  territory: string;
  quantity: number;
  unit: string;
  purchaseIntent: string;
  expectedTimeline: string;
  businessRequirements: string;
  captureChannel: string;
  status: string;
  nlpExtractionStatus: string;
  createdAt: string;
  leadStage: string;
  approvalStatus?: 'approved' | 'pending_approval' | 'rejected' | 'info_requested' | null;
  approvedQuotationNumber?: string | null;
  approvedAt?: string | null;
  proposedTerms?: string | null;
  approvedTotalAmount?: number | null;
}

export interface LeadApprovedRequestItem {
  quotationId: number;
  quotationNumber: string;
  inquiryId: number | null;
  inquiryReferenceCode: string | null;
  productSummary: string;
  requestedQuantity: number;
  unit: string | null;
  territory: string | null;
  proposedTerms: string;
  approvedTotalAmount: number | null;
  approvedAt: string;
}

export interface CatalogMatchResult {
  status: 'sku_matched' | 'suggested_match' | 'unmatched';
  requiresConfirmation: boolean;
  matchReason: string;
  product: ProductItem | null;
  requestedQuantity: number;
  stockStatus: 'demo_available' | 'pending_verification';
  pricingStatus: 'demo_available' | 'pending_verification';
  estimatedOrderValue: number | null;
}

export interface RepAssignedLead {
  assignmentId: number;
  assignedAt: string;
  assignmentMethod: string;
  assignmentNotes: string | null;
  emailDeliveryStatus: string;
  leadId: number;
  territory: string;
  therapeuticArea: string;
  qualificationScore: number | null;
  scoreCategory: string | null;
  scoreSource: string;
  isScoreProvisional: boolean;
  businessPotentialStatus: string;
  estimatedOrderValue: number | null;
  estimatedGrossProfit: number | null;
  scoreBreakdown: ScoreBreakdown | null;
  opportunityStage: string;
  duplicateFlag: boolean;
  summaryNote: string | null;
  orgId: number;
  orgName: string;
  orgType: string;
  orgEmail: string;
  orgPhone: string | null;
  contactName: string;
  inquiryId: number | null;
  referenceCode: string | null;
  requestedSku?: string | null;
  productInterest: string | null;
  quantity: number | null;
  unit: string | null;
  expectedTimeline: string | null;
  catalogMatch?: CatalogMatchResult | null;
  recommendedNextAction: string;
}

export interface FollowUpItem {
  id: number;
  leadId: number;
  representativeId: number;
  title: string;
  dueDate: string;
  priority: string;
  status: string;
  notes: string | null;
  createdAt: string;
}

export type StockVerificationStatus =
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'clarification_requested';

export interface StockEnquiryItem {
  id: number;
  leadId: number;
  inquiryId: number | null;
  referenceCode?: string | null;
  orgName?: string | null;
  representativeId: number;
  productId: number | null;
  sku?: string | null;
  productName: string;
  requestedQuantity: number;
  deliveryTerritory: string;
  urgency: string;
  notes: string | null;
  erpStatus: string;
  verificationStatus: StockVerificationStatus;
  responseNotes: string | null;
  reviewedByUserId?: number | null;
  reviewedByName?: string | null;
  reviewedAt: string | null;
  demoStockAvailable?: number | null;
  demoUnitSellingPrice?: number | null;
  unitOfMeasure?: string | null;
  createdAt: string;
}

export interface ManagerStockVerificationItem extends StockEnquiryItem {
  orgName: string;
  repName: string;
  sku: string | null;
  formulation: string | null;
  unitOfMeasure: string | null;
  demoStockAvailable: number | null;
  demoUnitSellingPrice: number | null;
  estimatedOrderValue: number | null;
}

export interface RepInquiryStockPricingDetail {
  inquiry: {
    id: number;
    referenceCode: string;
    leadId: number;
    orgId: number;
    orgName: string;
    productId: number | null;
    requestedSku: string | null;
    productName: string;
    inquiryProductInterest: string;
    formulation: string | null;
    productCategory: string;
    therapeuticArea: string;
    requestedQuantity: number;
    unitOfMeasure: string;
    deliveryTerritory: string;
    urgency: 'standard' | 'priority' | 'urgent';
    purchaseIntent: string;
    expectedTimeline: string;
    businessRequirements: string;
    status: string;
  };
  catalogMatch: CatalogMatchResult;
  latestVerification: StockEnquiryItem | null;
  canProceedToQuotation: boolean;
}

export interface QuotationItem {
  id: number;
  quotationNumber: string;
  leadId: number;
  inquiryId: number | null;
  productId?: number | null;
  representativeId: number;
  productSummary: string;
  requestedQuantity: number;
  matchedUnitPrice?: number | null;
  estimatedOrderValue?: number | null;
  catalogMatchType?: string;
  proposedTerms: string;
  pricingStatus: string;
  justification: string;
  status: string;
  managerNotes: string | null;
  createdAt: string;
  updatedAt: string;
  orgName?: string;
  territory?: string;
  repName?: string;
}

export interface AssignmentHistoryItem {
  id: number;
  leadId: number;
  representativeId: number;
  assignmentMethod: string;
  status: string;
  emailDeliveryStatus: string;
  notes: string | null;
  assignedAt: string;
  repName: string;
}

export interface ScoringBandItem {
  min: number;
  points: number;
  label: string;
}

export interface ScoringConfigSummary {
  weights: {
    businessPotential: number;
    purchaseIntent: number;
    purchaseTimeline: number;
    quantity: number;
    engagement: number;
  };
  thresholds: {
    hotMin: number;
    warmMin: number;
  };
  grossProfitBands: ScoringBandItem[];
  orderValueProxyBands: ScoringBandItem[];
  quantityBands: ScoringBandItem[];
}

export interface ManagerLeadItem {
  id: number;
  territory: string;
  therapeuticArea: string;
  qualificationScore: number | null;
  scoreCategory: string | null;
  scoreSource: string;
  isScoreProvisional: boolean;
  businessPotentialStatus: string;
  estimatedOrderValue: number | null;
  estimatedGrossProfit: number | null;
  scoreBreakdown: ScoreBreakdown | null;
  opportunityStage: string;
  duplicateFlag: boolean;
  duplicateOfLeadId: number | null;
  duplicateReason: string | null;
  assignmentReason: string | null;
  summaryNote: string | null;
  createdAt: string;
  orgId: number;
  orgName: string;
  orgType: string;
  contactName: string;
  contactEmail: string;
  assignedRepId: number | null;
  assignedRepName: string | null;
  assignmentMethod: string | null;
  assignedAt: string | null;
  emailDeliveryStatus: string | null;
  assignmentHistory?: AssignmentHistoryItem[];
  inquiryId: number | null;
  referenceCode: string | null;
  productId: number | null;
  productInterest: string | null;
  quantity: number | null;
  unit: string | null;
  expectedTimeline: string | null;
  purchaseIntent: string | null;
}

export interface ManagerRepSummary {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  territory: string;
  therapeuticExpertise: string;
  maxCapacity: number;
  availabilityStatus: string;
  activeLeadCount: number;
}

export interface ApprovalRecord {
  id: number;
  quotationId: number;
  decision: string;
  comments: string;
  decidedAt: string;
  reviewerName: string;
}

export type RepresentativeAvailabilityStatus = 'available' | 'on_leave' | 'unavailable';

export interface EmergencyAffectedLead {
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

export interface EmergencyProjectedRepWorkload {
  id: number;
  fullName: string;
  email: string;
  territory: string;
  therapeuticExpertise: string;
  availabilityStatus: RepresentativeAvailabilityStatus | string;
  maxCapacity: number;
  currentActiveLeads: number;
  recommendedIncomingLeads: number;
  projectedActiveLeads: number;
  remainingCapacityAfter: number;
}

export interface EmergencyReassignmentAuditItem {
  id: number;
  leadId: number;
  inquiryId: number | null;
  referenceCode: string | null;
  leadName: string;
  orgName: string;
  territory: string;
  therapeuticArea: string;
  previousRepresentativeId: number;
  previousRepName: string;
  newRepresentativeId: number | null;
  newRepName: string | null;
  recommendedRepresentativeId: number | null;
  recommendedRepName: string | null;
  leadScore: number | null;
  leadPriority: string;
  decision: 'approved_recommendation' | 'manual_override' | 'moved_to_unassigned' | string;
  reason: string;
  managerNotes: string | null;
  decidedByName: string;
  isDemoScenario: boolean;
  reassignedAt: string;
}

export interface EmergencyReassignmentOverview {
  onLeaveReps: ManagerRepSummary[];
  affectedLeads: EmergencyAffectedLead[];
  priorityCounts: {
    Hot: number;
    Warm: number;
    Cold: number;
    Unscored: number;
  };
  summary: {
    onLeaveRepCount: number;
    affectedLeadsCount: number;
    awaitingReassignmentCount: number;
    successfullyReassignedCount: number;
    movedToUnassignedCount: number;
  };
  projectedWorkloads: EmergencyProjectedRepWorkload[];
  auditHistory: EmergencyReassignmentAuditItem[];
}

