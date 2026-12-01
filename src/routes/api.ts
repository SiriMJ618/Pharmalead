import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/index.ts';
import {
  approvals,
  assignments,
  emergencyReassignments,
  followUps,
  inquiries,
  leads,
  notifications,
  organisations,
  otpChallenges,
  products,
  quotations,
  representatives,
  roles,
  stockEnquiries,
  users,
} from '../db/schema.ts';
import { ensureDatabaseSeeded } from '../db/seed.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  generateOtpCode,
  hashOtp,
  hashPassword,
  signSessionToken,
  verifyPassword,
} from '../lib/security.ts';
import {
  calculateLeadScore,
  computeRecommendedNextAction,
  SCORING_CONFIG,
  type ScoreBreakdown,
} from '../lib/scoring.ts';
import {
  getAssignmentEmailDeliveryStatus,
  planEmergencyReassignments,
  selectEligibleRepresentative,
} from '../lib/assignment.ts';
import { matchCatalogProduct } from '../lib/catalogMatch.ts';
import {
  type AuthRequest,
  type UserRoleCode,
  requireAuth,
  requireRole,
} from '../middleware/auth.ts';

export const apiRouter = Router();

const ALLOWED_ORG_TYPES = new Set([
  'hospital',
  'clinic',
  'diagnostic_laboratory',
  'pharmacy',
  'distributor',
  'healthcare_professional',
  'research_institution',
]);

const ALLOWED_STAGES = new Set([
  'new_inquiry',
  'qualified',
  'proposal_review',
  'negotiation',
  'closed_won',
  'closed_lost',
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function cleanText(raw: unknown, maxLen = 500): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function parseOptionalPositiveInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

async function buildUserSessionResponse(userId: number) {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      organisationId: users.organisationId,
      isDemo: users.isDemo,
      roleCode: roles.code,
      roleName: roles.name,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(users.id, userId));

  const user = rows[0];
  if (!user) return null;

  let organisation = null;
  if (user.organisationId) {
    const orgRows = await db
      .select()
      .from(organisations)
      .where(eq(organisations.id, user.organisationId));
    organisation = orgRows[0] ?? null;
  }

  let representative = null;
  if (user.roleCode === 'sales_rep') {
    const repRows = await db
      .select()
      .from(representatives)
      .where(eq(representatives.userId, user.id));
    representative = repRows[0] ?? null;
  }

  const token = signSessionToken({
    userId: user.id,
    email: user.email,
    role: user.roleCode as UserRoleCode,
  });

  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.roleCode as UserRoleCode,
      roleName: user.roleName,
      isDemo: user.isDemo,
      organisation,
      representative,
    },
  };
}

// Health check
apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'pharmalead-ai' });
});

// 1. Identify business email (staff password flow vs external lead OTP flow)
apiRouter.post('/auth/identify', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please enter a valid business email address.' });
      return;
    }

    const existing = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        passwordHash: users.passwordHash,
        isDemo: users.isDemo,
        organisationId: users.organisationId,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, email));

    const found = existing[0];
    if (found && (found.roleCode === 'manager' || found.roleCode === 'sales_rep')) {
      const envDemoPasswordConfigured = Boolean(
        found.isDemo && process.env.DEMO_STAFF_PASSWORD?.trim()
      );
      res.json({
        accountKind: 'staff',
        email: found.email,
        fullName: found.fullName,
        isDemo: found.isDemo,
        requiresPasswordSetup: !found.passwordHash && !envDemoPasswordConfigured,
      });
      return;
    }

    if (found && found.roleCode === 'lead') {
      let orgName = '';
      let orgType = 'hospital';
      if (found.organisationId) {
        const orgRows = await db
          .select()
          .from(organisations)
          .where(eq(organisations.id, found.organisationId));
        if (orgRows[0]) {
          orgName = orgRows[0].name;
          orgType = orgRows[0].orgType;
        }
      }
      res.json({
        accountKind: 'lead_existing',
        email: found.email,
        organisationName: orgName,
        organisationType: orgType,
        isDemo: found.isDemo,
      });
      return;
    }

    res.json({
      accountKind: 'lead_new',
      email,
    });
  } catch (err) {
    console.error('Identify error:', err);
    res.status(500).json({ error: 'Unable to look up business email right now.' });
  }
});

// 2. First-run staff password setup (only when staff passwordHash is null & env not set)
apiRouter.post('/auth/claim-staff-password', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const foundRows = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        isDemo: users.isDemo,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, email));

    const found = foundRows[0];
    if (!found || (found.roleCode !== 'manager' && found.roleCode !== 'sales_rep')) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }

    if (found.isDemo && process.env.DEMO_STAFF_PASSWORD?.trim()) {
      res.status(409).json({ error: 'Staff password is already configured via environment.' });
      return;
    }

    const newHash = hashPassword(password);
    const updated = await db
      .update(users)
      .set({ passwordHash: newHash })
      .where(and(eq(users.id, found.id), isNull(users.passwordHash)))
      .returning({ id: users.id });

    if (!updated[0]) {
      res.status(409).json({
        error: 'Password is already configured for this account. Please sign in with your password.',
      });
      return;
    }

    const session = await buildUserSessionResponse(found.id);
    res.json(session);
  } catch (err) {
    console.error('Claim staff password error:', err);
    res.status(500).json({ error: 'Failed to configure staff password.' });
  }
});

// 3. Staff login (manager or sales_rep)
apiRouter.post('/auth/login-staff', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_RE.test(email) || !password) {
      res.status(400).json({ error: 'Business email and password are required.' });
      return;
    }

    const foundRows = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
        isDemo: users.isDemo,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, email));

    const found = foundRows[0];
    if (!found || !found.isActive) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (found.roleCode !== 'manager' && found.roleCode !== 'sales_rep') {
      res.status(403).json({ error: 'Please use organisation OTP login for buyer accounts.' });
      return;
    }

    let valid = false;
    if (found.passwordHash) {
      valid = verifyPassword(password, found.passwordHash);
    } else if (found.isDemo && process.env.DEMO_STAFF_PASSWORD?.trim()) {
      valid = password === process.env.DEMO_STAFF_PASSWORD.trim();
    } else {
      res.status(409).json({
        error: 'This staff account has not set a password yet. Complete first-run password setup.',
      });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const session = await buildUserSessionResponse(found.id);
    res.json(session);
  } catch (err) {
    console.error('Staff login error:', err);
    res.status(500).json({ error: 'Unable to verify staff credentials.' });
  }
});

// 4. Request OTP for Lead Registration / Login (never allows manager/sales_rep role selection)
apiRouter.post('/auth/request-otp', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    const organisationName = cleanText(req.body?.organisationName, 140);
    const organisationType = cleanText(req.body?.organisationType, 60);

    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please provide a valid business email address.' });
      return;
    }
    if (organisationName.length < 2) {
      res.status(400).json({ error: 'Organisation name is required.' });
      return;
    }
    if (!ALLOWED_ORG_TYPES.has(organisationType)) {
      res.status(400).json({ error: 'Please select a valid organisation type.' });
      return;
    }

    // Block staff emails from registering via OTP
    const staffCheck = await db
      .select({ roleCode: roles.code })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, email));
    if (staffCheck[0] && staffCheck[0].roleCode !== 'lead') {
      res.status(403).json({
        error: 'This email is registered as an internal staff account. Please sign in with your password.',
      });
      return;
    }

    const code = generateOtpCode();
    const otpHash = hashOtp(email, code);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.insert(otpChallenges).values({
      email,
      otpHash,
      organisationName,
      organisationType,
      expiresAt,
    });

    // Email SMTP is pending configuration: never claim a real email was sent
    res.json({
      deliveryMode: 'demo_pending_smtp',
      message:
        'Demo OTP generated (SMTP email delivery is pending configuration; no external email was dispatched).',
      demoPreviewCode: code,
      expiresInMinutes: 10,
    });
  } catch (err) {
    console.error('Request OTP error:', err);
    res.status(500).json({ error: 'Unable to generate verification code.' });
  }
});

// 5. Verify OTP & sign in or register lead organisation (always enforces 'lead' role)
apiRouter.post('/auth/verify-otp', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    const code = cleanText(req.body?.code, 12);
    const contactName = cleanText(req.body?.contactName, 120);

    if (!EMAIL_RE.test(email) || !code) {
      res.status(400).json({ error: 'Email and 6-digit verification code are required.' });
      return;
    }

    const otpHash = hashOtp(email, code);
    const now = new Date();

    const challenges = await db
      .select()
      .from(otpChallenges)
      .where(
        and(
          eq(otpChallenges.email, email),
          eq(otpChallenges.otpHash, otpHash),
          isNull(otpChallenges.verifiedAt),
          gte(otpChallenges.expiresAt, now)
        )
      )
      .orderBy(desc(otpChallenges.createdAt));

    const challenge = challenges[0];
    if (!challenge) {
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }

    await db
      .update(otpChallenges)
      .set({ verifiedAt: now })
      .where(eq(otpChallenges.id, challenge.id));

    const leadRoleRows = await db.select().from(roles).where(eq(roles.code, 'lead'));
    const leadRoleId = leadRoleRows[0].id;

    // Ensure organisation exists or update name/type for lead
    let orgRows = await db
      .select()
      .from(organisations)
      .where(eq(organisations.contactEmail, email));

    let org = orgRows[0];
    if (!org) {
      const insertedOrgs = await db
        .insert(organisations)
        .values({
          name: challenge.organisationName,
          orgType: challenge.organisationType,
          territory: 'Pending Territory Assignment',
          contactEmail: email,
        })
        .returning();
      org = insertedOrgs[0];
    }

    // Ensure user exists with strictly 'lead' role
    const existingUsers = await db
      .select({ id: users.id, roleCode: roles.code })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, email));

    let userId: number;
    if (existingUsers[0]) {
      if (existingUsers[0].roleCode !== 'lead') {
        res.status(403).json({ error: 'Staff accounts must sign in using password authentication.' });
        return;
      }
      userId = existingUsers[0].id;
    } else {
      const insertedUsers = await db
        .insert(users)
        .values({
          roleId: leadRoleId,
          organisationId: org.id,
          fullName: contactName || challenge.organisationName,
          email,
          isDemo: false,
        })
        .returning();
      userId = insertedUsers[0].id;

      await db.insert(notifications).values({
        userId,
        title: `Welcome to PharmaLead AI`,
        message: `Organisation profile created for ${org.name}. Submit your first product inquiry anytime.`,
        category: 'system',
      });
    }

    const session = await buildUserSessionResponse(userId);
    res.json(session);
  } catch (err) {
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'Failed to verify OTP code.' });
  }
});

// 6. Demo Sandbox Session (strictly limited to seeded is_demo=true accounts)
apiRouter.post('/auth/demo-session', async (req, res) => {
  try {
    if (process.env.DISABLE_DEMO_MODE === 'true') {
      res.status(403).json({ error: 'Demo sandbox login is disabled in this environment.' });
      return;
    }
    await ensureDatabaseSeeded();
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      res.status(400).json({ error: 'Demo account email is required.' });
      return;
    }

    const rows = await db
      .select({ id: users.id, isDemo: users.isDemo, isActive: users.isActive })
      .from(users)
      .where(eq(users.email, email));

    const target = rows[0];
    if (!target || !target.isDemo || !target.isActive) {
      res.status(403).json({ error: 'Demo sandbox login is only available for labelled demo accounts.' });
      return;
    }

    const session = await buildUserSessionResponse(target.id);
    res.json(session);
  } catch (err) {
    console.error('Demo session error:', err);
    res.status(500).json({ error: 'Unable to start demo session.' });
  }
});

// 7. Firebase Auth Sign-In verification (links Firebase UID to existing user or creates lead)
apiRouter.post('/auth/firebase', async (req, res) => {
  try {
    await ensureDatabaseSeeded();
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = normalizeEmail(decoded.email);
    if (!email) {
      res.status(400).json({ error: 'Verified email is required from Google account.' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));

    let userId: number;
    if (existing[0]) {
      userId = existing[0].id;
      await db.update(users).set({ uid: decoded.uid }).where(eq(users.id, userId));
    } else {
      const leadRoleRows = await db.select().from(roles).where(eq(roles.code, 'lead'));
      const orgName = cleanText(req.body?.organisationName, 140) || `${decoded.name || email.split('@')[0]} Organisation`;
      const orgTypeRaw = cleanText(req.body?.organisationType, 60);
      const orgType = ALLOWED_ORG_TYPES.has(orgTypeRaw) ? orgTypeRaw : 'healthcare_professional';

      const insertedOrg = await db
        .insert(organisations)
        .values({
          name: orgName,
          orgType,
          territory: 'Pending Territory Assignment',
          contactEmail: email,
        })
        .returning();

      const insertedUser = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          roleId: leadRoleRows[0].id,
          organisationId: insertedOrg[0].id,
          fullName: decoded.name || orgName,
          email,
          isDemo: false,
        })
        .returning();
      userId = insertedUser[0].id;
    }

    const session = await buildUserSessionResponse(userId);
    res.json(session);
  } catch (err) {
    console.error('Firebase auth error:', err);
    res.status(401).json({ error: 'Firebase authentication failed.' });
  }
});

// Current user profile
apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const session = await buildUserSessionResponse(req.authUser!.id);
    if (!session) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }
    res.json({ user: session.user });
  } catch (err) {
    console.error('Get me error:', err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Product Catalog (authenticated users; internal unit cost, stock, and pricing hidden from leads)
apiRouter.get('/products', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDatabaseSeeded();
    if (req.authUser!.role === 'lead') {
      const publicList = await db
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          formulation: products.formulation,
          category: products.category,
          therapeuticArea: products.therapeuticArea,
          unitOfMeasure: products.unitOfMeasure,
          regulatoryClass: products.regulatoryClass,
          erpStatus: products.erpStatus,
          isDemoData: products.isDemoData,
        })
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(asc(products.id));
      res.json({ products: publicList });
      return;
    }

    if (req.authUser!.role === 'sales_rep') {
      const repList = await db
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          formulation: products.formulation,
          category: products.category,
          therapeuticArea: products.therapeuticArea,
          unitOfMeasure: products.unitOfMeasure,
          regulatoryClass: products.regulatoryClass,
          availableStockQuantity: products.availableStockQuantity,
          verifiedSellingPrice: products.verifiedSellingPrice,
          pricingSource: products.pricingSource,
          erpStatus: products.erpStatus,
          isDemoData: products.isDemoData,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(desc(products.updatedAt), asc(products.id));
      res.json({ products: repList });
      return;
    }

    const managerList = await db
      .select()
      .from(products)
      .where(eq(products.isActive, true))
      .orderBy(desc(products.updatedAt), asc(products.id));
    res.json({ products: managerList });
  } catch (err) {
    console.error('Get products error:', err);
    res.status(500).json({ error: 'Failed to load product catalog.' });
  }
});

// Notifications (scoped to current user)
apiRouter.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const list = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.authUser!.id))
      .orderBy(desc(notifications.createdAt));
    res.json({ notifications: list });
  } catch (err) {
    console.error('Get notifications error:', err);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

apiRouter.patch('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    const updated = await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.authUser!.id)))
      .returning();

    if (!updated[0]) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ notification: updated[0] });
  } catch (err) {
    console.error('Mark notification read error:', err);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

apiRouter.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, req.authUser!.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('Read all notifications error:', err);
    res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});

// ==================== LEAD PORTAL ROUTES ====================

