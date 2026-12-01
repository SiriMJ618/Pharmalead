import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  organisations,
  products,
  representatives,
  roles,
  users,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runIdempotentSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runIdempotentSeed(): Promise<void> {
  // Ensure roles exist
  const roleSeeds = [
    {
      code: 'lead',
      name: 'Lead Organisation',
      description: 'External healthcare or life sciences buyer organisation submitting product inquiries.',
    },
    {
      code: 'sales_rep',
      name: 'Sales Representative',
      description: 'Authorised commercial representative managing assigned leads, stock enquiries, and quote requests.',
    },
    {
      code: 'manager',
      name: 'Commercial Manager',
      description: 'Regional commercial director overseeing lead assignments, duplicate alerts, analytics, and quotation approvals.',
    },
  ];

  for (const r of roleSeeds) {
    await db
      .insert(roles)
      .values(r)
      .onConflictDoNothing({ target: roles.code });
  }

  const allRoles = await db.select().from(roles);
  const roleMap = new Map(allRoles.map((r) => [r.code, r.id]));
  const leadRoleId = roleMap.get('lead')!;
  const repRoleId = roleMap.get('sales_rep')!;
  const managerRoleId = roleMap.get('manager')!;

  const existingUsers = await db.select({ total: count() }).from(users);
  if ((existingUsers[0]?.total ?? 0) > 0) {
    return;
  }

  // Seed Pharmaceutical Product Catalog
  await db
    .insert(products)
    .values([
      {
        sku: 'ONC-MAB-400',
        name: 'OncoShield Mab-400 Concentrate',
        formulation: 'Sterile IV Concentrate (100mg/vial)',
        category: 'Oncology Biologics',
        therapeuticArea: 'Oncology',
        unitOfMeasure: 'Vials (100mg)',
        regulatoryClass: 'Rx Cold-Chain (2-8°C)',
        availableStockQuantity: 640,
        verifiedSellingPrice: 1250,
        verifiedUnitCost: 720,
        pricingSource: 'demo_verified',
        erpStatus: 'Active Catalog',
        isDemoData: true,
      },
      {
        sku: 'CARD-AC-120',
        name: 'VascuGuard Factor Xa Inhibitor',
        formulation: 'Oral Film-Coated Tablet (20mg)',
        category: 'Cardiovascular Therapeutics',
        therapeuticArea: 'Cardiology',
        unitOfMeasure: 'Blister Packs (30s)',
        regulatoryClass: 'Rx Standard',
        availableStockQuantity: 2400,
        verifiedSellingPrice: 85,
        verifiedUnitCost: 50,
        pricingSource: 'demo_verified',
        erpStatus: 'Active Catalog',
        isDemoData: true,
      },
      {
        sku: 'DIAG-PCR-96',
        name: 'PathoScan Multiplex PCR Assay Kit',
        formulation: 'Lyophilized Multiplex PCR Reagent Kit',
        category: 'Diagnostic Reagents',
        therapeuticArea: 'Molecular Diagnostics',
        unitOfMeasure: '96-Test Kits',
        regulatoryClass: 'IVD Class C',
        availableStockQuantity: 320,
        verifiedSellingPrice: 640,
        verifiedUnitCost: null,
        pricingSource: 'demo_verified',
        erpStatus: 'Price Set (Cost Pending)',
        isDemoData: true,
      },
      {
        sku: 'IMM-INF-250',
        name: 'ImmunoBalance Infusion Solution',
        formulation: 'Preservative-Free IV Solution (250mg)',
        category: 'Immunology Biologics',
        therapeuticArea: 'Immunology',
        unitOfMeasure: 'Sterile Ampoules',
        regulatoryClass: 'Rx Cold-Chain (2-8°C)',
        availableStockQuantity: 410,
        verifiedSellingPrice: 920,
        verifiedUnitCost: 510,
        pricingSource: 'demo_verified',
        erpStatus: 'Active Catalog',
        isDemoData: true,
      },
      {
        sku: 'RESP-INH-60',
        name: 'PulmoClear Dual-Bronchodilator',
        formulation: 'Metered-Dose Dry Powder Inhaler (60 actuations)',
        category: 'Respiratory Care',
        therapeuticArea: 'Pulmonology',
        unitOfMeasure: 'Inhaler Units',
        regulatoryClass: 'Rx Standard',
        availableStockQuantity: null,
        verifiedSellingPrice: null,
        verifiedUnitCost: null,
        pricingSource: 'pending_pricing',
        erpStatus: 'Pending Verification',
        isDemoData: true,
      },
      {
        sku: 'INF-ABX-500',
        name: 'CephaMax Parenteral Formulary',
        formulation: 'Premixed IV Infusion Bag (500mL)',
        category: 'Hospital Anti-Infectives',
        therapeuticArea: 'Infectious Disease',
        unitOfMeasure: 'Infusion Bags (500mL)',
        regulatoryClass: 'Hospital Formulary',
        availableStockQuantity: null,
        verifiedSellingPrice: null,
        verifiedUnitCost: null,
        pricingSource: 'pending_pricing',
        erpStatus: 'Pending Verification',
        isDemoData: true,
      },
    ])
    .returning();

  // Seed Staff Demo Accounts (passwordHash null until claimed on first login or via env)
  const [managerUser, repUser1, repUser2, repUser3, repUser4, repUser5] = await db
    .insert(users)
    .values([
      {
        roleId: managerRoleId,
        fullName: 'Dr. Priya Nair',
        email: 'manager@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
      {
        roleId: repRoleId,
        fullName: 'Elena Vance',
        email: 'elena.vance@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
      {
        roleId: repRoleId,
        fullName: 'Marcus Chen',
        email: 'marcus.chen@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
      {
        roleId: repRoleId,
        fullName: 'Aarav Mehta',
        email: 'aarav.mehta@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
      {
        roleId: repRoleId,
        fullName: 'Vani',
        email: 'vani@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
      {
        roleId: repRoleId,
        fullName: 'Rohan Kulkarni',
        email: 'rohan.kulkarni@pharmalead.demo',
        passwordHash: null,
        isDemo: true,
      },
    ])
    .returning();

  const [rep1, rep2, rep3, rep4, rep5] = await db
    .insert(representatives)
    .values([
      {
        userId: repUser1.id,
        territory: 'Shimoga, India',
        therapeuticExpertise: 'Oncology, Immunology, Cardiology',
        maxCapacity: 12,
        availabilityStatus: 'available',
      },
      {
        userId: repUser2.id,
        territory: 'Bangalore, India',
        therapeuticExpertise: 'Molecular Diagnostics, Infectious Disease, Pulmonology',
        maxCapacity: 12,
        availabilityStatus: 'available',
      },
      {
        userId: repUser3.id,
        territory: 'Mumbai, India',
        therapeuticExpertise: 'Cardiology, Oncology, Hospital Anti-Infectives',
        maxCapacity: 12,
        availabilityStatus: 'available',
      },
      {
        userId: repUser4.id,
        territory: 'Shimoga, India',
        therapeuticExpertise: 'Oncology, Immunology, Cardiology',
        maxCapacity: 12,
        availabilityStatus: 'available',
      },
      {
        userId: repUser5.id,
        territory: 'Bangalore, India',
        therapeuticExpertise: 'Cardiology, Molecular Diagnostics, Infectious Disease',
        maxCapacity: 12,
        availabilityStatus: 'available',
      },
    ])
    .returning();

  // Seed Demo Lead Sandbox Organisation (no pre-seeded leads in manager/staff portals)
  const [orgMeridian] = await db
    .insert(organisations)
    .values([
      {
        name: 'Meridian General Hospital',
        orgType: 'hospital',
        territory: 'North America East',
        contactEmail: 'procurement@meridianhospital.demo',
        phone: '+1-617-555-0142',
      },
    ])
    .returning();

  await db.insert(users).values([
    {
      roleId: leadRoleId,
      organisationId: orgMeridian.id,
      fullName: 'Sarah Jenkins',
      email: 'procurement@meridianhospital.demo',
      isDemo: true,
    },
  ]);
}
