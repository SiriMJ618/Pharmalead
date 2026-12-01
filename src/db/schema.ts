import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // 'lead' | 'sales_rep' | 'manager'
  name: text('name').notNull(),
  description: text('description').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const organisations = pgTable('organisations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  orgType: text('org_type').notNull(), // 'hospital' | 'clinic' | 'diagnostic_laboratory' | 'pharmacy' | 'distributor' | 'healthcare_professional' | 'research_institution'
  territory: text('territory').notNull().default('Unspecified'),
  contactEmail: text('contact_email').notNull().unique(),
  phone: text('phone'),
  registrationStatus: text('registration_status').notNull().default('active'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(), // Optional Firebase Auth UID
  roleId: integer('role_id')
    .references(() => roles.id)
    .notNull(),
  organisationId: integer('organisation_id').references(() => organisations.id),
  fullName: text('full_name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'), // scrypt salt:hash for staff; null for OTP-verified lead contacts
  isActive: boolean('is_active').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const otpChallenges = pgTable('otp_challenges', {
  id: serial('id').primaryKey(),
  email: text('email').notNull(),
  otpHash: text('otp_hash').notNull(),
  organisationName: text('organisation_name').notNull(),
  organisationType: text('organisation_type').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  formulation: text('formulation').notNull().default('Standard Formulation'),
  category: text('category').notNull(),
  therapeuticArea: text('therapeutic_area').notNull(),
  unitOfMeasure: text('unit_of_measure').notNull(),
  regulatoryClass: text('regulatory_class').notNull(),
  availableStockQuantity: integer('available_stock_quantity'),
  verifiedSellingPrice: doublePrecision('verified_selling_price'),
  verifiedUnitCost: doublePrecision('verified_unit_cost'),
  pricingSource: text('pricing_source').notNull().default('pending_pricing'), // 'pending_pricing' | 'demo_verified' | 'manager_verified'
  erpStatus: text('erp_status').notNull().default('Pending ERP Sync'),
  isDemoData: boolean('is_demo_data').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const representatives = pgTable('representatives', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull()
    .unique(),
  territory: text('territory').notNull(),
  therapeuticExpertise: text('therapeutic_expertise').notNull(),
  maxCapacity: integer('max_capacity').notNull().default(15),
  availabilityStatus: text('availability_status').notNull().default('available'), // 'available' | 'on_leave' | 'unavailable'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const leads = pgTable('leads', {
  id: serial('id').primaryKey(),
  organisationId: integer('organisation_id')
    .references(() => organisations.id)
    .notNull(),
  primaryContactUserId: integer('primary_contact_user_id')
    .references(() => users.id)
    .notNull(),
  territory: text('territory').notNull(),
  therapeuticArea: text('therapeutic_area').notNull(),
  qualificationScore: integer('qualification_score'),
  scoreCategory: text('score_category'), // 'Hot' | 'Warm' | 'Cold'
  scoreSource: text('score_source').notNull().default('rule_based_v1'), // 'rule_based_v1' | 'pending_ml_pipeline'
  isScoreProvisional: boolean('is_score_provisional').notNull().default(true),
  businessPotentialStatus: text('business_potential_status').notNull().default('pending_pricing'), // 'gross_profit_verified' | 'order_value_proxy' | 'pending_pricing'
  estimatedOrderValue: doublePrecision('estimated_order_value'),
  estimatedGrossProfit: doublePrecision('estimated_gross_profit'),
  scoreBreakdownJson: text('score_breakdown_json'),
  opportunityStage: text('opportunity_stage').notNull().default('new_inquiry'), // 'new_inquiry' | 'qualified' | 'proposal_review' | 'negotiation' | 'closed_won' | 'closed_lost'
  duplicateFlag: boolean('duplicate_flag').notNull().default(false),
  duplicateOfLeadId: integer('duplicate_of_lead_id'),
  duplicateReason: text('duplicate_reason'),
  assignmentReason: text('assignment_reason'),
  summaryNote: text('summary_note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const inquiries = pgTable('inquiries', {
  id: serial('id').primaryKey(),
  referenceCode: text('reference_code').notNull().unique(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  organisationId: integer('organisation_id')
    .references(() => organisations.id)
    .notNull(),
  submittedByUserId: integer('submitted_by_user_id')
    .references(() => users.id)
    .notNull(),
  productId: integer('product_id').references(() => products.id),
  requestedSku: text('requested_sku'),
  productCategory: text('product_category').notNull(),
  productInterest: text('product_interest').notNull(),
  therapeuticArea: text('therapeutic_area').notNull(),
  territory: text('territory').notNull(),
  quantity: integer('quantity').notNull(),
  unit: text('unit').notNull().default('units'),
  purchaseIntent: text('purchase_intent').notNull(),
  expectedTimeline: text('expected_timeline').notNull(),
  businessRequirements: text('business_requirements').notNull(),
  captureChannel: text('capture_channel').notNull().default('chatbot_form'),
  status: text('status').notNull().default('submitted'), // 'submitted' | 'assigned' | 'under_review' | 'quoted' | 'closed'
  nlpExtractionStatus: text('nlp_extraction_status')
    .notNull()
    .default('pending_nlp_pipeline'),
  scoreValue: integer('score_value'),
  scoreCategory: text('score_category'),
  isScoreProvisional: boolean('is_score_provisional').notNull().default(true),
  businessPotentialStatus: text('business_potential_status').notNull().default('pending_pricing'),
  estimatedOrderValue: doublePrecision('estimated_order_value'),
  estimatedGrossProfit: doublePrecision('estimated_gross_profit'),
  scoreBreakdownJson: text('score_breakdown_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assignments = pgTable('assignments', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  representativeId: integer('representative_id')
    .references(() => representatives.id)
    .notNull(),
  assignedByUserId: integer('assigned_by_user_id').references(() => users.id),
  assignmentMethod: text('assignment_method').notNull().default('manual'), // 'manual' | 'rule_based_auto'
  status: text('status').notNull().default('active'), // 'active' | 'reassigned' | 'completed'
  emailDeliveryStatus: text('email_delivery_status').notNull().default('email_not_configured'), // 'email_not_configured' | 'pending' | 'sent'
  notes: text('notes'),
  assignedAt: timestamp('assigned_at').defaultNow().notNull(),
});

export const emergencyReassignments = pgTable('emergency_reassignments', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  inquiryId: integer('inquiry_id').references(() => inquiries.id),
  previousRepresentativeId: integer('previous_representative_id')
    .references(() => representatives.id)
    .notNull(),
  newRepresentativeId: integer('new_representative_id').references(() => representatives.id),
  recommendedRepresentativeId: integer('recommended_representative_id').references(
    () => representatives.id
  ),
  leadScore: integer('lead_score'),
  leadPriority: text('lead_priority').notNull().default('Unscored'), // 'Hot' | 'Warm' | 'Cold' | 'Unscored'
  decision: text('decision').notNull(), // 'approved_recommendation' | 'manual_override' | 'moved_to_unassigned'
  reason: text('reason').notNull(),
  managerNotes: text('manager_notes'),
  decidedByUserId: integer('decided_by_user_id')
    .references(() => users.id)
    .notNull(),
  assignmentId: integer('assignment_id').references(() => assignments.id),
  isDemoScenario: boolean('is_demo_scenario').notNull().default(false),
  reassignedAt: timestamp('reassigned_at').defaultNow().notNull(),
});

export const followUps = pgTable('follow_ups', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  representativeId: integer('representative_id')
    .references(() => representatives.id)
    .notNull(),
  title: text('title').notNull(),
  dueDate: text('due_date').notNull(),
  priority: text('priority').notNull().default('medium'), // 'low' | 'medium' | 'high'
  status: text('status').notNull().default('pending'), // 'pending' | 'completed' | 'rescheduled'
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stockEnquiries = pgTable('stock_enquiries', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  inquiryId: integer('inquiry_id').references(() => inquiries.id),
  representativeId: integer('representative_id')
    .references(() => representatives.id)
    .notNull(),
  productId: integer('product_id').references(() => products.id),
  productName: text('product_name').notNull(),
  requestedQuantity: integer('requested_quantity').notNull(),
  deliveryTerritory: text('delivery_territory').notNull(),
  urgency: text('urgency').notNull().default('standard'),
  notes: text('notes'),
  erpStatus: text('erp_status').notNull().default('pending_erp_integration'),
  verificationStatus: text('verification_status').notNull().default('pending'), // 'pending' | 'verified' | 'rejected' | 'clarification_requested'
  responseNotes: text('response_notes'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const quotations = pgTable('quotations', {
  id: serial('id').primaryKey(),
  quotationNumber: text('quotation_number').notNull().unique(),
  leadId: integer('lead_id')
    .references(() => leads.id)
    .notNull(),
  inquiryId: integer('inquiry_id').references(() => inquiries.id),
  productId: integer('product_id').references(() => products.id),
  representativeId: integer('representative_id')
    .references(() => representatives.id)
    .notNull(),
  productSummary: text('product_summary').notNull(),
  requestedQuantity: integer('requested_quantity').notNull(),
  matchedUnitPrice: doublePrecision('matched_unit_price'),
  estimatedOrderValue: doublePrecision('estimated_order_value'),
  catalogMatchType: text('catalog_match_type').notNull().default('manual'), // 'sku_match' | 'confirmed_suggestion' | 'manual'
  proposedTerms: text('proposed_terms').notNull(),
  pricingStatus: text('pricing_status').notNull().default('pending_erp_pricing'),
  justification: text('justification').notNull(),
  status: text('status').notNull().default('pending_approval'), // 'pending_approval' | 'approved' | 'rejected' | 'info_requested'
  managerNotes: text('manager_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const approvals = pgTable('approvals', {
  id: serial('id').primaryKey(),
  quotationId: integer('quotation_id')
    .references(() => quotations.id)
    .notNull(),
  reviewerUserId: integer('reviewer_user_id')
    .references(() => users.id)
    .notNull(),
  decision: text('decision').notNull(), // 'approved' | 'rejected' | 'info_requested'
  comments: text('comments').notNull(),
  decidedAt: timestamp('decided_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  category: text('category').notNull(), // 'inquiry' | 'assignment' | 'quotation' | 'approval' | 'duplicate_alert' | 'system'
  isRead: boolean('is_read').notNull().default(false),
  relatedEntityType: text('related_entity_type'),
  relatedEntityId: integer('related_entity_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
}));

export const organisationsRelations = relations(organisations, ({ many }) => ({
  users: many(users),
  leads: many(leads),
  inquiries: many(inquiries),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, {
    fields: [users.roleId],
    references: [roles.id],
  }),
  organisation: one(organisations, {
    fields: [users.organisationId],
    references: [organisations.id],
  }),
  representative: one(representatives, {
    fields: [users.id],
    references: [representatives.userId],
  }),
  notifications: many(notifications),
}));

export const representativesRelations = relations(representatives, ({ one, many }) => ({
  user: one(users, {
    fields: [representatives.userId],
    references: [users.id],
  }),
  assignments: many(assignments),
  followUps: many(followUps),
  stockEnquiries: many(stockEnquiries),
  quotations: many(quotations),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [leads.organisationId],
    references: [organisations.id],
  }),
  primaryContact: one(users, {
    fields: [leads.primaryContactUserId],
    references: [users.id],
  }),
  inquiries: many(inquiries),
  assignments: many(assignments),
  followUps: many(followUps),
  stockEnquiries: many(stockEnquiries),
  quotations: many(quotations),
}));