apiRouter.get(
  '/lead/inquiries',
  requireAuth,
  requireRole('lead'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.authUser!.organisationId;
      if (!orgId) {
        res.json({ inquiries: [], approvedRequests: [] });
        return;
      }

      const orgInquiries = await db
        .select({
          id: inquiries.id,
          leadId: inquiries.leadId,
          referenceCode: inquiries.referenceCode,
          requestedSku: inquiries.requestedSku,
          productCategory: inquiries.productCategory,
          productInterest: inquiries.productInterest,
          therapeuticArea: inquiries.therapeuticArea,
          territory: inquiries.territory,
          quantity: inquiries.quantity,
          unit: inquiries.unit,
          purchaseIntent: inquiries.purchaseIntent,
          expectedTimeline: inquiries.expectedTimeline,
          businessRequirements: inquiries.businessRequirements,
          captureChannel: inquiries.captureChannel,
          status: inquiries.status,
          nlpExtractionStatus: inquiries.nlpExtractionStatus,
          createdAt: inquiries.createdAt,
          leadStage: leads.opportunityStage,
        })
        .from(inquiries)
        .innerJoin(leads, eq(inquiries.leadId, leads.id))
        .where(eq(inquiries.organisationId, orgId))
        .orderBy(desc(inquiries.createdAt));

      // Fetch ONLY safe buyer-facing quotation approval fields scoped to this organisation
      const orgQuotations = await db
        .select({
          quotationId: quotations.id,
          quotationNumber: quotations.quotationNumber,
          leadId: quotations.leadId,
          inquiryId: quotations.inquiryId,
          productSummary: quotations.productSummary,
          requestedQuantity: quotations.requestedQuantity,
          matchedUnitPrice: quotations.matchedUnitPrice,
          estimatedOrderValue: quotations.estimatedOrderValue,
          proposedTerms: quotations.proposedTerms,
          status: quotations.status,
          updatedAt: quotations.updatedAt,
        })
        .from(quotations)
        .innerJoin(leads, eq(quotations.leadId, leads.id))
        .where(eq(leads.organisationId, orgId))
        .orderBy(desc(quotations.updatedAt));

      const computeSafeTotal = (q: (typeof orgQuotations)[number]): number | null => {
        if (typeof q.estimatedOrderValue === 'number' && Number.isFinite(q.estimatedOrderValue)) {
          return q.estimatedOrderValue;
        }
        if (
          typeof q.matchedUnitPrice === 'number' &&
          Number.isFinite(q.matchedUnitPrice) &&
          Number.isFinite(q.requestedQuantity)
        ) {
          return q.matchedUnitPrice * q.requestedQuantity;
        }
        return null;
      };

      const inquiryById = new Map(orgInquiries.map((inq) => [inq.id, inq]));
      const inquiryByLeadId = new Map<number, (typeof orgInquiries)[number]>();
      for (const inq of orgInquiries) {
        if (!inquiryByLeadId.has(inq.leadId)) {
          inquiryByLeadId.set(inq.leadId, inq);
        }
      }

      const latestQuoteByInquiryId = new Map<number, (typeof orgQuotations)[number]>();
      const latestQuoteByLeadId = new Map<number, (typeof orgQuotations)[number]>();
      for (const q of orgQuotations) {
        if (q.inquiryId && !latestQuoteByInquiryId.has(q.inquiryId)) {
          latestQuoteByInquiryId.set(q.inquiryId, q);
        }
        if (!latestQuoteByLeadId.has(q.leadId)) {
          latestQuoteByLeadId.set(q.leadId, q);
        }
      }

      const enrichedInquiries = orgInquiries.map(({ leadId, ...inq }) => {
        const matchedQuote =
          latestQuoteByInquiryId.get(inq.id) ?? latestQuoteByLeadId.get(leadId) ?? null;
        return {
          ...inq,
          approvalStatus: matchedQuote ? matchedQuote.status : null,
          approvedQuotationNumber:
            matchedQuote?.status === 'approved' ? matchedQuote.quotationNumber : null,
          approvedAt:
            matchedQuote?.status === 'approved' ? matchedQuote.updatedAt.toISOString() : null,
          proposedTerms:
            matchedQuote?.status === 'approved' ? matchedQuote.proposedTerms : null,
          approvedTotalAmount:
            matchedQuote?.status === 'approved' ? computeSafeTotal(matchedQuote) : null,
        };
      });

      const approvedRequests = orgQuotations
        .filter((q) => q.status === 'approved')
        .map((q) => {
          const linkedInq =
            (q.inquiryId ? inquiryById.get(q.inquiryId) : undefined) ??
            inquiryByLeadId.get(q.leadId) ??
            null;
          return {
            quotationId: q.quotationId,
            quotationNumber: q.quotationNumber,
            inquiryId: q.inquiryId ?? linkedInq?.id ?? null,
            inquiryReferenceCode: linkedInq?.referenceCode ?? null,
            productSummary: q.productSummary,
            requestedQuantity: q.requestedQuantity,
            unit: linkedInq?.unit ?? null,
            territory: linkedInq?.territory ?? null,
            proposedTerms: q.proposedTerms,
            approvedTotalAmount: computeSafeTotal(q),
            approvedAt: q.updatedAt.toISOString(),
          };
        });

      res.json({ inquiries: enrichedInquiries, approvedRequests });
    } catch (err) {
      console.error('Lead inquiries error:', err);
      res.status(500).json({ error: 'Failed to fetch organisation inquiries.' });
    }
  }
);

apiRouter.post(
  '/lead/inquiries',
  requireAuth,
  requireRole('lead'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.authUser!.organisationId;
      if (!orgId) {
        res.status(400).json({ error: 'Organisation profile missing for this account.' });
        return;
      }

      const productCategory = cleanText(req.body?.productCategory, 120);
      const productInterest = cleanText(req.body?.productInterest, 160);
      const therapeuticArea = cleanText(req.body?.therapeuticArea, 120);
      const territory = cleanText(req.body?.territory, 120);
      const quantity = Number(req.body?.quantity);
      const unit = cleanText(req.body?.unit, 60) || 'units';
      const purchaseIntent = cleanText(req.body?.purchaseIntent, 80);
      const expectedTimeline = cleanText(req.body?.expectedTimeline, 80);
      const businessRequirements = cleanText(req.body?.businessRequirements, 1200);
      const captureChannel =
        req.body?.captureChannel === 'direct_form' ? 'direct_form' : 'chatbot_form';
      let productId = parseOptionalPositiveInt(req.body?.productId);
      const requestedSku = cleanText(req.body?.requestedSku, 60) || null;

      const missingFields: string[] = [];
      if (!productCategory) missingFields.push('product category');
      if (!productInterest) missingFields.push('product interest');
      if (!therapeuticArea) missingFields.push('therapeutic area');
      if (!territory) missingFields.push('territory');
      if (!Number.isFinite(quantity) || quantity <= 0) missingFields.push('valid quantity');
      if (!purchaseIntent) missingFields.push('purchase intent');
      if (!expectedTimeline) missingFields.push('expected timeline');
      if (!businessRequirements) missingFields.push('business requirements');

      if (missingFields.length > 0) {
        res.status(400).json({
          error: `Please provide: ${missingFields.join(', ')}.`,
        });
        return;
      }

      let selectedProduct: typeof products.$inferSelect | null = null;
      if (productId !== null) {
        const prodRows = await db
          .select()
          .from(products)
          .where(eq(products.id, productId));
        if (!prodRows[0]) {
          res.status(400).json({ error: 'Selected catalog product could not be found.' });
          return;
        }
        selectedProduct = prodRows[0];
      } else if (requestedSku) {
        const activeProducts = await db
          .select()
          .from(products)
          .where(eq(products.isActive, true));
        const skuMatch = activeProducts.find(
          (p) => p.sku.trim().toLowerCase() === requestedSku.toLowerCase()
        );
        if (skuMatch) {
          selectedProduct = skuMatch;
          productId = skuMatch.id;
        }
      }

      const orgRows = await db
        .select()
        .from(organisations)
        .where(eq(organisations.id, orgId));
      const org = orgRows[0];

      const cleanQty = Math.round(quantity);
      const scoreBreakdown = calculateLeadScore({
        productId,
        verifiedSellingPrice: selectedProduct?.verifiedSellingPrice ?? null,
        verifiedUnitCost: selectedProduct?.verifiedUnitCost ?? null,
        pricingSource: selectedProduct?.pricingSource ?? 'pending_pricing',
        quantity: cleanQty,
        purchaseIntent,
        expectedTimeline,
        productCategory,
        productInterest,
        therapeuticArea,
        territory,
        businessRequirements,
        captureChannel,
        hasOrgPhone: Boolean(org?.phone),
      });
      const breakdownJson = JSON.stringify(scoreBreakdown);

      const { newInquiry } = await db.transaction(async (tx) => {
        const existingOrgLeads = await tx
          .select()
          .from(leads)
          .where(
            and(
              eq(leads.organisationId, orgId),
              eq(leads.therapeuticArea, therapeuticArea)
            )
          )
          .orderBy(desc(leads.createdAt));

        const hasDuplicate = existingOrgLeads.length > 0;

        // Build candidate salesperson list from actual stored representatives
        const repRows = await tx
          .select({
            id: representatives.id,
            userId: representatives.userId,
            fullName: users.fullName,
            isActive: users.isActive,
            territory: representatives.territory,
            therapeuticExpertise: representatives.therapeuticExpertise,
            maxCapacity: representatives.maxCapacity,
            availabilityStatus: representatives.availabilityStatus,
          })
          .from(representatives)
          .innerJoin(users, eq(representatives.userId, users.id));

        const activeAssignments = await tx
          .select({
            representativeId: assignments.representativeId,
          })
          .from(assignments)
          .where(eq(assignments.status, 'active'));

        const activeCounts = new Map<number, number>();
        for (const row of activeAssignments) {
          activeCounts.set(row.representativeId, (activeCounts.get(row.representativeId) ?? 0) + 1);
        }

        const existingOrgAssignments = await tx
          .select({ representativeId: assignments.representativeId })
          .from(assignments)
          .innerJoin(leads, eq(assignments.leadId, leads.id))
          .where(eq(leads.organisationId, orgId));
        const existingOrgRepIds = new Set(existingOrgAssignments.map((r) => r.representativeId));

        const candidates = repRows.map((r) => ({
          ...r,
          activeLeadCount: activeCounts.get(r.id) ?? 0,
        }));

        const matchResult = selectEligibleRepresentative({
          territory,
          therapeuticArea,
          productCategory,
          candidates,
          existingOrgRepIds,
        });

        const insertedLeads = await tx
          .insert(leads)
          .values({
            organisationId: orgId,
            primaryContactUserId: req.authUser!.id,
            territory,
            therapeuticArea,
            qualificationScore: scoreBreakdown.total,
            scoreCategory: scoreBreakdown.category,
            scoreSource: 'rule_based_v1',
            isScoreProvisional: scoreBreakdown.isProvisional,
            businessPotentialStatus: scoreBreakdown.businessPotential.status,
            estimatedOrderValue: scoreBreakdown.businessPotential.estimatedOrderValue,
            estimatedGrossProfit: scoreBreakdown.businessPotential.estimatedGrossProfit,
            scoreBreakdownJson: breakdownJson,
            opportunityStage: 'new_inquiry',
            duplicateFlag: hasDuplicate,
            duplicateOfLeadId: hasDuplicate ? existingOrgLeads[0].id : null,
            duplicateReason: hasDuplicate
              ? `Rule check: Existing ${therapeuticArea} opportunity (#${existingOrgLeads[0].id}) found for this organisation.`
              : null,
            assignmentReason: matchResult.reason,
            summaryNote: `${productInterest} · Qty ${cleanQty} ${unit} · Timeline: ${expectedTimeline}`,
          })
          .returning();

        const createdLead = insertedLeads[0];
        const referenceCode = `INQ-${new Date().getFullYear()}-${String(1000 + createdLead.id)}`;
        const inquiryStatus = matchResult.assignedRep ? 'assigned' : 'submitted';

        const insertedInquiries = await tx
          .insert(inquiries)
          .values({
            referenceCode,
            leadId: createdLead.id,
            organisationId: orgId,
            submittedByUserId: req.authUser!.id,
            productId,
            requestedSku: requestedSku ?? selectedProduct?.sku ?? null,
            productCategory,
            productInterest,
            therapeuticArea,
            territory,
            quantity: cleanQty,
            unit,
            purchaseIntent,
            expectedTimeline,
            businessRequirements,
            captureChannel,
            status: inquiryStatus,
            nlpExtractionStatus: 'pending_nlp_pipeline',
            scoreValue: scoreBreakdown.total,
            scoreCategory: scoreBreakdown.category,
            isScoreProvisional: scoreBreakdown.isProvisional,
            businessPotentialStatus: scoreBreakdown.businessPotential.status,
            estimatedOrderValue: scoreBreakdown.businessPotential.estimatedOrderValue,
            estimatedGrossProfit: scoreBreakdown.businessPotential.estimatedGrossProfit,
            scoreBreakdownJson: breakdownJson,
          })
          .returning();

        const createdInquiry = insertedInquiries[0];
        const emailStatus = getAssignmentEmailDeliveryStatus();
        const emailLabel =
          emailStatus === 'email_not_configured' ? 'Email not configured' : 'Pending';

        if (matchResult.assignedRep) {
          await tx.insert(assignments).values({
            leadId: createdLead.id,
            representativeId: matchResult.assignedRep.id,
            assignedByUserId: null,
            assignmentMethod: 'rule_based_auto',
            status: 'active',
            emailDeliveryStatus: emailStatus,
            notes: matchResult.reason,
          });

          await tx.insert(notifications).values({
            userId: matchResult.assignedRep.userId,
            title: `Lead Assigned: ${referenceCode} (${scoreBreakdown.category} · ${scoreBreakdown.total}/100)`,
            message: `${org?.name || 'Buyer organisation'} inquiry for ${productInterest} (${cleanQty} ${unit}) in ${territory}. ${matchResult.reason} Notification channel: ${emailLabel}.`,
            category: 'assignment',
            relatedEntityType: 'lead',
            relatedEntityId: createdLead.id,
          });
        }

        // Safe lead-facing notification (never exposes internal score, cost, or profit)
        await tx.insert(notifications).values({
          userId: req.authUser!.id,
          title: `Inquiry ${referenceCode} Submitted`,
          message: matchResult.assignedRep
            ? `Your request for ${productInterest} (${cleanQty} ${unit}) has been received and routed for commercial review.`
            : `Your request for ${productInterest} (${cleanQty} ${unit}) has been queued for commercial manager review.`,
          category: 'inquiry',
          relatedEntityType: 'inquiry',
          relatedEntityId: createdInquiry.id,
        });

        // Notify managers
        const managerRoleRows = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(eq(roles.code, 'manager'));
        if (managerRoleRows[0]) {
          const managerUsers = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.roleId, managerRoleRows[0].id));
          for (const mgr of managerUsers) {
            await tx.insert(notifications).values({
              userId: mgr.id,
              title: matchResult.assignedRep
                ? `Scored Inquiry ${referenceCode} (${scoreBreakdown.category} ${scoreBreakdown.total}/100)`
                : `Unassigned Inquiry ${referenceCode} (${scoreBreakdown.category} ${scoreBreakdown.total}/100)`,
              message: `${productInterest} in ${territory} · ${scoreBreakdown.businessPotential.status === 'pending_pricing' ? 'Pending pricing (provisional)' : scoreBreakdown.category} · ${matchResult.assignedRep ? `Auto-assigned to ${matchResult.assignedRep.fullName} (${emailLabel})` : 'Placed in Unassigned queue'}${hasDuplicate ? ' · Duplicate alert flagged' : ''}.`,
              category: hasDuplicate ? 'duplicate_alert' : 'inquiry',
              relatedEntityType: 'lead',
              relatedEntityId: createdLead.id,
            });
          }
        }

        return { newInquiry: createdInquiry };
      });

      // Return ONLY safe lead-facing inquiry fields (never internal scores, costs, profits, or staff notes)
      res.status(201).json({
        inquiry: {
          id: newInquiry.id,
          referenceCode: newInquiry.referenceCode,
          requestedSku: newInquiry.requestedSku,
          productCategory: newInquiry.productCategory,
          productInterest: newInquiry.productInterest,
          therapeuticArea: newInquiry.therapeuticArea,
          territory: newInquiry.territory,
          quantity: newInquiry.quantity,
          unit: newInquiry.unit,
          purchaseIntent: newInquiry.purchaseIntent,
          expectedTimeline: newInquiry.expectedTimeline,
          businessRequirements: newInquiry.businessRequirements,
          captureChannel: newInquiry.captureChannel,
          status: newInquiry.status,
          nlpExtractionStatus: newInquiry.nlpExtractionStatus,
          createdAt: newInquiry.createdAt,
          leadStage: 'new_inquiry',
        },
      });
    } catch (err) {
      console.error('Submit inquiry error:', err);
      res.status(500).json({
        error: 'Unable to save your product inquiry right now. Please verify your entries and try again.',
      });
    }
  }
);

// ==================== SALES REPRESENTATIVE ROUTES ====================

async function verifyRepLeadOwnership(leadId: number, representativeId: number): Promise<boolean> {
  const rows = await db
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.leadId, leadId),
        eq(assignments.representativeId, representativeId),
        eq(assignments.status, 'active')
      )
    );
  return Boolean(rows[0]);
}

function parseBreakdownJson(raw: string | null): ScoreBreakdown | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ScoreBreakdown;
  } catch {
    return null;
  }
}

async function recalculateInquiryAndLeadScore(
  inquiryId: number,
  executor: Pick<typeof db, 'select' | 'update'> = db
) {
  const rows = await executor
    .select({
      inquiry: inquiries,
      orgPhone: organisations.phone,
    })
    .from(inquiries)
    .innerJoin(organisations, eq(inquiries.organisationId, organisations.id))
    .where(eq(inquiries.id, inquiryId));

  const row = rows[0];
  if (!row) return null;

  let productRow: typeof products.$inferSelect | null = null;
  if (row.inquiry.productId) {
    const pRows = await executor
      .select()
      .from(products)
      .where(eq(products.id, row.inquiry.productId));
    productRow = pRows[0] ?? null;
  }

  const breakdown = calculateLeadScore({
    productId: row.inquiry.productId,
    verifiedSellingPrice: productRow?.verifiedSellingPrice ?? null,
    verifiedUnitCost: productRow?.verifiedUnitCost ?? null,
    pricingSource: productRow?.pricingSource ?? 'pending_pricing',
    quantity: row.inquiry.quantity,
    purchaseIntent: row.inquiry.purchaseIntent,
    expectedTimeline: row.inquiry.expectedTimeline,
    productCategory: row.inquiry.productCategory,
    productInterest: row.inquiry.productInterest,
    therapeuticArea: row.inquiry.therapeuticArea,
    territory: row.inquiry.territory,
    businessRequirements: row.inquiry.businessRequirements,
    captureChannel: row.inquiry.captureChannel,
    hasOrgPhone: Boolean(row.orgPhone),
  });
  const breakdownJson = JSON.stringify(breakdown);

  await executor
    .update(inquiries)
    .set({
      scoreValue: breakdown.total,
      scoreCategory: breakdown.category,
      isScoreProvisional: breakdown.isProvisional,
      businessPotentialStatus: breakdown.businessPotential.status,
      estimatedOrderValue: breakdown.businessPotential.estimatedOrderValue,
      estimatedGrossProfit: breakdown.businessPotential.estimatedGrossProfit,
      scoreBreakdownJson: breakdownJson,
    })
    .where(eq(inquiries.id, inquiryId));

  await executor
    .update(leads)
    .set({
      qualificationScore: breakdown.total,
      scoreCategory: breakdown.category,
      scoreSource: 'rule_based_v1',
      isScoreProvisional: breakdown.isProvisional,
      businessPotentialStatus: breakdown.businessPotential.status,
      estimatedOrderValue: breakdown.businessPotential.estimatedOrderValue,
      estimatedGrossProfit: breakdown.businessPotential.estimatedGrossProfit,
      scoreBreakdownJson: breakdownJson,
      summaryNote: `${row.inquiry.productInterest} · Qty ${row.inquiry.quantity} ${row.inquiry.unit} · Timeline: ${row.inquiry.expectedTimeline}`,
      updatedAt: new Date(),
    })
    .where(eq(leads.id, row.inquiry.leadId));

  return breakdown;
}

apiRouter.get(
  '/rep/dashboard',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      if (!repId) {
        res.status(403).json({ error: 'Representative profile not configured.' });
        return;
      }

      const activeAssignments = await db
        .select({
          assignmentId: assignments.id,
          assignedAt: assignments.assignedAt,
          assignmentMethod: assignments.assignmentMethod,
          assignmentNotes: assignments.notes,
          emailDeliveryStatus: assignments.emailDeliveryStatus,
          leadId: leads.id,
          territory: leads.territory,
          therapeuticArea: leads.therapeuticArea,
          qualificationScore: leads.qualificationScore,
          scoreCategory: leads.scoreCategory,
          scoreSource: leads.scoreSource,
          isScoreProvisional: leads.isScoreProvisional,
          businessPotentialStatus: leads.businessPotentialStatus,
          estimatedOrderValue: leads.estimatedOrderValue,
          estimatedGrossProfit: leads.estimatedGrossProfit,
          scoreBreakdownJson: leads.scoreBreakdownJson,
          opportunityStage: leads.opportunityStage,
          duplicateFlag: leads.duplicateFlag,
          summaryNote: leads.summaryNote,
          orgId: organisations.id,
          orgName: organisations.name,
          orgType: organisations.orgType,
          orgEmail: organisations.contactEmail,
          orgPhone: organisations.phone,
          contactName: users.fullName,
        })
        .from(assignments)
        .innerJoin(leads, eq(assignments.leadId, leads.id))
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .innerJoin(users, eq(leads.primaryContactUserId, users.id))
        .where(
          and(
            eq(assignments.representativeId, repId),
            eq(assignments.status, 'active')
          )
        )
        .orderBy(desc(assignments.assignedAt));

      const assignedLeadIds = activeAssignments.map((a) => a.leadId);

      const repInquiries =
        assignedLeadIds.length > 0
          ? await db
              .select()
              .from(inquiries)
              .where(inArray(inquiries.leadId, assignedLeadIds))
              .orderBy(desc(inquiries.createdAt))
          : [];

      const inquiryByLeadId = new Map<number, typeof repInquiries[number]>();
      for (const inq of repInquiries) {
        if (!inquiryByLeadId.has(inq.leadId)) {
          inquiryByLeadId.set(inq.leadId, inq);
        }
      }

      const catalogProducts = await db
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          formulation: products.formulation,
          category: products.category,
          therapeuticArea: products.therapeuticArea,
          unitOfMeasure: products.unitOfMeasure,
          regulatoryClass: products.regulatoryClass,
          availableStockQuantity: products.availableStockQuantity,
          verifiedSellingPrice: products.verifiedSellingPrice,
          pricingSource: products.pricingSource,
          erpStatus: products.erpStatus,
          isDemoData: products.isDemoData,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(desc(products.updatedAt), asc(products.id));

      const enrichedAssignedLeads = activeAssignments.map((a) => {
        const primaryInq = inquiryByLeadId.get(a.leadId);
        const catalogMatch = primaryInq
          ? matchCatalogProduct(
              {
                productId: primaryInq.productId,
                requestedSku: primaryInq.requestedSku,
                productInterest: primaryInq.productInterest,
                productCategory: primaryInq.productCategory,
                therapeuticArea: primaryInq.therapeuticArea,
                businessRequirements: primaryInq.businessRequirements,
                quantity: primaryInq.quantity,
              },
              catalogProducts
            )
          : null;
        return {
          assignmentId: a.assignmentId,
          assignedAt: a.assignedAt,
          assignmentMethod: a.assignmentMethod,
          assignmentNotes: a.assignmentNotes,
          emailDeliveryStatus: a.emailDeliveryStatus,
          leadId: a.leadId,
          territory: a.territory,
          therapeuticArea: a.therapeuticArea,
          qualificationScore: a.qualificationScore,
          scoreCategory: a.scoreCategory,
          scoreSource: a.scoreSource,
          isScoreProvisional: a.isScoreProvisional,
          businessPotentialStatus: a.businessPotentialStatus,
          estimatedOrderValue: a.estimatedOrderValue,
          estimatedGrossProfit: a.estimatedGrossProfit,
          scoreBreakdown: parseBreakdownJson(a.scoreBreakdownJson),
          opportunityStage: a.opportunityStage,
          duplicateFlag: a.duplicateFlag,
          summaryNote: a.summaryNote,
          orgId: a.orgId,
          orgName: a.orgName,
          orgType: a.orgType,
          orgEmail: a.orgEmail,
          orgPhone: a.orgPhone,
          contactName: a.contactName,
          inquiryId: primaryInq?.id ?? null,
          referenceCode: primaryInq?.referenceCode ?? null,
          requestedSku: primaryInq?.requestedSku ?? null,
          productInterest: primaryInq?.productInterest ?? null,
          quantity: primaryInq?.quantity ?? null,
          unit: primaryInq?.unit ?? null,
          expectedTimeline: primaryInq?.expectedTimeline ?? null,
          catalogMatch,
          recommendedNextAction: computeRecommendedNextAction({
            scoreCategory: a.scoreCategory,
            isScoreProvisional: a.isScoreProvisional,
            opportunityStage: a.opportunityStage,
            duplicateFlag: a.duplicateFlag,
            expectedTimeline: primaryInq?.expectedTimeline,
          }),
        };
      });

      const repFollowUps = await db
        .select()
        .from(followUps)
        .where(eq(followUps.representativeId, repId))
        .orderBy(desc(followUps.createdAt));

      const repStockEnquiriesRaw = await db
        .select()
        .from(stockEnquiries)
        .where(eq(stockEnquiries.representativeId, repId))
        .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id));

      const reviewerUserIds = Array.from(
        new Set(
          repStockEnquiriesRaw
            .map((se) => se.reviewedByUserId)
            .filter((uid): uid is number => typeof uid === 'number' && uid > 0)
        )
      );
      const reviewerUsers =
        reviewerUserIds.length > 0
          ? await db
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, reviewerUserIds))
          : [];
      const reviewerNameById = new Map(reviewerUsers.map((u) => [u.id, u.fullName]));
      const assignmentByLeadId = new Map(activeAssignments.map((a) => [a.leadId, a]));
      const inquiryById = new Map(repInquiries.map((inq) => [inq.id, inq]));
      const productById = new Map(catalogProducts.map((p) => [p.id, p]));

      const repStockEnquiries = repStockEnquiriesRaw.map((se) => {
        const linkedInq =
          (se.inquiryId ? inquiryById.get(se.inquiryId) : null) ??
          inquiryByLeadId.get(se.leadId) ??
          null;
        const linkedProd =
          (se.productId ? productById.get(se.productId) : null) ??
          (linkedInq?.productId ? productById.get(linkedInq.productId) : null) ??
          null;
        const assignedLead = assignmentByLeadId.get(se.leadId);
        return {
          ...se,
          inquiryId: se.inquiryId ?? linkedInq?.id ?? null,
          referenceCode: linkedInq?.referenceCode ?? null,
          orgName: assignedLead?.orgName ?? null,
          sku: linkedProd?.sku ?? linkedInq?.requestedSku ?? null,
          unitOfMeasure: linkedProd?.unitOfMeasure ?? linkedInq?.unit ?? null,
          demoStockAvailable: linkedProd?.availableStockQuantity ?? null,
          demoUnitSellingPrice: linkedProd?.verifiedSellingPrice ?? null,
          reviewedByName: se.reviewedByUserId
            ? reviewerNameById.get(se.reviewedByUserId) ?? null
            : null,
        };
      });

      const repQuotations = await db
        .select()
        .from(quotations)
        .where(eq(quotations.representativeId, repId))
        .orderBy(desc(quotations.createdAt));

      res.json({
        assignedLeads: enrichedAssignedLeads,
        inquiries: repInquiries.map((inq) => ({
          ...inq,
          scoreBreakdown: parseBreakdownJson(inq.scoreBreakdownJson),
        })),
        followUps: repFollowUps,
        stockEnquiries: repStockEnquiries,
        quotations: repQuotations,
      });
    } catch (err) {
      console.error('Rep dashboard error:', err);
      res.status(500).json({ error: 'Failed to load sales representative dashboard.' });
    }
  }
);

// Single assigned lead lookup (enforces strict ownership check — blocks accessing another rep's lead)
apiRouter.get(
  '/rep/leads/:id',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const leadId = Number(req.params.id);
      const repId = req.authUser!.representativeId;
      if (!repId || !Number.isInteger(leadId) || leadId <= 0) {
        res.status(400).json({ error: 'Invalid lead ID.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only view leads assigned to you.' });
        return;
      }

      const leadRows = await db
        .select({
          id: leads.id,
          territory: leads.territory,
          therapeuticArea: leads.therapeuticArea,
          qualificationScore: leads.qualificationScore,
          scoreCategory: leads.scoreCategory,
          isScoreProvisional: leads.isScoreProvisional,
          businessPotentialStatus: leads.businessPotentialStatus,
          estimatedOrderValue: leads.estimatedOrderValue,
          estimatedGrossProfit: leads.estimatedGrossProfit,
          scoreBreakdownJson: leads.scoreBreakdownJson,
          opportunityStage: leads.opportunityStage,
          orgName: organisations.name,
        })
        .from(leads)
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .where(eq(leads.id, leadId));

      const lead = leadRows[0];
      if (!lead) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }

      const leadInquiries = await db
        .select()
        .from(inquiries)
        .where(eq(inquiries.leadId, leadId))
        .orderBy(desc(inquiries.createdAt));

      res.json({
        lead: {
          ...lead,
          scoreBreakdown: parseBreakdownJson(lead.scoreBreakdownJson),
        },
        inquiries: leadInquiries,
      });
    } catch (err) {
      console.error('Get rep lead error:', err);
      res.status(500).json({ error: 'Failed to load assigned lead details.' });
    }
  }
);

apiRouter.patch(
  '/rep/inquiries/:id/quantity',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const inquiryId = Number(req.params.id);
      const repId = req.authUser!.representativeId;
      const quantity = Number(req.body?.quantity);
      if (!repId || !Number.isInteger(inquiryId) || !Number.isFinite(quantity) || quantity <= 0) {
        res.status(400).json({ error: 'Valid inquiry ID and positive quantity are required.' });
        return;
      }

      const inqRows = await db.select().from(inquiries).where(eq(inquiries.id, inquiryId));
      const inq = inqRows[0];
      if (!inq) {
        res.status(404).json({ error: 'Inquiry not found.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(inq.leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only update inquiries for leads assigned to you.' });
        return;
      }

      await db
        .update(inquiries)
        .set({ quantity: Math.round(quantity) })
        .where(eq(inquiries.id, inquiryId));

      const breakdown = await recalculateInquiryAndLeadScore(inquiryId);
      res.json({ inquiryId, quantity: Math.round(quantity), scoreBreakdown: breakdown });
    } catch (err) {
      console.error('Rep update inquiry quantity error:', err);
      res.status(500).json({ error: 'Failed to update inquiry quantity.' });
    }
  }
);

apiRouter.post(
  '/rep/inquiries/:id/confirm-catalog-match',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const inquiryId = Number(req.params.id);
      const productId = Number(req.body?.productId);
      const repId = req.authUser!.representativeId;
      if (!repId || !Number.isInteger(inquiryId) || !Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ error: 'Valid inquiry ID and catalog product ID are required.' });
        return;
      }

      const inqRows = await db.select().from(inquiries).where(eq(inquiries.id, inquiryId));
      const inq = inqRows[0];
      if (!inq) {
        res.status(404).json({ error: 'Inquiry not found.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(inq.leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only confirm catalog matches for assigned leads.' });
        return;
      }

      const prodRows = await db
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.isActive, true)));
      const matchedProduct = prodRows[0];
      if (!matchedProduct) {
        res.status(404).json({ error: 'Selected catalog product not found.' });
        return;
      }

      await db
        .update(inquiries)
        .set({
          productId: matchedProduct.id,
          requestedSku: matchedProduct.sku,
        })
        .where(eq(inquiries.id, inquiryId));

      const scoreBreakdown = await recalculateInquiryAndLeadScore(inquiryId);
      res.json({
        inquiryId,
        matchedProductId: matchedProduct.id,
        matchedSku: matchedProduct.sku,
        scoreBreakdown,
      });
    } catch (err) {
      console.error('Confirm catalog match error:', err);
      res.status(500).json({ error: 'Failed to confirm catalog match.' });
    }
  }
);

function deriveUrgencyFromInquiry(
  purchaseIntent: string,
  expectedTimeline: string
): 'standard' | 'priority' | 'urgent' {
  const intent = (purchaseIntent || '').trim().toLowerCase();
  const timeline = (expectedTimeline || '').trim().toLowerCase();

  if (
    intent === 'urgent_procurement' ||
    timeline.includes('14 days') ||
    timeline.includes('7 days') ||
    timeline.includes('immediate') ||
    timeline.includes('urgent') ||
    timeline.includes('asap')
  ) {
    return 'urgent';
  }
  if (
    intent === 'budget_approved' ||
    intent === 'annual_contract' ||
    timeline.includes('30 days')
  ) {
    return 'priority';
  }
  return 'standard';
}

// Fetch a saved inquiry by inquiry ID with automatic SKU/name+formulation catalog match & demo stock/pricing
apiRouter.get(
  '/rep/inquiries/:id/stock-pricing',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      const inquiryId = Number(req.params.id);
      if (!repId || !Number.isInteger(inquiryId) || inquiryId <= 0) {
        res.status(400).json({ error: 'Valid inquiry ID is required.' });
        return;
      }

      const rows = await db
        .select({
          inquiry: inquiries,
          orgName: organisations.name,
        })
        .from(inquiries)
        .innerJoin(organisations, eq(inquiries.organisationId, organisations.id))
        .where(eq(inquiries.id, inquiryId));

      const row = rows[0];
      if (!row) {
        res.status(404).json({ error: 'Inquiry not found.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(row.inquiry.leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only access inquiries for leads assigned to you.' });
        return;
      }

      const catalogProducts = await db
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          formulation: products.formulation,
          category: products.category,
          therapeuticArea: products.therapeuticArea,
          unitOfMeasure: products.unitOfMeasure,
          regulatoryClass: products.regulatoryClass,
          availableStockQuantity: products.availableStockQuantity,
          verifiedSellingPrice: products.verifiedSellingPrice,
          pricingSource: products.pricingSource,
          erpStatus: products.erpStatus,
          isDemoData: products.isDemoData,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(desc(products.updatedAt), asc(products.id));

      const inq = row.inquiry;
      const catalogMatch = matchCatalogProduct(
        {
          productId: inq.productId,
          requestedSku: inq.requestedSku,
          productInterest: inq.productInterest,
          productCategory: inq.productCategory,
          therapeuticArea: inq.therapeuticArea,
          businessRequirements: inq.businessRequirements,
          quantity: inq.quantity,
        },
        catalogProducts
      );

      const confirmedProd =
        catalogMatch.status === 'sku_matched' ? catalogMatch.product : null;
      const urgency = deriveUrgencyFromInquiry(inq.purchaseIntent, inq.expectedTimeline);

      // Load the latest Stock & Pricing Verification request for this saved inquiry
      let verificationRows = await db
        .select()
        .from(stockEnquiries)
        .where(eq(stockEnquiries.inquiryId, inq.id))
        .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id))
        .limit(1);

      if (!verificationRows[0]) {
        verificationRows = await db
          .select()
          .from(stockEnquiries)
          .where(and(eq(stockEnquiries.leadId, inq.leadId), isNull(stockEnquiries.inquiryId)))
          .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id))
          .limit(1);
      }

      const rawVerification = verificationRows[0] ?? null;
      let latestVerification = null;
      if (rawVerification) {
        let reviewedByName: string | null = null;
        if (rawVerification.reviewedByUserId) {
          const revRows = await db
            .select({ fullName: users.fullName })
            .from(users)
            .where(eq(users.id, rawVerification.reviewedByUserId));
          reviewedByName = revRows[0]?.fullName ?? null;
        }
        const verProd =
          catalogProducts.find((p) => p.id === (rawVerification.productId ?? confirmedProd?.id)) ??
          confirmedProd ??
          null;
        latestVerification = {
          ...rawVerification,
          inquiryId: rawVerification.inquiryId ?? inq.id,
          referenceCode: inq.referenceCode,
          orgName: row.orgName,
          sku: verProd?.sku ?? inq.requestedSku ?? null,
          unitOfMeasure: verProd?.unitOfMeasure ?? inq.unit,
          demoStockAvailable: verProd?.availableStockQuantity ?? null,
          demoUnitSellingPrice: verProd?.verifiedSellingPrice ?? null,
          reviewedByName,
        };
      }

      const canProceedToQuotation = Boolean(
        latestVerification && latestVerification.verificationStatus === 'verified'
      );

      res.json({
        inquiry: {
          id: inq.id,
          referenceCode: inq.referenceCode,
          leadId: inq.leadId,
          orgId: inq.organisationId,
          orgName: row.orgName,
          productId: confirmedProd ? confirmedProd.id : inq.productId,
          requestedSku: confirmedProd ? confirmedProd.sku : inq.requestedSku,
          productName: confirmedProd ? confirmedProd.name : inq.productInterest,
          inquiryProductInterest: inq.productInterest,
          formulation: confirmedProd ? confirmedProd.formulation : null,
          productCategory: confirmedProd ? confirmedProd.category : inq.productCategory,
          therapeuticArea: inq.therapeuticArea,
          requestedQuantity: inq.quantity,
          unitOfMeasure: confirmedProd ? confirmedProd.unitOfMeasure : inq.unit,
          deliveryTerritory: inq.territory,
          urgency,
          purchaseIntent: inq.purchaseIntent,
          expectedTimeline: inq.expectedTimeline,
          businessRequirements: inq.businessRequirements,
          status: inq.status,
        },
        catalogMatch,
        latestVerification,
        canProceedToQuotation,
      });
    } catch (err) {
      console.error('Fetch inquiry stock-pricing error:', err);
      res.status(500).json({ error: 'Failed to retrieve saved inquiry stock and pricing details.' });
    }
  }
);

apiRouter.patch(
  '/rep/leads/:id/stage',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const leadId = Number(req.params.id);
      const repId = req.authUser!.representativeId;
      const stage = cleanText(req.body?.opportunityStage, 40);
      const summaryNote = cleanText(req.body?.summaryNote, 600);

      if (!repId || !Number.isInteger(leadId) || !ALLOWED_STAGES.has(stage)) {
        res.status(400).json({ error: 'Invalid lead or opportunity stage.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only update leads assigned to you.' });
        return;
      }

      const updated = await db
        .update(leads)
        .set({
          opportunityStage: stage,
          ...(summaryNote ? { summaryNote } : {}),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, leadId))
        .returning();

      res.json({ lead: updated[0] });
    } catch (err) {
      console.error('Update lead stage error:', err);
      res.status(500).json({ error: 'Failed to update opportunity stage.' });
    }
  }
);

apiRouter.post(
  '/rep/follow-ups',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      const leadId = Number(req.body?.leadId);
      const title = cleanText(req.body?.title, 180);
      const dueDate = cleanText(req.body?.dueDate, 30);
      const priority = ['low', 'medium', 'high'].includes(req.body?.priority)
        ? req.body.priority
        : 'medium';
      const notes = cleanText(req.body?.notes, 500);

      if (!repId || !Number.isInteger(leadId) || !title || !dueDate) {
        res.status(400).json({ error: 'Lead, task title, and due date are required.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only create tasks for assigned leads.' });
        return;
      }

      const inserted = await db
        .insert(followUps)
        .values({
          leadId,
          representativeId: repId,
          title,
          dueDate,
          priority,
          status: 'pending',
          notes,
        })
        .returning();

      res.status(201).json({ followUp: inserted[0] });
    } catch (err) {
      console.error('Create follow-up error:', err);
      res.status(500).json({ error: 'Failed to create follow-up task.' });
    }
  }
);

apiRouter.patch(
  '/rep/follow-ups/:id',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      const id = Number(req.params.id);
      const status = cleanText(req.body?.status, 30);
      if (!repId || !Number.isInteger(id) || !['pending', 'completed', 'rescheduled'].includes(status)) {
        res.status(400).json({ error: 'Invalid follow-up status update.' });
        return;
      }

      const updated = await db
        .update(followUps)
        .set({ status })
        .where(and(eq(followUps.id, id), eq(followUps.representativeId, repId)))
        .returning();

      if (!updated[0]) {
        res.status(404).json({ error: 'Follow-up task not found for your account.' });
        return;
      }
      res.json({ followUp: updated[0] });
    } catch (err) {
      console.error('Update follow-up error:', err);
      res.status(500).json({ error: 'Failed to update follow-up task.' });
    }
  }
);

apiRouter.post(
  '/rep/stock-enquiries',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      const inquiryId = parseOptionalPositiveInt(req.body?.inquiryId);
      let leadId = Number(req.body?.leadId);
      let productName = cleanText(req.body?.productName, 160);
      let requestedQuantity = Number(req.body?.requestedQuantity);
      let deliveryTerritory = cleanText(req.body?.deliveryTerritory, 120);
      let urgency = ['standard', 'priority', 'urgent'].includes(req.body?.urgency)
        ? req.body.urgency
        : '';
      const notes = cleanText(req.body?.notes, 500);
      let productId = parseOptionalPositiveInt(req.body?.productId);

      if (!repId) {
        res.status(403).json({ error: 'Representative profile not configured.' });
        return;
      }

      // If inquiryId is provided, hydrate directly from the saved PostgreSQL inquiry
      if (inquiryId !== null) {
        const inqRows = await db.select().from(inquiries).where(eq(inquiries.id, inquiryId));
        const savedInq = inqRows[0];
        if (!savedInq) {
          res.status(404).json({ error: 'Saved inquiry not found.' });
          return;
        }
        leadId = savedInq.leadId;

        const ownsInquiry = await verifyRepLeadOwnership(leadId, repId);
        if (!ownsInquiry) {
          res.status(403).json({ error: 'You may only submit stock enquiries for assigned leads.' });
          return;
        }

        const catalogProducts = await db
          .select({
            id: products.id,
            sku: products.sku,
            name: products.name,
            formulation: products.formulation,
            category: products.category,
            therapeuticArea: products.therapeuticArea,
            unitOfMeasure: products.unitOfMeasure,
            regulatoryClass: products.regulatoryClass,
            availableStockQuantity: products.availableStockQuantity,
            verifiedSellingPrice: products.verifiedSellingPrice,
            pricingSource: products.pricingSource,
            erpStatus: products.erpStatus,
            isDemoData: products.isDemoData,
            updatedAt: products.updatedAt,
          })
          .from(products)
          .where(eq(products.isActive, true));

        const match = matchCatalogProduct(
          {
            productId: savedInq.productId,
            requestedSku: savedInq.requestedSku,
            productInterest: savedInq.productInterest,
            productCategory: savedInq.productCategory,
            therapeuticArea: savedInq.therapeuticArea,
            businessRequirements: savedInq.businessRequirements,
            quantity: savedInq.quantity,
          },
          catalogProducts
        );

        const matchedProd = match.status === 'sku_matched' ? match.product : null;
        productId = productId ?? matchedProd?.id ?? savedInq.productId ?? null;
        productName = productName || matchedProd?.name || savedInq.productInterest;
        requestedQuantity =
          Number.isFinite(requestedQuantity) && requestedQuantity > 0
            ? requestedQuantity
            : savedInq.quantity;
        deliveryTerritory = deliveryTerritory || savedInq.territory;
        urgency = urgency || deriveUrgencyFromInquiry(savedInq.purchaseIntent, savedInq.expectedTimeline);
      } else {
        urgency = urgency || 'standard';
      }

      if (
        !Number.isInteger(leadId) ||
        leadId <= 0 ||
        !productName ||
        !Number.isFinite(requestedQuantity) ||
        requestedQuantity <= 0 ||
        !deliveryTerritory
      ) {
        res.status(400).json({ error: 'Valid lead, product, quantity, and territory are required.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only submit stock enquiries for assigned leads.' });
        return;
      }

      let resolvedInquiryId = inquiryId;
      let inquiryRefLabel = '';
      if (resolvedInquiryId === null) {
        const latestInqRows = await db
          .select({ id: inquiries.id, referenceCode: inquiries.referenceCode })
          .from(inquiries)
          .where(eq(inquiries.leadId, leadId))
          .orderBy(desc(inquiries.createdAt), desc(inquiries.id))
          .limit(1);
        if (latestInqRows[0]) {
          resolvedInquiryId = latestInqRows[0].id;
          inquiryRefLabel = latestInqRows[0].referenceCode;
        }
      } else {
        const refRows = await db
          .select({ referenceCode: inquiries.referenceCode })
          .from(inquiries)
          .where(eq(inquiries.id, resolvedInquiryId));
        inquiryRefLabel = refRows[0]?.referenceCode ?? '';
      }

      const inserted = await db
        .insert(stockEnquiries)
        .values({
          leadId,
          inquiryId: resolvedInquiryId,
          representativeId: repId,
          productId,
          productName,
          requestedQuantity: Math.round(requestedQuantity),
          deliveryTerritory,
          urgency,
          notes,
          erpStatus: 'pending_erp_integration',
          verificationStatus: 'pending',
        })
        .returning();

      const createdEnquiry = inserted[0];

      // Notify Commercial Managers that a new Stock & Pricing Verification request is pending review
      const orgRows = await db
        .select({ orgName: organisations.name })
        .from(leads)
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .where(eq(leads.id, leadId));
      const orgName = orgRows[0]?.orgName ?? `Lead #${leadId}`;

      const managerRoleRows = await db
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, 'manager'));
      if (managerRoleRows[0]) {
        const mgrUsers = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.roleId, managerRoleRows[0].id));
        for (const mgr of mgrUsers) {
          await db.insert(notifications).values({
            userId: mgr.id,
            title: `Stock & Pricing Verification Requested: ${orgName}`,
            message: `${req.authUser!.fullName} submitted a demo stock & pricing verification request for ${productName} (Qty ${Math.round(requestedQuantity)}${inquiryRefLabel ? `, ${inquiryRefLabel}` : ''}). Live ERP integration pending.`,
            category: 'stock_verification',
            relatedEntityType: 'stock_enquiry',
            relatedEntityId: createdEnquiry.id,
          });
        }
      }

      res.status(201).json({ stockEnquiry: createdEnquiry });
    } catch (err) {
      console.error('Create stock enquiry error:', err);
      res.status(500).json({ error: 'Failed to submit stock and pricing enquiry.' });
    }
  }
);

apiRouter.post(
  '/rep/quotations',
  requireAuth,
  requireRole('sales_rep'),
  async (req: AuthRequest, res) => {
    try {
      const repId = req.authUser!.representativeId;
      const leadId = Number(req.body?.leadId);
      let inquiryId = parseOptionalPositiveInt(req.body?.inquiryId);
      let productId = parseOptionalPositiveInt(req.body?.productId);
      let productSummary = cleanText(req.body?.productSummary, 220);
      let requestedQuantity = Number(req.body?.requestedQuantity);
      const proposedTerms = cleanText(req.body?.proposedTerms, 500);
      const justification = cleanText(req.body?.justification, 600);
      let catalogMatchType = ['sku_match', 'confirmed_suggestion', 'manual'].includes(
        req.body?.catalogMatchType
      )
        ? req.body.catalogMatchType
        : productId
        ? 'sku_match'
        : 'manual';

      if (!repId || !Number.isInteger(leadId) || leadId <= 0 || !proposedTerms || !justification) {
        res.status(400).json({ error: 'Lead, proposed commercial terms, and justification are required.' });
        return;
      }

      const owns = await verifyRepLeadOwnership(leadId, repId);
      if (!owns) {
        res.status(403).json({ error: 'You may only request quotations for assigned leads.' });
        return;
      }

      // Resolve and verify the original saved inquiry in PostgreSQL
      let linkedInquiry: typeof inquiries.$inferSelect | null = null;
      if (inquiryId !== null) {
        const inqRows = await db
          .select()
          .from(inquiries)
          .where(and(eq(inquiries.id, inquiryId), eq(inquiries.leadId, leadId)));
        if (!inqRows[0]) {
          res.status(400).json({ error: 'Selected inquiry does not belong to this assigned lead.' });
          return;
        }
        linkedInquiry = inqRows[0];
      } else {
        const latestInqRows = await db
          .select()
          .from(inquiries)
          .where(eq(inquiries.leadId, leadId))
          .orderBy(desc(inquiries.createdAt))
          .limit(1);
        if (latestInqRows[0]) {
          linkedInquiry = latestInqRows[0];
          inquiryId = linkedInquiry.id;
        }
      }

      if (linkedInquiry) {
        if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
          requestedQuantity = linkedInquiry.quantity;
        }
        if (productId === null && linkedInquiry.productId !== null) {
          productId = linkedInquiry.productId;
          catalogMatchType = 'sku_match';
        } else if (productId === null && linkedInquiry.requestedSku) {
          const skuMatchRows = await db
            .select({ id: products.id })
            .from(products)
            .where(and(eq(products.sku, linkedInquiry.requestedSku), eq(products.isActive, true)));
          if (skuMatchRows[0]) {
            productId = skuMatchRows[0].id;
            catalogMatchType = 'sku_match';
          }
        }
      }

      // Enforce manager Stock & Pricing Verification before allowing quotation request
      let latestStockVerRows =
        inquiryId !== null
          ? await db
              .select({
                id: stockEnquiries.id,
                verificationStatus: stockEnquiries.verificationStatus,
              })
              .from(stockEnquiries)
              .where(eq(stockEnquiries.inquiryId, inquiryId))
              .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id))
              .limit(1)
          : [];

      if (!latestStockVerRows[0]) {
        latestStockVerRows = await db
          .select({
            id: stockEnquiries.id,
            verificationStatus: stockEnquiries.verificationStatus,
          })
          .from(stockEnquiries)
          .where(
            inquiryId !== null
              ? and(eq(stockEnquiries.leadId, leadId), isNull(stockEnquiries.inquiryId))
              : eq(stockEnquiries.leadId, leadId)
          )
          .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id))
          .limit(1);
      }

      if (!latestStockVerRows[0] || latestStockVerRows[0].verificationStatus !== 'verified') {
        res.status(409).json({
          error:
            'Stock & pricing verification must be marked Verified by a Commercial Manager before submitting a quotation request.',
        });
        return;
      }

      const cleanQty = Math.round(requestedQuantity);
      if (!Number.isFinite(cleanQty) || cleanQty <= 0) {
        res.status(400).json({ error: 'A valid positive quantity is required.' });
        return;
      }

      let matchedUnitPrice: number | null = null;
      let estimatedOrderValue: number | null = null;
      let pricingStatus = 'pending_pricing';

      if (productId !== null) {
        const prodRows = await db
          .select()
          .from(products)
          .where(and(eq(products.id, productId), eq(products.isActive, true)));
        const prod = prodRows[0];
        if (!prod) {
          res.status(400).json({ error: 'Matched catalog product could not be found.' });
          return;
        }
        if (!productSummary) {
          productSummary = `${prod.sku} — ${prod.name} (${prod.formulation})`;
        }
        if (
          typeof prod.verifiedSellingPrice === 'number' &&
          Number.isFinite(prod.verifiedSellingPrice) &&
          prod.verifiedSellingPrice > 0
        ) {
          matchedUnitPrice = prod.verifiedSellingPrice;
          estimatedOrderValue = Math.round(prod.verifiedSellingPrice * cleanQty * 100) / 100;
          pricingStatus = 'demo_catalog_matched';
        }
      }

      if (!productSummary && linkedInquiry) {
        productSummary = linkedInquiry.productInterest;
      }
      if (!productSummary) {
        res.status(400).json({ error: 'Product summary is required.' });
        return;
      }

      const quotationNumber = `QT-${new Date().getFullYear()}-${String(
        Math.floor(400 + Math.random() * 599)
      )}-${leadId}`;

      const inserted = await db
        .insert(quotations)
        .values({
          quotationNumber,
          leadId,
          inquiryId,
          productId,
          representativeId: repId,
          productSummary,
          requestedQuantity: cleanQty,
          matchedUnitPrice,
          estimatedOrderValue,
          catalogMatchType,
          proposedTerms,
          pricingStatus,
          justification,
          status: 'pending_approval',
        })
        .returning();

      const quote = inserted[0];

      // Notify managers
      const managerRoleRows = await db
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, 'manager'));
      if (managerRoleRows[0]) {
        const mgrUsers = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.roleId, managerRoleRows[0].id));
        for (const mgr of mgrUsers) {
          await db.insert(notifications).values({
            userId: mgr.id,
            title: `Quotation Request ${quote.quotationNumber}`,
            message: `${req.authUser!.fullName} submitted quotation request for ${productSummary}.`,
            category: 'quotation',
            relatedEntityType: 'quotation',
            relatedEntityId: quote.id,
          });
        }
      }

      res.status(201).json({ quotation: quote });
    } catch (err) {
      console.error('Create quotation request error:', err);
      res.status(500).json({ error: 'Failed to submit quotation request.' });
    }
  }
);

// ==================== MANAGER DASHBOARD ROUTES ====================

apiRouter.get(
  '/manager/overview',
  requireAuth,
  requireRole('manager'),
  async (_req, res) => {
    try {
      await ensureDatabaseSeeded();

      const allLeads = await db
        .select({
          id: leads.id,
          territory: leads.territory,
          therapeuticArea: leads.therapeuticArea,
          qualificationScore: leads.qualificationScore,
          scoreCategory: leads.scoreCategory,
          scoreSource: leads.scoreSource,
          isScoreProvisional: leads.isScoreProvisional,
          businessPotentialStatus: leads.businessPotentialStatus,
          estimatedOrderValue: leads.estimatedOrderValue,
          estimatedGrossProfit: leads.estimatedGrossProfit,
          scoreBreakdownJson: leads.scoreBreakdownJson,
          opportunityStage: leads.opportunityStage,
          duplicateFlag: leads.duplicateFlag,
          duplicateOfLeadId: leads.duplicateOfLeadId,
          duplicateReason: leads.duplicateReason,
          assignmentReason: leads.assignmentReason,
          summaryNote: leads.summaryNote,
          createdAt: leads.createdAt,
          orgId: organisations.id,
          orgName: organisations.name,
          orgType: organisations.orgType,
          contactName: users.fullName,
          contactEmail: users.email,
        })
        .from(leads)
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .innerJoin(users, eq(leads.primaryContactUserId, users.id))
        .orderBy(desc(leads.createdAt));

      const allInquiries = await db
        .select()
        .from(inquiries)
        .orderBy(desc(inquiries.createdAt));
      const inquiryByLead = new Map<number, typeof allInquiries[number]>();
      for (const inq of allInquiries) {
        if (!inquiryByLead.has(inq.leadId)) {
          inquiryByLead.set(inq.leadId, inq);
        }
      }

      const allAssignmentRecords = await db
        .select({
          id: assignments.id,
          leadId: assignments.leadId,
          representativeId: assignments.representativeId,
          assignmentMethod: assignments.assignmentMethod,
          status: assignments.status,
          emailDeliveryStatus: assignments.emailDeliveryStatus,
          notes: assignments.notes,
          assignedAt: assignments.assignedAt,
          repName: users.fullName,
        })
        .from(assignments)
        .innerJoin(representatives, eq(assignments.representativeId, representatives.id))
        .innerJoin(users, eq(representatives.userId, users.id))
        .orderBy(desc(assignments.assignedAt), desc(assignments.id));

      const activeAssignments = allAssignmentRecords.filter((a) => a.status === 'active');
      const assignmentByLead = new Map(activeAssignments.map((a) => [a.leadId, a]));

      const assignmentHistoryByLead = new Map<number, typeof allAssignmentRecords>();
      for (const rec of allAssignmentRecords) {
        const list = assignmentHistoryByLead.get(rec.leadId) ?? [];
        list.push(rec);
        assignmentHistoryByLead.set(rec.leadId, list);
      }

      const enrichedLeads = allLeads.map((l) => {
        const assigned = assignmentByLead.get(l.id);
        const primaryInq = inquiryByLead.get(l.id);
        return {
          id: l.id,
          territory: l.territory,
          therapeuticArea: l.therapeuticArea,
          qualificationScore: l.qualificationScore,
          scoreCategory: l.scoreCategory,
          scoreSource: l.scoreSource,
          isScoreProvisional: l.isScoreProvisional,
          businessPotentialStatus: l.businessPotentialStatus,
          estimatedOrderValue: l.estimatedOrderValue,
          estimatedGrossProfit: l.estimatedGrossProfit,
          scoreBreakdown: parseBreakdownJson(l.scoreBreakdownJson),
          opportunityStage: l.opportunityStage,
          duplicateFlag: l.duplicateFlag,
          duplicateOfLeadId: l.duplicateOfLeadId,
          duplicateReason: l.duplicateReason,
          assignmentReason: l.assignmentReason,
          summaryNote: l.summaryNote,
          createdAt: l.createdAt,
          orgId: l.orgId,
          orgName: l.orgName,
          orgType: l.orgType,
          contactName: l.contactName,
          contactEmail: l.contactEmail,
          assignedRepId: assigned?.representativeId ?? null,
          assignedRepName: assigned?.repName ?? null,
          assignmentMethod: assigned?.assignmentMethod ?? null,
          assignedAt: assigned?.assignedAt ?? null,
          emailDeliveryStatus: assigned?.emailDeliveryStatus ?? null,
          assignmentHistory: assignmentHistoryByLead.get(l.id) ?? [],
          inquiryId: primaryInq?.id ?? null,
          referenceCode: primaryInq?.referenceCode ?? null,
          productId: primaryInq?.productId ?? null,
          productInterest: primaryInq?.productInterest ?? null,
          quantity: primaryInq?.quantity ?? null,
          unit: primaryInq?.unit ?? null,
          expectedTimeline: primaryInq?.expectedTimeline ?? null,
          purchaseIntent: primaryInq?.purchaseIntent ?? null,
        };
      });

      const repsList = await db
        .select({
          id: representatives.id,
          userId: representatives.userId,
          fullName: users.fullName,
          email: users.email,
          territory: representatives.territory,
          therapeuticExpertise: representatives.therapeuticExpertise,
          maxCapacity: representatives.maxCapacity,
          availabilityStatus: representatives.availabilityStatus,
        })
        .from(representatives)
        .innerJoin(users, eq(representatives.userId, users.id));

      const workloadMap = new Map<number, number>();
      for (const a of activeAssignments) {
        workloadMap.set(a.representativeId, (workloadMap.get(a.representativeId) ?? 0) + 1);
      }

      const enrichedReps = repsList.map((r) => ({
        ...r,
        activeLeadCount: workloadMap.get(r.id) ?? 0,
      }));

      const allQuotations = await db
        .select({
          id: quotations.id,
          quotationNumber: quotations.quotationNumber,
          leadId: quotations.leadId,
          inquiryId: quotations.inquiryId,
          productId: quotations.productId,
          representativeId: quotations.representativeId,
          productSummary: quotations.productSummary,
          requestedQuantity: quotations.requestedQuantity,
          matchedUnitPrice: quotations.matchedUnitPrice,
          estimatedOrderValue: quotations.estimatedOrderValue,
          catalogMatchType: quotations.catalogMatchType,
          proposedTerms: quotations.proposedTerms,
          pricingStatus: quotations.pricingStatus,
          justification: quotations.justification,
          status: quotations.status,
          managerNotes: quotations.managerNotes,
          createdAt: quotations.createdAt,
          updatedAt: quotations.updatedAt,
          orgName: organisations.name,
          territory: leads.territory,
          repName: users.fullName,
        })
        .from(quotations)
        .innerJoin(leads, eq(quotations.leadId, leads.id))
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .innerJoin(representatives, eq(quotations.representativeId, representatives.id))
        .innerJoin(users, eq(representatives.userId, users.id))
        .orderBy(desc(quotations.createdAt));

      const approvalHistory = await db
        .select({
          id: approvals.id,
          quotationId: approvals.quotationId,
          decision: approvals.decision,
          comments: approvals.comments,
          decidedAt: approvals.decidedAt,
          reviewerName: users.fullName,
        })
        .from(approvals)
        .innerJoin(users, eq(approvals.reviewerUserId, users.id))
        .orderBy(desc(approvals.decidedAt));

      const allProducts = await db
        .select()
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(desc(products.updatedAt), asc(products.id));

      const rawStockVerifications = await db
        .select({
          id: stockEnquiries.id,
          leadId: stockEnquiries.leadId,
          inquiryId: stockEnquiries.inquiryId,
          representativeId: stockEnquiries.representativeId,
          productId: stockEnquiries.productId,
          productName: stockEnquiries.productName,
          requestedQuantity: stockEnquiries.requestedQuantity,
          deliveryTerritory: stockEnquiries.deliveryTerritory,
          urgency: stockEnquiries.urgency,
          notes: stockEnquiries.notes,
          erpStatus: stockEnquiries.erpStatus,
          verificationStatus: stockEnquiries.verificationStatus,
          responseNotes: stockEnquiries.responseNotes,
          reviewedByUserId: stockEnquiries.reviewedByUserId,
          reviewedAt: stockEnquiries.reviewedAt,
          createdAt: stockEnquiries.createdAt,
          orgName: organisations.name,
          repName: users.fullName,
        })
        .from(stockEnquiries)
        .innerJoin(leads, eq(stockEnquiries.leadId, leads.id))
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .innerJoin(representatives, eq(stockEnquiries.representativeId, representatives.id))
        .innerJoin(users, eq(representatives.userId, users.id))
        .orderBy(desc(stockEnquiries.createdAt), desc(stockEnquiries.id));

      const inquiryByIdMap = new Map(allInquiries.map((inq) => [inq.id, inq]));
      const productByIdMap = new Map(allProducts.map((p) => [p.id, p]));
      const verifierUserIds = Array.from(
        new Set(
          rawStockVerifications
            .map((v) => v.reviewedByUserId)
            .filter((uid): uid is number => typeof uid === 'number' && uid > 0)
        )
      );
      const verifierUsers =
        verifierUserIds.length > 0
          ? await db
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, verifierUserIds))
          : [];
      const verifierNameById = new Map(verifierUsers.map((u) => [u.id, u.fullName]));

      const stockVerifications = rawStockVerifications.map((se) => {
        const linkedInq =
          (se.inquiryId ? inquiryByIdMap.get(se.inquiryId) : null) ??
          inquiryByLead.get(se.leadId) ??
          null;
        const linkedProd =
          (se.productId ? productByIdMap.get(se.productId) : null) ??
          (linkedInq?.productId ? productByIdMap.get(linkedInq.productId) : null) ??
          null;
        const demoStockAvailable = linkedProd?.availableStockQuantity ?? null;
        const demoUnitSellingPrice = linkedProd?.verifiedSellingPrice ?? null;
        const estimatedOrderValue =
          demoUnitSellingPrice !== null && Number.isFinite(demoUnitSellingPrice)
            ? Math.round(demoUnitSellingPrice * se.requestedQuantity * 100) / 100
            : null;
        return {
          ...se,
          inquiryId: se.inquiryId ?? linkedInq?.id ?? null,
          referenceCode: linkedInq?.referenceCode ?? null,
          sku: linkedProd?.sku ?? linkedInq?.requestedSku ?? null,
          formulation: linkedProd?.formulation ?? null,
          unitOfMeasure: linkedProd?.unitOfMeasure ?? linkedInq?.unit ?? null,
          demoStockAvailable,
          demoUnitSellingPrice,
          estimatedOrderValue,
          reviewedByName: se.reviewedByUserId
            ? verifierNameById.get(se.reviewedByUserId) ?? null
            : null,
        };
      });

      const stageCounts: Record<string, number> = {
        new_inquiry: 0,
        qualified: 0,
        proposal_review: 0,
        negotiation: 0,
        closed_won: 0,
        closed_lost: 0,
      };
      for (const l of allLeads) {
        stageCounts[l.opportunityStage] = (stageCounts[l.opportunityStage] ?? 0) + 1;
      }

      const scoreCategoryCounts = {
        Hot: enrichedLeads.filter((l) => l.scoreCategory === 'Hot').length,
        Warm: enrichedLeads.filter((l) => l.scoreCategory === 'Warm').length,
        Cold: enrichedLeads.filter((l) => l.scoreCategory === 'Cold').length,
        Provisional: enrichedLeads.filter((l) => l.isScoreProvisional).length,
      };

      const pendingStockVerifications = stockVerifications.filter(
        (v) => v.verificationStatus === 'pending' || v.verificationStatus === 'clarification_requested'
      ).length;

      const emergencyReassignment = await buildEmergencyReassignmentOverview();

      res.json({
        leads: enrichedLeads,
        representatives: enrichedReps,
        products: allProducts,
        stockVerifications,
        emergencyReassignment,
        quotations: allQuotations,
        approvals: approvalHistory,
        scoringConfig: SCORING_CONFIG,
        emailServiceConfigured: getAssignmentEmailDeliveryStatus() !== 'email_not_configured',
        analytics: {
          totalLeads: allLeads.length,
          unassignedLeads: enrichedLeads.filter((l) => !l.assignedRepId).length,
          duplicateAlerts: enrichedLeads.filter((l) => l.duplicateFlag).length,
          pendingQuotations: allQuotations.filter((q) => q.status === 'pending_approval').length,
          pendingStockVerifications,
          onLeaveRepsCount: emergencyReassignment.summary.onLeaveRepCount,
          emergencyAffectedLeadsCount: emergencyReassignment.summary.awaitingReassignmentCount,
          stageCounts,
          scoreCategoryCounts,
        },
      });
    } catch (err) {
      console.error('Manager overview error:', err);
      res.status(500).json({ error: 'Failed to load manager overview.' });
    }
  }
);

apiRouter.post(
  '/manager/leads/:id/assign',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const leadId = Number(req.params.id);
      const representativeId = Number(req.body?.representativeId);
      const notes = cleanText(req.body?.notes, 400);

      if (!Number.isInteger(leadId) || !Number.isInteger(representativeId)) {
        res.status(400).json({ error: 'Valid lead and representative IDs are required.' });
        return;
      }

      const repRows = await db
        .select({
          id: representatives.id,
          userId: representatives.userId,
          fullName: users.fullName,
          isActive: users.isActive,
          availabilityStatus: representatives.availabilityStatus,
          maxCapacity: representatives.maxCapacity,
        })
        .from(representatives)
        .innerJoin(users, eq(representatives.userId, users.id))
        .where(eq(representatives.id, representativeId));
      const rep = repRows[0];
      if (!rep) {
        res.status(404).json({ error: 'Sales representative not found.' });
        return;
      }
      if (!rep.isActive || rep.availabilityStatus !== 'available') {
        res.status(409).json({
          error: `${rep.fullName} is currently marked "${rep.availabilityStatus.replace(/_/g, ' ')}" and cannot receive new lead assignments.`,
        });
        return;
      }

      const repCurrentActive = await db
        .select({ id: assignments.id, leadId: assignments.leadId })
        .from(assignments)
        .where(and(eq(assignments.representativeId, representativeId), eq(assignments.status, 'active')));
      const alreadyAssignedToSameRep = repCurrentActive.some((a) => a.leadId === leadId);
      if (!alreadyAssignedToSameRep && repCurrentActive.length >= rep.maxCapacity) {
        res.status(409).json({
          error: `${rep.fullName} is at maximum capacity (${repCurrentActive.length}/${rep.maxCapacity}) and cannot accept another lead.`,
        });
        return;
      }

      const leadRows = await db
        .select({ id: leads.id, orgName: organisations.name })
        .from(leads)
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .where(eq(leads.id, leadId));
      const lead = leadRows[0];
      if (!lead) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }

      const emailStatus = getAssignmentEmailDeliveryStatus();
      const emailLabel =
        emailStatus === 'email_not_configured' ? 'Email not configured' : 'Pending';

      const createdAssignment = await db.transaction(async (tx) => {
        const prevActive = await tx
          .select({
            id: assignments.id,
            repName: users.fullName,
          })
          .from(assignments)
          .innerJoin(representatives, eq(assignments.representativeId, representatives.id))
          .innerJoin(users, eq(representatives.userId, users.id))
          .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));

        if (prevActive.length > 0) {
          await tx
            .update(assignments)
            .set({ status: 'reassigned' })
            .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));
        }

        const reassignmentReason =
          prevActive.length > 0
            ? `Manually reassigned by ${req.authUser!.fullName} from ${prevActive[0].repName} to ${rep.fullName}.${notes ? ` Note: ${notes}` : ''}`
            : `Manually assigned by ${req.authUser!.fullName} to ${rep.fullName}.${notes ? ` Note: ${notes}` : ''}`;

        const inserted = await tx
          .insert(assignments)
          .values({
            leadId,
            representativeId,
            assignedByUserId: req.authUser!.id,
            assignmentMethod: 'manual',
            status: 'active',
            emailDeliveryStatus: emailStatus,
            notes: reassignmentReason,
          })
          .returning();

        await tx
          .update(leads)
          .set({
            assignmentReason: reassignmentReason,
            updatedAt: new Date(),
          })
          .where(eq(leads.id, leadId));

        await tx
          .update(inquiries)
          .set({ status: 'assigned' })
          .where(and(eq(inquiries.leadId, leadId), eq(inquiries.status, 'submitted')));

        await tx.insert(notifications).values({
          userId: rep.userId,
          title:
            prevActive.length > 0
              ? `Lead Reassigned to You: ${lead.orgName}`
              : `New Lead Assigned: ${lead.orgName}`,
          message: `${reassignmentReason} Notification channel: ${emailLabel}.`,
          category: 'assignment',
          relatedEntityType: 'lead',
          relatedEntityId: leadId,
        });

        return inserted[0];
      });

      res.json({
        assignment: createdAssignment,
        emailDeliveryStatus: emailStatus,
        emailStatusLabel: emailLabel,
      });
    } catch (err) {
      console.error('Assign lead error:', err);
      res.status(500).json({ error: 'Failed to assign lead.' });
    }
  }
);

// Update verified product pricing & recalculate affected inquiry/lead scores
apiRouter.patch(
  '/manager/products/:id/pricing',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const productId = Number(req.params.id);
      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ error: 'Valid product ID is required.' });
        return;
      }

      const rawPrice = req.body?.verifiedSellingPrice;
      const rawCost = req.body?.verifiedUnitCost;

      const verifiedSellingPrice =
        rawPrice === null || rawPrice === undefined || rawPrice === ''
          ? null
          : Number(rawPrice);
      const verifiedUnitCost =
        rawCost === null || rawCost === undefined || rawCost === ''
          ? null
          : Number(rawCost);

      if (
        verifiedSellingPrice !== null &&
        (!Number.isFinite(verifiedSellingPrice) || verifiedSellingPrice <= 0)
      ) {
        res.status(400).json({ error: 'Verified selling price must be a positive number or empty.' });
        return;
      }
      if (
        verifiedUnitCost !== null &&
        (!Number.isFinite(verifiedUnitCost) || verifiedUnitCost < 0)
      ) {
        res.status(400).json({ error: 'Verified unit cost must be zero or a positive number.' });
        return;
      }
      if (verifiedUnitCost !== null && verifiedSellingPrice === null) {
        res.status(400).json({ error: 'Provide verified selling price when setting unit cost.' });
        return;
      }

      const pricingSource = verifiedSellingPrice !== null ? 'manager_verified' : 'pending_pricing';
      const erpStatus =
        verifiedSellingPrice !== null
          ? verifiedUnitCost !== null
            ? 'Active Catalog'
            : 'Price Set (Cost Pending)'
          : 'Pending Verification';

      const updatedProducts = await db
        .update(products)
        .set({
          verifiedSellingPrice,
          verifiedUnitCost,
          pricingSource,
          erpStatus,
          isDemoData: true,
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId))
        .returning();

      if (!updatedProducts[0]) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const affectedInquiries = await db
        .select({ id: inquiries.id })
        .from(inquiries)
        .where(eq(inquiries.productId, productId));

      let recalculatedCount = 0;
      for (const row of affectedInquiries) {
        await recalculateInquiryAndLeadScore(row.id);
        recalculatedCount += 1;
      }

      res.json({
        product: updatedProducts[0],
        recalculatedCount,
      });
    } catch (err) {
      console.error('Update product pricing error:', err);
      res.status(500).json({ error: 'Failed to update product pricing.' });
    }
  }
);

// Add new demo product to catalog (Manager only)
apiRouter.post(
  '/manager/products',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const name = cleanText(req.body?.name, 160);
      const formulation = cleanText(req.body?.formulation, 180);
      const sku = cleanText(req.body?.sku, 60).toUpperCase();
      const unitOfMeasure = cleanText(req.body?.unitOfMeasure, 80);
      const category = cleanText(req.body?.category, 120) || 'Pharmaceutical Catalog';
      const therapeuticArea = cleanText(req.body?.therapeuticArea, 120);
      const regulatoryClass = cleanText(req.body?.regulatoryClass, 80) || 'Rx Standard';

      const rawStock = req.body?.availableStockQuantity;
      const availableStockQuantity =
        rawStock === null || rawStock === undefined || rawStock === ''
          ? null
          : Number(rawStock);

      const rawPrice = req.body?.verifiedSellingPrice;
      const verifiedSellingPrice =
        rawPrice === null || rawPrice === undefined || rawPrice === ''
          ? null
          : Number(rawPrice);

      const rawCost = req.body?.verifiedUnitCost;
      const verifiedUnitCost =
        rawCost === null || rawCost === undefined || rawCost === ''
          ? null
          : Number(rawCost);

      if (!name || !formulation || !sku || !unitOfMeasure || !therapeuticArea) {
        res.status(400).json({
          error: 'Product name, formulation, SKU, unit of sale, and therapeutic area are required.',
        });
        return;
      }
      if (
        availableStockQuantity !== null &&
        (!Number.isInteger(availableStockQuantity) || availableStockQuantity < 0)
      ) {
        res.status(400).json({
          error: 'Available stock quantity must be a whole number (0 or greater) or blank.',
        });
        return;
      }
      if (
        verifiedSellingPrice !== null &&
        (!Number.isFinite(verifiedSellingPrice) || verifiedSellingPrice <= 0)
      ) {
        res.status(400).json({ error: 'Unit selling price must be greater than zero or blank.' });
        return;
      }
      if (
        verifiedUnitCost !== null &&
        (!Number.isFinite(verifiedUnitCost) || verifiedUnitCost < 0)
      ) {
        res.status(400).json({ error: 'Internal unit cost must be zero or positive or blank.' });
        return;
      }
      if (verifiedUnitCost !== null && verifiedSellingPrice === null) {
        res.status(400).json({ error: 'Provide unit selling price when setting internal unit cost.' });
        return;
      }

      const existingSku = await db
        .select({ id: products.id })
        .from(products)
        .where(eq(products.sku, sku));
      if (existingSku[0]) {
        res.status(409).json({ error: `A catalog product with SKU "${sku}" already exists.` });
        return;
      }

      const pricingSource = verifiedSellingPrice !== null ? 'demo_verified' : 'pending_pricing';
      const erpStatus =
        verifiedSellingPrice !== null && availableStockQuantity !== null
          ? 'Active Catalog'
          : 'Pending Verification';

      const inserted = await db
        .insert(products)
        .values({
          sku,
          name,
          formulation,
          category,
          therapeuticArea,
          unitOfMeasure,
          regulatoryClass,
          availableStockQuantity,
          verifiedSellingPrice,
          verifiedUnitCost,
          pricingSource,
          erpStatus,
          isDemoData: true,
          isActive: true,
          updatedAt: new Date(),
        })
        .returning();

      res.status(201).json({ product: inserted[0] });
    } catch (err) {
      console.error('Create demo product error:', err);
      res.status(500).json({ error: 'Failed to create demo product.' });
    }
  }
);

// Edit demo product details, stock, pricing, and internal unit cost (Manager only)
apiRouter.patch(
  '/manager/products/:id',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const productId = Number(req.params.id);
      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ error: 'Valid product ID is required.' });
        return;
      }

      const existingRows = await db.select().from(products).where(eq(products.id, productId));
      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Catalog product not found.' });
        return;
      }

      const name = cleanText(req.body?.name, 160) || existing.name;
      const formulation = cleanText(req.body?.formulation, 180) || existing.formulation;
      const sku = (cleanText(req.body?.sku, 60) || existing.sku).toUpperCase();
      const unitOfMeasure = cleanText(req.body?.unitOfMeasure, 80) || existing.unitOfMeasure;
      const category = cleanText(req.body?.category, 120) || existing.category;
      const therapeuticArea = cleanText(req.body?.therapeuticArea, 120) || existing.therapeuticArea;
      const regulatoryClass = cleanText(req.body?.regulatoryClass, 80) || existing.regulatoryClass;

      const rawStock = req.body?.availableStockQuantity;
      const availableStockQuantity =
        rawStock === undefined
          ? existing.availableStockQuantity
          : rawStock === null || rawStock === ''
          ? null
          : Number(rawStock);

      const rawPrice = req.body?.verifiedSellingPrice;
      const verifiedSellingPrice =
        rawPrice === undefined
          ? existing.verifiedSellingPrice
          : rawPrice === null || rawPrice === ''
          ? null
          : Number(rawPrice);

      const rawCost = req.body?.verifiedUnitCost;
      const verifiedUnitCost =
        rawCost === undefined
          ? existing.verifiedUnitCost
          : rawCost === null || rawCost === ''
          ? null
          : Number(rawCost);

      if (
        availableStockQuantity !== null &&
        (!Number.isInteger(availableStockQuantity) || availableStockQuantity < 0)
      ) {
        res.status(400).json({
          error: 'Available stock quantity must be a whole number (0 or greater) or blank.',
        });
        return;
      }
      if (
        verifiedSellingPrice !== null &&
        (!Number.isFinite(verifiedSellingPrice) || verifiedSellingPrice <= 0)
      ) {
        res.status(400).json({ error: 'Unit selling price must be greater than zero or blank.' });
        return;
      }
      if (
        verifiedUnitCost !== null &&
        (!Number.isFinite(verifiedUnitCost) || verifiedUnitCost < 0)
      ) {
        res.status(400).json({ error: 'Internal unit cost must be zero or positive or blank.' });
        return;
      }
      if (verifiedUnitCost !== null && verifiedSellingPrice === null) {
        res.status(400).json({ error: 'Provide unit selling price when setting internal unit cost.' });
        return;
      }

      if (sku !== existing.sku) {
        const dupSku = await db.select({ id: products.id }).from(products).where(eq(products.sku, sku));
        if (dupSku[0] && dupSku[0].id !== productId) {
          res.status(409).json({ error: `Another catalog product already uses SKU "${sku}".` });
          return;
        }
      }

      const pricingSource = verifiedSellingPrice !== null ? 'manager_verified' : 'pending_pricing';
      const erpStatus =
        verifiedSellingPrice !== null && availableStockQuantity !== null
          ? 'Active Catalog'
          : 'Pending Verification';

      const updatedRows = await db
        .update(products)
        .set({
          sku,
          name,
          formulation,
          category,
          therapeuticArea,
          unitOfMeasure,
          regulatoryClass,
          availableStockQuantity,
          verifiedSellingPrice,
          verifiedUnitCost,
          pricingSource,
          erpStatus,
          isDemoData: true,
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId))
        .returning();

      const affectedInquiries = await db
        .select({ id: inquiries.id })
        .from(inquiries)
        .where(eq(inquiries.productId, productId));

      let recalculatedCount = 0;
      for (const row of affectedInquiries) {
        await recalculateInquiryAndLeadScore(row.id);
        recalculatedCount += 1;
      }

      res.json({
        product: updatedRows[0],
        recalculatedCount,
      });
    } catch (err) {
      console.error('Update demo product error:', err);
      res.status(500).json({ error: 'Failed to update demo product.' });
    }
  }
);

// Update inquiry quantity (Manager) & recalculate score
apiRouter.patch(
  '/manager/inquiries/:id/quantity',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const inquiryId = Number(req.params.id);
      const quantity = Number(req.body?.quantity);
      if (!Number.isInteger(inquiryId) || !Number.isFinite(quantity) || quantity <= 0) {
        res.status(400).json({ error: 'Valid inquiry ID and positive quantity are required.' });
        return;
      }

      const updated = await db
        .update(inquiries)
        .set({ quantity: Math.round(quantity) })
        .where(eq(inquiries.id, inquiryId))
        .returning({ id: inquiries.id });

      if (!updated[0]) {
        res.status(404).json({ error: 'Inquiry not found.' });
        return;
      }

      const scoreBreakdown = await recalculateInquiryAndLeadScore(inquiryId);
      res.json({ inquiryId, quantity: Math.round(quantity), scoreBreakdown });
    } catch (err) {
      console.error('Manager update quantity error:', err);
      res.status(500).json({ error: 'Failed to update inquiry quantity.' });
    }
  }
);

apiRouter.post(
  '/manager/leads/:id/resolve-duplicate',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const leadId = Number(req.params.id);
      const resolution = cleanText(req.body?.resolution, 300);
      if (!Number.isInteger(leadId)) {
        res.status(400).json({ error: 'Invalid lead ID.' });
        return;
      }

      const updated = await db
        .update(leads)
        .set({
          duplicateFlag: false,
          summaryNote: resolution || 'Duplicate alert reviewed and cleared by manager.',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, leadId))
        .returning();

      if (!updated[0]) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }
      res.json({ lead: updated[0] });
    } catch (err) {
      console.error('Resolve duplicate error:', err);
      res.status(500).json({ error: 'Failed to resolve duplicate alert.' });
    }
  }
);

apiRouter.post(
  '/manager/quotations/:id/decision',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const quotationId = Number(req.params.id);
      const decision = cleanText(req.body?.decision, 40);
      const comments = cleanText(req.body?.comments, 600);

      if (
        !Number.isInteger(quotationId) ||
        !['approved', 'rejected', 'info_requested'].includes(decision) ||
        !comments
      ) {
        res.status(400).json({
          error: 'Valid decision (approved, rejected, info_requested) and reviewer comments are required.',
        });
        return;
      }

      const existingRows = await db
        .select({
          id: quotations.id,
          quotationNumber: quotations.quotationNumber,
          leadId: quotations.leadId,
          inquiryId: quotations.inquiryId,
          productSummary: quotations.productSummary,
          requestedQuantity: quotations.requestedQuantity,
          matchedUnitPrice: quotations.matchedUnitPrice,
          estimatedOrderValue: quotations.estimatedOrderValue,
          repUserId: representatives.userId,
          organisationId: leads.organisationId,
        })
        .from(quotations)
        .innerJoin(representatives, eq(quotations.representativeId, representatives.id))
        .innerJoin(leads, eq(quotations.leadId, leads.id))
        .where(eq(quotations.id, quotationId));

      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Quotation request not found.' });
        return;
      }

      const updated = await db
        .update(quotations)
        .set({
          status: decision,
          managerNotes: comments,
          updatedAt: new Date(),
        })
        .where(eq(quotations.id, quotationId))
        .returning();

      await db.insert(approvals).values({
        quotationId,
        reviewerUserId: req.authUser!.id,
        decision,
        comments,
      });

      let inquiryRef: string | null = null;
      if (existing.inquiryId) {
        const inqRows = await db
          .select({ referenceCode: inquiries.referenceCode })
          .from(inquiries)
          .where(eq(inquiries.id, existing.inquiryId));
        inquiryRef = inqRows[0]?.referenceCode ?? null;
      }

      if (decision === 'approved') {
        await db
          .update(leads)
          .set({ opportunityStage: 'negotiation', updatedAt: new Date() })
          .where(eq(leads.id, existing.leadId));
        if (existing.inquiryId) {
          await db
            .update(inquiries)
            .set({ status: 'quoted' })
            .where(eq(inquiries.id, existing.inquiryId));
        }

        const totalAmount =
          typeof existing.estimatedOrderValue === 'number' &&
          Number.isFinite(existing.estimatedOrderValue)
            ? existing.estimatedOrderValue
            : typeof existing.matchedUnitPrice === 'number' &&
                Number.isFinite(existing.matchedUnitPrice)
              ? existing.matchedUnitPrice * existing.requestedQuantity
              : null;

        const formattedRupees =
          totalAmount !== null
            ? new Intl.NumberFormat('en-IN', {
                style: 'currency',
                currency: 'INR',
                maximumFractionDigits: 2,
              }).format(totalAmount)
            : null;

        // Notify the lead account(s) for this organisation with safe buyer-facing confirmation
        const leadUsers = await db
          .select({ id: users.id })
          .from(users)
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(and(eq(users.organisationId, existing.organisationId), eq(roles.code, 'lead')));

        for (const leadUser of leadUsers) {
          await db.insert(notifications).values({
            userId: leadUser.id,
            title: `Request Approved: ${existing.quotationNumber}`,
            message: `Your request${inquiryRef ? ` (${inquiryRef})` : ''} for ${existing.productSummary} (${existing.requestedQuantity.toLocaleString()} units)${formattedRupees ? ` · Total Amount: ${formattedRupees}` : ''} has been approved by our Commercial Manager. Our sales representative will contact you shortly with next steps.`,
            category: 'approval',
            relatedEntityType: 'quotation',
            relatedEntityId: quotationId,
          });
        }
      }

      const labelMap: Record<string, string> = {
        approved: 'Approved',
        rejected: 'Rejected',
        info_requested: 'Information Requested',
      };

      await db.insert(notifications).values({
        userId: existing.repUserId,
        title: `Quotation ${existing.quotationNumber}: ${labelMap[decision]}`,
        message: `${req.authUser!.fullName} marked ${existing.quotationNumber} as ${labelMap[decision]}. Note: ${comments}`,
        category: 'approval',
        relatedEntityType: 'quotation',
        relatedEntityId: quotationId,
      });

      res.json({ quotation: updated[0] });
    } catch (err) {
      console.error('Quotation decision error:', err);
      res.status(500).json({ error: 'Failed to record quotation decision.' });
    }
  }
);

// Commercial Manager Stock & Pricing Verification Decision (Manager-only)
apiRouter.post(
  '/manager/stock-verifications/:id/decision',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const verificationId = Number(req.params.id);
      const decision = cleanText(req.body?.decision, 40);
      const rawComments = cleanText(req.body?.comments, 600);

      if (
        !Number.isInteger(verificationId) ||
        verificationId <= 0 ||
        !['verified', 'rejected', 'clarification_requested'].includes(decision)
      ) {
        res.status(400).json({
          error:
            'Valid verification request ID and decision (verified, rejected, or clarification_requested) are required.',
        });
        return;
      }

      if (
        (decision === 'rejected' || decision === 'clarification_requested') &&
        !rawComments
      ) {
        res.status(400).json({
          error:
            decision === 'rejected'
              ? 'Please provide a reason for rejecting this verification request.'
              : 'Please enter the additional information requested from the salesperson.',
        });
        return;
      }

      const finalComments =
        rawComments ||
        'Demo stock and pricing reviewed and verified by Commercial Manager (demo data only — live ERP integration pending).';

      const existingRows = await db
        .select({
          id: stockEnquiries.id,
          leadId: stockEnquiries.leadId,
          inquiryId: stockEnquiries.inquiryId,
          productName: stockEnquiries.productName,
          requestedQuantity: stockEnquiries.requestedQuantity,
          repUserId: representatives.userId,
          orgName: organisations.name,
        })
        .from(stockEnquiries)
        .innerJoin(representatives, eq(stockEnquiries.representativeId, representatives.id))
        .innerJoin(leads, eq(stockEnquiries.leadId, leads.id))
        .innerJoin(organisations, eq(leads.organisationId, organisations.id))
        .where(eq(stockEnquiries.id, verificationId));

      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Stock & pricing verification request not found.' });
        return;
      }

      const erpStatusMap: Record<string, string> = {
        verified: 'demo_verified_erp_pending',
        rejected: 'rejected_erp_pending',
        clarification_requested: 'clarification_requested_erp_pending',
      };

      const reviewedAt = new Date();
      const updated = await db
        .update(stockEnquiries)
        .set({
          verificationStatus: decision,
          responseNotes: finalComments,
          reviewedByUserId: req.authUser!.id,
          reviewedAt,
          erpStatus: erpStatusMap[decision] || 'pending_erp_integration',
        })
        .where(eq(stockEnquiries.id, verificationId))
        .returning();

      let inquiryLabel = existing.inquiryId ? `Inquiry #${existing.inquiryId}` : `Lead #${existing.leadId}`;
      if (existing.inquiryId) {
        const inqRows = await db
          .select({ referenceCode: inquiries.referenceCode })
          .from(inquiries)
          .where(eq(inquiries.id, existing.inquiryId));
        if (inqRows[0]?.referenceCode) {
          inquiryLabel = `${inqRows[0].referenceCode} (Inquiry #${existing.inquiryId})`;
        }
      }

      const statusLabelMap: Record<string, string> = {
        verified: 'Verified',
        rejected: 'Rejected',
        clarification_requested: 'Clarification Requested',
      };

      const statusLabel = statusLabelMap[decision] || decision;

      await db.insert(notifications).values({
        userId: existing.repUserId,
        title: `Stock & Pricing ${statusLabel}: ${existing.orgName}`,
        message:
          decision === 'verified'
            ? `${req.authUser!.fullName} verified demo stock & pricing for ${existing.productName} (${inquiryLabel}). You may now proceed to submit a quotation request. Manager note: ${finalComments}`
            : `${req.authUser!.fullName} marked Stock & Pricing verification for ${existing.productName} (${inquiryLabel}) as ${statusLabel}. Manager comment: ${finalComments}`,
        category: 'stock_verification',
        relatedEntityType: 'stock_enquiry',
        relatedEntityId: verificationId,
      });

      res.json({
        stockVerification: {
          ...updated[0],
          reviewedByName: req.authUser!.fullName,
        },
      });
    } catch (err) {
      console.error('Stock verification decision error:', err);
      res.status(500).json({ error: 'Failed to record stock & pricing verification decision.' });
    }
  }
);

// ==================== EMERGENCY LEAD REASSIGNMENT ====================

const ALLOWED_AVAILABILITY_STATUSES = new Set(['available', 'on_leave', 'unavailable']);

async function buildEmergencyReassignmentOverview() {
  const repRows = await db
    .select({
      id: representatives.id,
      userId: representatives.userId,
      fullName: users.fullName,
      email: users.email,
      isActive: users.isActive,
      territory: representatives.territory,
      therapeuticExpertise: representatives.therapeuticExpertise,
      maxCapacity: representatives.maxCapacity,
      availabilityStatus: representatives.availabilityStatus,
    })
    .from(representatives)
    .innerJoin(users, eq(representatives.userId, users.id))
    .orderBy(asc(representatives.id));

  const allAssignmentsRows = await db
    .select({
      id: assignments.id,
      leadId: assignments.leadId,
      representativeId: assignments.representativeId,
      status: assignments.status,
      organisationId: leads.organisationId,
    })
    .from(assignments)
    .innerJoin(leads, eq(assignments.leadId, leads.id));

  const activeCountByRep = new Map<number, number>();
  const orgHistoryRepIdsByOrg = new Map<number, Set<number>>();
  const activeAssignmentByLead = new Map<
    number,
    { id: number; leadId: number; representativeId: number }
  >();

  for (const a of allAssignmentsRows) {
    const orgSet = orgHistoryRepIdsByOrg.get(a.organisationId) ?? new Set<number>();
    orgSet.add(a.representativeId);
    orgHistoryRepIdsByOrg.set(a.organisationId, orgSet);

    if (a.status === 'active') {
      activeCountByRep.set(a.representativeId, (activeCountByRep.get(a.representativeId) ?? 0) + 1);
      activeAssignmentByLead.set(a.leadId, {
        id: a.id,
        leadId: a.leadId,
        representativeId: a.representativeId,
      });
    }
  }

  const repById = new Map(repRows.map((r) => [r.id, r]));
  const onLeaveRepIds = new Set(
    repRows.filter((r) => r.availabilityStatus === 'on_leave').map((r) => r.id)
  );

  const onLeaveReps = repRows
    .filter((r) => r.availabilityStatus === 'on_leave')
    .map((r) => ({
      id: r.id,
      userId: r.userId,
      fullName: r.fullName,
      email: r.email,
      territory: r.territory,
      therapeuticExpertise: r.therapeuticExpertise,
      maxCapacity: r.maxCapacity,
      availabilityStatus: r.availabilityStatus,
      activeLeadCount: activeCountByRep.get(r.id) ?? 0,
    }));

  const affectedLeadIds: number[] = [];
  for (const [leadId, activeAssign] of activeAssignmentByLead.entries()) {
    if (onLeaveRepIds.has(activeAssign.representativeId)) {
      affectedLeadIds.push(leadId);
    }
  }

  const affectedLeadInputs = [];
  if (affectedLeadIds.length > 0) {
    const leadDetails = await db
      .select({
        id: leads.id,
        organisationId: leads.organisationId,
        territory: leads.territory,
        therapeuticArea: leads.therapeuticArea,
        qualificationScore: leads.qualificationScore,
        scoreCategory: leads.scoreCategory,
        opportunityStage: leads.opportunityStage,
        orgName: organisations.name,
        leadName: users.fullName,
      })
      .from(leads)
      .innerJoin(organisations, eq(leads.organisationId, organisations.id))
      .innerJoin(users, eq(leads.primaryContactUserId, users.id))
      .where(inArray(leads.id, affectedLeadIds));

    const leadInquiries = await db
      .select()
      .from(inquiries)
      .where(inArray(inquiries.leadId, affectedLeadIds))
      .orderBy(desc(inquiries.createdAt), desc(inquiries.id));

    const primaryInquiryByLead = new Map<number, typeof leadInquiries[number]>();
    for (const inq of leadInquiries) {
      if (!primaryInquiryByLead.has(inq.leadId)) {
        primaryInquiryByLead.set(inq.leadId, inq);
      }
    }

    for (const l of leadDetails) {
      const activeAssign = activeAssignmentByLead.get(l.id);
      if (!activeAssign) continue;
      const prevRep = repById.get(activeAssign.representativeId);
      if (!prevRep) continue;
      const primaryInq = primaryInquiryByLead.get(l.id) ?? null;

      affectedLeadInputs.push({
        leadId: l.id,
        assignmentId: activeAssign.id,
        leadName: l.leadName,
        orgId: l.organisationId,
        orgName: l.orgName,
        inquiryId: primaryInq?.id ?? null,
        referenceCode: primaryInq?.referenceCode ?? null,
        territory: l.territory,
        therapeuticArea: l.therapeuticArea,
        productCategory: primaryInq?.productCategory ?? l.therapeuticArea,
        productInterest: primaryInq?.productInterest ?? null,
        qualificationScore: l.qualificationScore,
        scoreCategory: l.scoreCategory,
        opportunityStage: l.opportunityStage,
        previousRepId: prevRep.id,
        previousRepName: prevRep.fullName,
        previousRepTerritory: prevRep.territory,
      });
    }
  }

  const candidates = repRows.map((r) => ({
    id: r.id,
    userId: r.userId,
    fullName: r.fullName,
    isActive: r.isActive,
    territory: r.territory,
    therapeuticExpertise: r.therapeuticExpertise,
    maxCapacity: r.maxCapacity,
    availabilityStatus: r.availabilityStatus,
    activeLeadCount: activeCountByRep.get(r.id) ?? 0,
  }));

  const { plannedLeads, priorityCounts, projectedWorkloads } = planEmergencyReassignments({
    affectedLeads: affectedLeadInputs,
    candidates,
    orgHistoryRepIdsByOrg,
  });

  const enrichedProjectedWorkloads = projectedWorkloads.map((w) => ({
    ...w,
    email: repById.get(w.id)?.email ?? '',
  }));

  // Load Emergency Reassignment audit history from PostgreSQL
  const rawAudit = await db
    .select({
      id: emergencyReassignments.id,
      leadId: emergencyReassignments.leadId,
      inquiryId: emergencyReassignments.inquiryId,
      previousRepresentativeId: emergencyReassignments.previousRepresentativeId,
      newRepresentativeId: emergencyReassignments.newRepresentativeId,
      recommendedRepresentativeId: emergencyReassignments.recommendedRepresentativeId,
      leadScore: emergencyReassignments.leadScore,
      leadPriority: emergencyReassignments.leadPriority,
      decision: emergencyReassignments.decision,
      reason: emergencyReassignments.reason,
      managerNotes: emergencyReassignments.managerNotes,
      decidedByUserId: emergencyReassignments.decidedByUserId,
      isDemoScenario: emergencyReassignments.isDemoScenario,
      reassignedAt: emergencyReassignments.reassignedAt,
      orgName: organisations.name,
      leadName: users.fullName,
      territory: leads.territory,
      therapeuticArea: leads.therapeuticArea,
    })
    .from(emergencyReassignments)
    .innerJoin(leads, eq(emergencyReassignments.leadId, leads.id))
    .innerJoin(organisations, eq(leads.organisationId, organisations.id))
    .innerJoin(users, eq(leads.primaryContactUserId, users.id))
    .orderBy(desc(emergencyReassignments.reassignedAt), desc(emergencyReassignments.id));

  const auditInquiryIds = Array.from(
    new Set(
      rawAudit
        .map((a) => a.inquiryId)
        .filter((id): id is number => typeof id === 'number' && id > 0)
    )
  );
  const auditInquiries =
    auditInquiryIds.length > 0
      ? await db
          .select({ id: inquiries.id, referenceCode: inquiries.referenceCode })
          .from(inquiries)
          .where(inArray(inquiries.id, auditInquiryIds))
      : [];
  const auditInqRefById = new Map(auditInquiries.map((i) => [i.id, i.referenceCode]));

  const deciderUserIds = Array.from(new Set(rawAudit.map((a) => a.decidedByUserId)));
  const deciderUsers =
    deciderUserIds.length > 0
      ? await db
          .select({ id: users.id, fullName: users.fullName })
          .from(users)
          .where(inArray(users.id, deciderUserIds))
      : [];
  const deciderNameById = new Map(deciderUsers.map((u) => [u.id, u.fullName]));

  const auditHistory = rawAudit.map((row) => ({
    id: row.id,
    leadId: row.leadId,
    inquiryId: row.inquiryId,
    referenceCode: row.inquiryId ? auditInqRefById.get(row.inquiryId) ?? null : null,
    leadName: row.leadName,
    orgName: row.orgName,
    territory: row.territory,
    therapeuticArea: row.therapeuticArea,
    previousRepresentativeId: row.previousRepresentativeId,
    previousRepName: repById.get(row.previousRepresentativeId)?.fullName ?? `Rep #${row.previousRepresentativeId}`,
    newRepresentativeId: row.newRepresentativeId,
    newRepName: row.newRepresentativeId
      ? repById.get(row.newRepresentativeId)?.fullName ?? `Rep #${row.newRepresentativeId}`
      : null,
    recommendedRepresentativeId: row.recommendedRepresentativeId,
    recommendedRepName: row.recommendedRepresentativeId
      ? repById.get(row.recommendedRepresentativeId)?.fullName ??
        `Rep #${row.recommendedRepresentativeId}`
      : null,
    leadScore: row.leadScore,
    leadPriority: row.leadPriority,
    decision: row.decision,
    reason: row.reason,
    managerNotes: row.managerNotes,
    decidedByName: deciderNameById.get(row.decidedByUserId) ?? 'Commercial Manager',
    isDemoScenario: row.isDemoScenario,
    reassignedAt: row.reassignedAt,
  }));

  const successfullyReassignedCount = auditHistory.filter(
    (a) => a.decision === 'approved_recommendation' || a.decision === 'manual_override'
  ).length;
  const movedToUnassignedCount = auditHistory.filter(
    (a) => a.decision === 'moved_to_unassigned'
  ).length;

  return {
    onLeaveReps,
    affectedLeads: plannedLeads,
    priorityCounts,
    summary: {
      onLeaveRepCount: onLeaveReps.length,
      affectedLeadsCount: plannedLeads.length,
      awaitingReassignmentCount: plannedLeads.length,
      successfullyReassignedCount,
      movedToUnassignedCount,
    },
    projectedWorkloads: enrichedProjectedWorkloads,
    auditHistory,
  };
}

// Update sales representative availability status (Manager only)
apiRouter.patch(
  '/manager/representatives/:id/availability',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const repId = Number(req.params.id);
      const availabilityStatus = cleanText(req.body?.availabilityStatus, 30).toLowerCase();

      if (
        !Number.isInteger(repId) ||
        repId <= 0 ||
        !ALLOWED_AVAILABILITY_STATUSES.has(availabilityStatus)
      ) {
        res.status(400).json({
          error:
            'Valid representative ID and availability status (available, on_leave, or unavailable) are required.',
        });
        return;
      }

      const existingRows = await db
        .select({
          id: representatives.id,
          userId: representatives.userId,
          fullName: users.fullName,
          territory: representatives.territory,
          availabilityStatus: representatives.availabilityStatus,
        })
        .from(representatives)
        .innerJoin(users, eq(representatives.userId, users.id))
        .where(eq(representatives.id, repId));

      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Sales representative not found.' });
        return;
      }

      const updated = await db
        .update(representatives)
        .set({ availabilityStatus })
        .where(eq(representatives.id, repId))
        .returning();

      const activeLeads = await db
        .select({ id: assignments.id })
        .from(assignments)
        .where(and(eq(assignments.representativeId, repId), eq(assignments.status, 'active')));

      res.json({
        representative: {
          ...updated[0],
          fullName: existing.fullName,
        },
        affectedActiveLeadCount: activeLeads.length,
      });
    } catch (err) {
      console.error('Update representative availability error:', err);
      res.status(500).json({ error: 'Failed to update representative availability status.' });
    }
  }
);

// Inspect Emergency Reassignment plan & audit history (Manager only)
apiRouter.get(
  '/manager/emergency-reassignment',
  requireAuth,
  requireRole('manager'),
  async (_req, res) => {
    try {
      const overview = await buildEmergencyReassignmentOverview();
      res.json(overview);
    } catch (err) {
      console.error('Emergency reassignment overview error:', err);
      res.status(500).json({ error: 'Failed to load emergency reassignment overview.' });
    }
  }
);

// Manager-approved execution of Emergency Lead Reassignment (single or batch, never silent)
apiRouter.post(
  '/manager/emergency-reassignment/execute',
  requireAuth,
  requireRole('manager'),
  async (req: AuthRequest, res) => {
    try {
      const rawDecisions = Array.isArray(req.body?.decisions)
        ? req.body.decisions
        : req.body?.leadId
        ? [req.body]
        : [];

      if (rawDecisions.length === 0) {
        res.status(400).json({ error: 'At least one reassignment decision is required.' });
        return;
      }

      const allowedActions = new Set(['approve_recommended', 'manual_select', 'move_to_unassigned']);
      for (const d of rawDecisions) {
        const lid = Number(d?.leadId);
        const action = cleanText(d?.action, 40);
        if (!Number.isInteger(lid) || lid <= 0 || !allowedActions.has(action)) {
          res.status(400).json({
            error:
              'Each decision must include a valid leadId and action (approve_recommended, manual_select, or move_to_unassigned).',
          });
          return;
        }
      }

      const currentPlan = await buildEmergencyReassignmentOverview();
      const plannedByLeadId = new Map(currentPlan.affectedLeads.map((p) => [p.leadId, p]));

      // Process in Hot -> Warm -> Cold priority order
      const priorityRankMap: Record<string, number> = { Hot: 0, Warm: 1, Cold: 2, Unscored: 3 };
      const sortedDecisions = [...rawDecisions].sort((a, b) => {
        const planA = plannedByLeadId.get(Number(a.leadId));
        const planB = plannedByLeadId.get(Number(b.leadId));
        const rankA = priorityRankMap[planA?.priority ?? 'Unscored'] ?? 3;
        const rankB = priorityRankMap[planB?.priority ?? 'Unscored'] ?? 3;
        if (rankA !== rankB) return rankA - rankB;
        const scoreA = planA?.qualificationScore ?? -1;
        const scoreB = planB?.qualificationScore ?? -1;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return Number(a.leadId) - Number(b.leadId);
      });

      const emailStatus = getAssignmentEmailDeliveryStatus();
      const emailLabel =
        emailStatus === 'email_not_configured' ? 'Email not configured' : 'Pending';

      const executedResults: Array<{
        leadId: number;
        orgName: string;
        priority: string;
        leadScore: number | null;
        action: string;
        previousRepName: string;
        newRepName: string | null;
        status: 'reassigned' | 'moved_to_unassigned' | 'error';
        message: string;
      }> = [];

      for (const item of sortedDecisions) {
        const leadId = Number(item.leadId);
        const action = cleanText(item.action, 40);
        const managerNotes = cleanText(item.managerNotes, 500) || null;
        const isDemoScenario = Boolean(item.isDemoScenario ?? req.body?.isDemoScenario);
        const planned = plannedByLeadId.get(leadId);

        if (!planned) {
          executedResults.push({
            leadId,
            orgName: `Lead #${leadId}`,
            priority: 'Unscored',
            leadScore: null,
            action,
            previousRepName: 'Unknown',
            newRepName: null,
            status: 'error',
            message: 'Lead is not currently assigned to a representative on leave.',
          });
          continue;
        }

        if (action === 'move_to_unassigned') {
          const reason =
            cleanText(item.reason, 400) ||
            planned.recommendationReason ||
            `Placed in Unassigned Queue by ${req.authUser!.fullName} because no suitable available representative could assume ${planned.orgName} while ${planned.previousRepName} is on leave.`;

          await db.transaction(async (tx) => {
            const activeRows = await tx
              .select({ id: assignments.id, representativeId: assignments.representativeId })
              .from(assignments)
              .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));

            if (!activeRows[0] || activeRows[0].representativeId !== planned.previousRepId) {
              throw new Error('Lead assignment already changed before this action could execute.');
            }

            await tx
              .update(assignments)
              .set({ status: 'reassigned' })
              .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));

            await tx
              .update(leads)
              .set({
                assignmentReason: `Unassigned Queue (Emergency Leave Handover from ${planned.previousRepName}): ${reason}`,
                updatedAt: new Date(),
              })
              .where(eq(leads.id, leadId));

            await tx.insert(emergencyReassignments).values({
              leadId,
              inquiryId: planned.inquiryId,
              previousRepresentativeId: planned.previousRepId,
              newRepresentativeId: null,
              recommendedRepresentativeId: planned.recommendedRepId,
              leadScore: planned.qualificationScore,
              leadPriority: planned.priority,
              decision: 'moved_to_unassigned',
              reason,
              managerNotes,
              decidedByUserId: req.authUser!.id,
              assignmentId: null,
              isDemoScenario,
            });
          });

          executedResults.push({
            leadId,
            orgName: planned.orgName,
            priority: planned.priority,
            leadScore: planned.qualificationScore,
            action,
            previousRepName: planned.previousRepName,
            newRepName: null,
            status: 'moved_to_unassigned',
            message: `${planned.orgName} moved to Unassigned Queue: ${reason}`,
          });
          continue;
        }

        const requestedTargetRepId =
          action === 'approve_recommended'
            ? planned.recommendedRepId ?? parseOptionalPositiveInt(item.targetRepresentativeId)
            : parseOptionalPositiveInt(item.targetRepresentativeId);

        if (!requestedTargetRepId) {
          executedResults.push({
            leadId,
            orgName: planned.orgName,
            priority: planned.priority,
            leadScore: planned.qualificationScore,
            action,
            previousRepName: planned.previousRepName,
            newRepName: null,
            status: 'error',
            message:
              'No eligible recommended representative was found for this lead. Select a manual representative or move it to the Unassigned Queue.',
          });
          continue;
        }

        try {
          const outcome = await db.transaction(async (tx) => {
            const activeRows = await tx
              .select({ id: assignments.id, representativeId: assignments.representativeId })
              .from(assignments)
              .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));

            if (!activeRows[0] || activeRows[0].representativeId !== planned.previousRepId) {
              throw new Error('Lead assignment has already been updated.');
            }

            const targetRows = await tx
              .select({
                id: representatives.id,
                userId: representatives.userId,
                fullName: users.fullName,
                isActive: users.isActive,
                territory: representatives.territory,
                availabilityStatus: representatives.availabilityStatus,
                maxCapacity: representatives.maxCapacity,
              })
              .from(representatives)
              .innerJoin(users, eq(representatives.userId, users.id))
              .where(eq(representatives.id, requestedTargetRepId));

            const targetRep = targetRows[0];
            if (!targetRep) {
              throw new Error('Selected target representative was not found.');
            }
            if (targetRep.id === planned.previousRepId) {
              throw new Error('Cannot reassign a lead back to the same representative on leave.');
            }
            if (!targetRep.isActive || targetRep.availabilityStatus !== 'available') {
              throw new Error(
                `${targetRep.fullName} is currently marked "${targetRep.availabilityStatus.replace(/_/g, ' ')}" and cannot receive leads.`
              );
            }

            const liveActive = await tx
              .select({ id: assignments.id })
              .from(assignments)
              .where(
                and(
                  eq(assignments.representativeId, targetRep.id),
                  eq(assignments.status, 'active')
                )
              );

            if (liveActive.length >= targetRep.maxCapacity) {
              throw new Error(
                `${targetRep.fullName} is at maximum capacity (${liveActive.length}/${targetRep.maxCapacity}).`
              );
            }

            // Preserve history: mark outgoing rep's assignment as reassigned (never delete)
            await tx
              .update(assignments)
              .set({ status: 'reassigned' })
              .where(and(eq(assignments.leadId, leadId), eq(assignments.status, 'active')));

            const decisionType =
              action === 'approve_recommended' ? 'approved_recommendation' : 'manual_override';
            const reason =
              action === 'approve_recommended'
                ? planned.recommendationReason
                : `Manager manual emergency reassignment from ${planned.previousRepName} (On Leave) to ${targetRep.fullName} (${targetRep.territory}).${managerNotes ? ` Note: ${managerNotes}` : ''}`;

            const assignmentNote = `Emergency reassignment approved by ${req.authUser!.fullName} (${planned.priority} priority${planned.qualificationScore !== null ? `, score ${planned.qualificationScore}/100` : ''}): ${planned.previousRepName} (On Leave) → ${targetRep.fullName}. ${reason}${managerNotes ? ` Manager note: ${managerNotes}` : ''}`;

            const insertedAssignment = await tx
              .insert(assignments)
              .values({
                leadId,
                representativeId: targetRep.id,
                assignedByUserId: req.authUser!.id,
                assignmentMethod:
                  decisionType === 'approved_recommendation'
                    ? 'emergency_recommended'
                    : 'emergency_manual',
                status: 'active',
                emailDeliveryStatus: emailStatus,
                notes: assignmentNote,
              })
              .returning();

            const newAssignment = insertedAssignment[0];

            await tx
              .update(leads)
              .set({
                assignmentReason: assignmentNote,
                updatedAt: new Date(),
              })
              .where(eq(leads.id, leadId));

            await tx.insert(emergencyReassignments).values({
              leadId,
              inquiryId: planned.inquiryId,
              previousRepresentativeId: planned.previousRepId,
              newRepresentativeId: targetRep.id,
              recommendedRepresentativeId: planned.recommendedRepId,
              leadScore: planned.qualificationScore,
              leadPriority: planned.priority,
              decision: decisionType,
              reason,
              managerNotes,
              decidedByUserId: req.authUser!.id,
              assignmentId: newAssignment.id,
              isDemoScenario,
            });

            await tx.insert(notifications).values({
              userId: targetRep.userId,
              title: `Emergency Lead Reassignment (${planned.priority}): ${planned.orgName}`,
              message: `${req.authUser!.fullName} reassigned ${planned.orgName} (${planned.therapeuticArea}${planned.qualificationScore !== null ? `, score ${planned.qualificationScore}/100` : ''}) from ${planned.previousRepName} (On Leave) to you. ${reason} Notification channel: ${emailLabel}.`,
              category: 'assignment',
              relatedEntityType: 'lead',
              relatedEntityId: leadId,
            });

            return { targetRepName: targetRep.fullName };
          });

          executedResults.push({
            leadId,
            orgName: planned.orgName,
            priority: planned.priority,
            leadScore: planned.qualificationScore,
            action,
            previousRepName: planned.previousRepName,
            newRepName: outcome.targetRepName,
            status: 'reassigned',
            message: `${planned.orgName} reassigned from ${planned.previousRepName} to ${outcome.targetRepName}.`,
          });
        } catch (txErr) {
          executedResults.push({
            leadId,
            orgName: planned.orgName,
            priority: planned.priority,
            leadScore: planned.qualificationScore,
            action,
            previousRepName: planned.previousRepName,
            newRepName: null,
            status: 'error',
            message: txErr instanceof Error ? txErr.message : 'Failed to reassign lead.',
          });
        }
      }

      const anySuccess = executedResults.some(
        (r) => r.status === 'reassigned' || r.status === 'moved_to_unassigned'
      );
      const updatedOverview = await buildEmergencyReassignmentOverview();

      res.status(anySuccess ? 200 : 409).json({
        results: executedResults,
        emergencyReassignment: updatedOverview,
      });
    } catch (err) {
      console.error('Execute emergency reassignment error:', err);
      res.status(500).json({ error: 'Failed to execute emergency lead reassignment.' });
    }
  }
);

