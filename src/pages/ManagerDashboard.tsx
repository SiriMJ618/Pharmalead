import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Package,
  Pencil,
  Plus,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { PortalShell, type PortalNavItem } from '../components/PortalShell';
import { useAuth } from '../context/AuthContext';
import type {
  ApprovalRecord,
  EmergencyAffectedLead,
  EmergencyReassignmentOverview,
  ManagerLeadItem,
  ManagerRepSummary,
  ManagerStockVerificationItem,
  NotificationItem,
  ProductItem,
  QuotationItem,
  RepresentativeAvailabilityStatus,
  ScoringConfigSummary,
  SessionUser,
  StockVerificationStatus,
} from '../types';

interface ManagerDashboardProps {
  user: SessionUser;
  onLogout: () => void;
}

interface ManagerAnalytics {
  totalLeads: number;
  unassignedLeads: number;
  duplicateAlerts: number;
  pendingQuotations: number;
  pendingStockVerifications?: number;
  onLeaveRepsCount?: number;
  emergencyAffectedLeadsCount?: number;
  stageCounts: Record<string, number>;
  scoreCategoryCounts?: {
    Hot: number;
    Warm: number;
    Cold: number;
    Provisional: number;
  };
}

const STAGE_ORDER = [
  { key: 'new_inquiry', label: 'New Inquiry' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'proposal_review', label: 'Proposal Review' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'closed_won', label: 'Closed Won' },
  { key: 'closed_lost', label: 'Closed Lost' },
];

function getVerificationStatusBadge(status: StockVerificationStatus | string) {
  switch (status) {
    case 'verified':
      return {
        label: 'Verified',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        className: 'bg-red-50 text-red-800 border-red-200',
      };
    case 'clarification_requested':
      return {
        label: 'Clarification Requested',
        className: 'bg-amber-50 text-amber-800 border-amber-300',
      };
    default:
      return {
        label: 'Pending Verification',
        className: 'bg-blue-50 text-blue-800 border-blue-200',
      };
  }
}

function getAvailabilityBadge(status: string) {
  switch (status) {
    case 'on_leave':
      return {
        label: 'On Leave',
        className: 'bg-red-50 text-red-800 border-red-200',
      };
    case 'unavailable':
      return {
        label: 'Unavailable',
        className: 'bg-amber-50 text-amber-800 border-amber-300',
      };
    default:
      return {
        label: 'Available',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
  }
}

function getPriorityBadge(priority: string) {
  switch (priority) {
    case 'Hot':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'Warm':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Cold':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function ManagerDashboard({ user, onLogout }: ManagerDashboardProps) {
  const { apiFetch } = useAuth();
  const [activeTab, setActiveTab] = useState<
    | 'leads'
    | 'catalog'
    | 'verifications'
    | 'emergency'
    | 'reps'
    | 'duplicates'
    | 'quotations'
    | 'analytics'
  >('leads');

  const [leads, setLeads] = useState<ManagerLeadItem[]>([]);
  const [reps, setReps] = useState<ManagerRepSummary[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [stockVerifications, setStockVerifications] = useState<ManagerStockVerificationItem[]>([]);
  const [emergencyData, setEmergencyData] = useState<EmergencyReassignmentOverview | null>(null);
  const [scoringConfig, setScoringConfig] = useState<ScoringConfigSummary | null>(null);
  const [emailServiceConfigured, setEmailServiceConfigured] = useState(false);
  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [analytics, setAnalytics] = useState<ManagerAnalytics>({
    totalLeads: 0,
    unassignedLeads: 0,
    duplicateAlerts: 0,
    pendingQuotations: 0,
    pendingStockVerifications: 0,
    onLeaveRepsCount: 0,
    emergencyAffectedLeadsCount: 0,
    stageCounts: {},
  });
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Assignment modal/inline selection state
  const [assigningLeadId, setAssigningLeadId] = useState<number | null>(null);
  const [selectedRepId, setSelectedRepId] = useState<string>('');
  const [assignNotes, setAssignNotes] = useState('');
  const [expandedLeadId, setExpandedLeadId] = useState<number | null>(null);
  const [pricingDrafts, setPricingDrafts] = useState<
    Record<number, { price: string; cost: string }>
  >({});

  // Quotation, Stock Verification & Emergency Reassignment decision state
  const [decisionComments, setDecisionComments] = useState<Record<number, string>>({});
  const [verificationComments, setVerificationComments] = useState<Record<number, string>>({});
  const [emergencyTargetDraft, setEmergencyTargetDraft] = useState<Record<number, string>>({});
  const [emergencyNotesDraft, setEmergencyNotesDraft] = useState<Record<number, string>>({});
  const [updatingRepId, setUpdatingRepId] = useState<number | null>(null);
  const [executingEmergency, setExecutingEmergency] = useState(false);

  // Lead filters
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [queueFilter, setQueueFilter] = useState<'all' | 'unassigned'>('all');

  // Demo Product Catalog Add/Edit state
  const [newProductForm, setNewProductForm] = useState({
    name: '',
    formulation: '',
    sku: '',
    unitOfMeasure: '',
    category: 'Pharmaceutical Catalog',
    therapeuticArea: '',
    regulatoryClass: 'Rx Standard',
    availableStockQuantity: '',
    verifiedSellingPrice: '',
    verifiedUnitCost: '',
  });
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [editProductForm, setEditProductForm] = useState({
    name: '',
    formulation: '',
    sku: '',
    unitOfMeasure: '',
    category: '',
    therapeuticArea: '',
    regulatoryClass: '',
    availableStockQuantity: '',
    verifiedSellingPrice: '',
    verifiedUnitCost: '',
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mgrRes, notifRes] = await Promise.all([
        apiFetch<{
          leads: ManagerLeadItem[];
          representatives: ManagerRepSummary[];
          products: ProductItem[];
          stockVerifications: ManagerStockVerificationItem[];
          emergencyReassignment?: EmergencyReassignmentOverview;
          scoringConfig?: ScoringConfigSummary;
          emailServiceConfigured: boolean;
          quotations: QuotationItem[];
          approvals: ApprovalRecord[];
          analytics: ManagerAnalytics;
        }>('/api/manager/overview'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      const nextLeads = Array.isArray(mgrRes?.leads) ? mgrRes.leads : [];
      const nextReps = Array.isArray(mgrRes?.representatives) ? mgrRes.representatives : [];
      const nextProducts = Array.isArray(mgrRes?.products) ? mgrRes.products : [];
      const nextStockVerifications = Array.isArray(mgrRes?.stockVerifications)
        ? mgrRes.stockVerifications
        : [];
      const nextEmergency = mgrRes?.emergencyReassignment ?? null;
      setLeads(nextLeads);
      setReps(nextReps);
      setProducts(nextProducts);
      setStockVerifications(nextStockVerifications);
      setEmergencyData(nextEmergency);
      setScoringConfig(mgrRes?.scoringConfig ?? null);
      setEmailServiceConfigured(Boolean(mgrRes?.emailServiceConfigured));
      setQuotations(Array.isArray(mgrRes?.quotations) ? mgrRes.quotations : []);
      setApprovals(Array.isArray(mgrRes?.approvals) ? mgrRes.approvals : []);
      setAnalytics(
        mgrRes?.analytics ?? {
          totalLeads: 0,
          unassignedLeads: 0,
          duplicateAlerts: 0,
          pendingQuotations: 0,
          pendingStockVerifications: 0,
          onLeaveRepsCount: 0,
          emergencyAffectedLeadsCount: 0,
          stageCounts: {},
        }
      );
      setNotifications(Array.isArray(notifRes?.notifications) ? notifRes.notifications : []);
      const nextDrafts: Record<number, { price: string; cost: string }> = {};
      for (const p of nextProducts) {
        nextDrafts[p.id] = {
          price: p.verifiedSellingPrice != null ? String(p.verifiedSellingPrice) : '',
          cost: p.verifiedUnitCost != null ? String(p.verifiedUnitCost) : '',
        };
      }
      setPricingDrafts(nextDrafts);
      if (nextEmergency?.affectedLeads) {
        setEmergencyTargetDraft((prev) => {
          const updated = { ...prev };
          for (const item of nextEmergency.affectedLeads) {
            if (updated[item.leadId] === undefined) {
              updated[item.leadId] = item.recommendedRepId ? String(item.recommendedRepId) : '';
            }
          }
          return updated;
        });
      }
      const firstAvailableRep = nextReps.find((r) => r.availabilityStatus === 'available') ?? nextReps[0];
      if (firstAvailableRep && !selectedRepId) {
        setSelectedRepId(String(firstAvailableRep.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load manager overview.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, selectedRepId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleMarkRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' }).catch(() => null);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  };

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => null);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const handleAssignLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningLeadId || !selectedRepId) return;
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ emailStatusLabel: string }>(
        `/api/manager/leads/${assigningLeadId}/assign`,
        {
          method: 'POST',
          body: JSON.stringify({
            representativeId: Number(selectedRepId),
            notes: assignNotes,
          }),
        }
      );
      setFeedback(
        `Lead #${assigningLeadId} assigned and in-app notification sent (Email: ${res.emailStatusLabel}).`
      );
      setAssigningLeadId(null);
      setAssignNotes('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed.');
    }
  };

  const handleSaveProductPricing = async (productId: number) => {
    const draft = pricingDrafts[productId] || { price: '', cost: '' };
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ recalculatedCount: number }>(
        `/api/manager/products/${productId}/pricing`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            verifiedSellingPrice: draft.price.trim() === '' ? null : Number(draft.price),
            verifiedUnitCost: draft.cost.trim() === '' ? null : Number(draft.cost),
          }),
        }
      );
      setFeedback(
        `Verified product pricing updated. Recalculated ${res.recalculatedCount} linked inquiry score(s).`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update product pricing.');
    }
  };

  const handleResolveDuplicate = async (leadId: number) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/manager/leads/${leadId}/resolve-duplicate`, {
        method: 'POST',
        body: JSON.stringify({
          resolution: 'Reviewed by Commercial Manager and cleared from duplicate queue.',
        }),
      });
      setFeedback(`Duplicate alert for Lead #${leadId} cleared.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear duplicate alert.');
    }
  };

  const handleQuotationDecision = async (
    quotationId: number,
    decision: 'approved' | 'rejected' | 'info_requested'
  ) => {
    setError(null);
    setFeedback(null);
    const comments = (decisionComments[quotationId] || '').trim();
    if (!comments) {
      setError('Please enter reviewer comments before recording a quotation decision.');
      return;
    }
    try {
      await apiFetch(`/api/manager/quotations/${quotationId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, comments }),
      });
      setFeedback(
        decision === 'approved'
          ? 'Quotation approved (commercial terms authorized only — this is not a confirmed order; email dispatch pending SMTP).'
          : 'Quotation decision recorded and sales representative notified.'
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record decision.');
    }
  };

  const handleStockVerificationDecision = async (
    verificationId: number,
    decision: 'verified' | 'rejected' | 'clarification_requested'
  ) => {
    setError(null);
    setFeedback(null);
    const comments = (verificationComments[verificationId] || '').trim();
    if ((decision === 'rejected' || decision === 'clarification_requested') && !comments) {
      setError(
        decision === 'rejected'
          ? 'Please enter a rejection reason before rejecting this verification request.'
          : 'Please enter the additional information needed before requesting clarification.'
      );
      return;
    }
    try {
      await apiFetch(`/api/manager/stock-verifications/${verificationId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, comments }),
      });
      setVerificationComments((prev) => ({ ...prev, [verificationId]: '' }));
      setFeedback(
        decision === 'verified'
          ? `Stock & pricing verification #${verificationId} marked Verified (demo data only — live ERP integration pending) and sales representative notified.`
          : decision === 'rejected'
          ? `Stock & pricing verification #${verificationId} rejected and comments sent to the sales representative.`
          : `Clarification requested for stock & pricing verification #${verificationId} and sales representative notified.`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record verification decision.');
    }
  };

  const handleCreateDemoProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ product: ProductItem }>('/api/manager/products', {
        method: 'POST',
        body: JSON.stringify({
          name: newProductForm.name,
          formulation: newProductForm.formulation,
          sku: newProductForm.sku,
          unitOfMeasure: newProductForm.unitOfMeasure,
          category: newProductForm.category,
          therapeuticArea: newProductForm.therapeuticArea,
          regulatoryClass: newProductForm.regulatoryClass,
          availableStockQuantity:
            newProductForm.availableStockQuantity.trim() === ''
              ? null
              : Number(newProductForm.availableStockQuantity),
          verifiedSellingPrice:
            newProductForm.verifiedSellingPrice.trim() === ''
              ? null
              : Number(newProductForm.verifiedSellingPrice),
          verifiedUnitCost:
            newProductForm.verifiedUnitCost.trim() === ''
              ? null
              : Number(newProductForm.verifiedUnitCost),
        }),
      });
      setFeedback(`Added demo product ${res.product.sku} (${res.product.name}) to PostgreSQL.`);
      setNewProductForm({
        name: '',
        formulation: '',
        sku: '',
        unitOfMeasure: '',
        category: 'Pharmaceutical Catalog',
        therapeuticArea: '',
        regulatoryClass: 'Rx Standard',
        availableStockQuantity: '',
        verifiedSellingPrice: '',
        verifiedUnitCost: '',
      });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add demo product.');
    }
  };

  const startEditProduct = (p: ProductItem) => {
    setEditingProductId(p.id);
    setEditProductForm({
      name: p.name,
      formulation: p.formulation || '',
      sku: p.sku,
      unitOfMeasure: p.unitOfMeasure,
      category: p.category,
      therapeuticArea: p.therapeuticArea,
      regulatoryClass: p.regulatoryClass,
      availableStockQuantity:
        p.availableStockQuantity !== null && p.availableStockQuantity !== undefined
          ? String(p.availableStockQuantity)
          : '',
      verifiedSellingPrice:
        p.verifiedSellingPrice !== null && p.verifiedSellingPrice !== undefined
          ? String(p.verifiedSellingPrice)
          : '',
      verifiedUnitCost:
        p.verifiedUnitCost !== null && p.verifiedUnitCost !== undefined
          ? String(p.verifiedUnitCost)
          : '',
    });
  };

  const handleSaveEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProductId) return;
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ product: ProductItem; recalculatedCount: number }>(
        `/api/manager/products/${editingProductId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: editProductForm.name,
            formulation: editProductForm.formulation,
            sku: editProductForm.sku,
            unitOfMeasure: editProductForm.unitOfMeasure,
            category: editProductForm.category,
            therapeuticArea: editProductForm.therapeuticArea,
            regulatoryClass: editProductForm.regulatoryClass,
            availableStockQuantity:
              editProductForm.availableStockQuantity.trim() === ''
                ? null
                : Number(editProductForm.availableStockQuantity),
            verifiedSellingPrice:
              editProductForm.verifiedSellingPrice.trim() === ''
                ? null
                : Number(editProductForm.verifiedSellingPrice),
            verifiedUnitCost:
              editProductForm.verifiedUnitCost.trim() === ''
                ? null
                : Number(editProductForm.verifiedUnitCost),
          }),
        }
      );
      setFeedback(
        `Updated demo product ${res.product.sku}. Recalculated ${res.recalculatedCount} linked inquiry score(s).`
      );
      setEditingProductId(null);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update demo product.');
    }
  };

  const handleUpdateRepAvailability = async (
    repId: number,
    availabilityStatus: RepresentativeAvailabilityStatus
  ) => {
    setUpdatingRepId(repId);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        representative: { fullName: string; availabilityStatus: string };
        affectedActiveLeadCount: number;
      }>(`/api/manager/representatives/${repId}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({ availabilityStatus }),
      });
      const label = getAvailabilityBadge(res.representative.availabilityStatus).label;
      setFeedback(
        availabilityStatus === 'on_leave'
          ? `${res.representative.fullName} marked On Leave and excluded from future lead assignments (${res.affectedActiveLeadCount} active lead(s) preserved and queued for manager emergency reassignment review).`
          : `${res.representative.fullName} availability updated to ${label}.`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update representative availability.');
    } finally {
      setUpdatingRepId(null);
    }
  };

  const handleExecuteEmergencyDecision = async (
    leadItem: EmergencyAffectedLead,
    action: 'approve_recommended' | 'manual_select' | 'move_to_unassigned'
  ) => {
    setExecutingEmergency(true);
    setError(null);
    setFeedback(null);
    try {
      const targetStr = emergencyTargetDraft[leadItem.leadId] ?? '';
      const targetRepresentativeId =
        action === 'approve_recommended'
          ? leadItem.recommendedRepId
          : action === 'manual_select'
          ? Number(targetStr)
          : null;

      if (action === 'manual_select' && (!targetRepresentativeId || !Number.isInteger(targetRepresentativeId))) {
        setError('Please select an eligible available representative before applying manual reassignment.');
        setExecutingEmergency(false);
        return;
      }

      const res = await apiFetch<{
        results: Array<{ status: string; message: string }>;
      }>('/api/manager/emergency-reassignment/execute', {
        method: 'POST',
        body: JSON.stringify({
          decisions: [
            {
              leadId: leadItem.leadId,
              action,
              targetRepresentativeId,
              managerNotes: (emergencyNotesDraft[leadItem.leadId] || '').trim(),
              isDemoScenario: true,
            },
          ],
        }),
      });

      const firstResult = res.results?.[0];
      if (firstResult?.status === 'error') {
        setError(firstResult.message);
      } else {
        setFeedback(firstResult?.message || 'Emergency reassignment recorded.');
        setEmergencyNotesDraft((prev) => ({ ...prev, [leadItem.leadId]: '' }));
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute emergency reassignment.');
    } finally {
      setExecutingEmergency(false);
    }
  };

  const handleApproveAllRecommended = async () => {
    const recommendedItems = (emergencyData?.affectedLeads ?? []).filter(
      (item) => item.canAutoReassign && item.recommendedRepId !== null
    );
    if (recommendedItems.length === 0) return;

    setExecutingEmergency(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        results: Array<{ status: string; message: string }>;
      }>('/api/manager/emergency-reassignment/execute', {
        method: 'POST',
        body: JSON.stringify({
          decisions: recommendedItems.map((item) => ({
            leadId: item.leadId,
            action: 'approve_recommended',
            targetRepresentativeId: item.recommendedRepId,
            managerNotes: (emergencyNotesDraft[item.leadId] || '').trim(),
            isDemoScenario: true,
          })),
        }),
      });
      const okCount = (res.results || []).filter((r) => r.status === 'reassigned').length;
      const errMsgs = (res.results || [])
        .filter((r) => r.status === 'error')
        .map((r) => r.message);
      if (okCount > 0) {
        setFeedback(
          `Approved and reassigned ${okCount} lead(s) in Hot → Warm → Cold priority order. Newly assigned representatives have been notified.`
        );
      }
      if (errMsgs.length > 0) {
        setError(errMsgs.join(' '));
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve recommended reassignments.');
    } finally {
      setExecutingEmergency(false);
    }
  };

  const duplicateLeads = leads.filter((l) => l.duplicateFlag);
  const unassignedLeadsList = leads.filter((l) => !l.assignedRepId);
  const filteredLeads = leads.filter((l) => {
    if (queueFilter === 'unassigned' && l.assignedRepId !== null) return false;
    if (stageFilter !== 'all' && l.opportunityStage !== stageFilter) return false;
    return true;
  });

  const navItems: PortalNavItem[] = [
    {
      id: 'leads',
      label: 'All Leads & Routing',
      icon: <Users className="w-4 h-4" />,
      badgeCount: analytics.totalLeads,
    },
    {
      id: 'catalog',
      label: 'Product Catalog',
      icon: <Package className="w-4 h-4" />,
      badgeCount: products.length,
    },
    {
      id: 'verifications',
      label: 'Stock & Pricing Verification Requests',
      icon: <ClipboardCheck className="w-4 h-4" />,
      badgeCount: analytics.pendingStockVerifications ?? 0,
    },
    {
      id: 'emergency',
      label: 'Emergency Reassignment',
      icon: <ShieldAlert className="w-4 h-4" />,
      badgeCount:
        analytics.emergencyAffectedLeadsCount ??
        emergencyData?.summary.awaitingReassignmentCount ??
        0,
    },
    {
      id: 'reps',
      label: 'Rep Workload',
      icon: <Users className="w-4 h-4" />,
      badgeCount: reps.length,
    },
    {
      id: 'duplicates',
      label: 'Duplicate Alerts',
      icon: <AlertTriangle className="w-4 h-4" />,
      badgeCount: duplicateLeads.length,
    },
    {
      id: 'quotations',
      label: 'Quotation Approvals',
      icon: <FileCheck2 className="w-4 h-4" />,
      badgeCount: analytics.pendingQuotations,
    },
    {
      id: 'analytics',
      label: 'Pipeline Analytics',
      icon: <BarChart3 className="w-4 h-4" />,
    },
  ];

  return (
    <PortalShell
      user={user}
      portalLabel="Commercial Manager Dashboard"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as typeof activeTab)}
      notifications={notifications}
      onMarkNotificationRead={handleMarkRead}
      onMarkAllNotificationsRead={handleMarkAllRead}
      onLogout={onLogout}
    >
      {/* Manager Header & 4-KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-xl mb-6 overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-blue-700">Executive Commercial Governance</p>
            <h1 className="mt-1 font-display font-bold text-2xl text-slate-900">
              {user.fullName} — Regional Pipeline &amp; Approvals
            </h1>
          </div>
          <p className="text-xs text-slate-500">
            Rule-based scoring &amp; intelligent routing active · Email notifications:{' '}
            {emailServiceConfigured ? 'Pending SMTP queue' : 'Email not configured'}
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs text-slate-500">Authorised Leads</p>
            <p className="mt-1 font-mono-tabular font-bold text-2xl text-slate-900">
              {analytics.totalLeads}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs text-slate-500">Unassigned Queue</p>
            <p className="mt-1 font-mono-tabular font-bold text-2xl text-blue-700">
              {analytics.unassignedLeads}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs text-slate-500">Duplicate Lead Alerts</p>
            <p className="mt-1 font-mono-tabular font-bold text-2xl text-amber-700">
              {analytics.duplicateAlerts}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs text-slate-500">Pending Quotations</p>
            <p className="mt-1 font-mono-tabular font-bold text-2xl text-slate-900">
              {analytics.pendingQuotations}
            </p>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {feedback && (
        <div className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading manager analytics...
        </div>
      ) : activeTab === 'leads' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                All Authorised Leads, Scores &amp; Routing Queue
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Transparent rule-based scoring (0–100), business potential estimates, and
                territory/expertise salesperson assignment.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setQueueFilter('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    queueFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Leads ({leads.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueFilter('unassigned')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    queueFilter === 'unassigned'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Unassigned Queue ({unassignedLeadsList.length})
                </button>
              </div>
              <select
                aria-label="Filter leads by stage"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Opportunity Stages</option>
                {STAGE_ORDER.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {assigningLeadId !== null && (
            <form
              onSubmit={handleAssignLead}
              className="p-5 bg-blue-50/70 border-b border-blue-200 flex flex-col md:flex-row md:items-end gap-4"
            >
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-800 mb-1">
                  Assign / Reassign Lead #{assigningLeadId} to Representative
                </label>
                <select
                  value={selectedRepId}
                  onChange={(e) => setSelectedRepId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {reps.map((r) => {
                    const isEligible =
                      r.availabilityStatus === 'available' && r.activeLeadCount < r.maxCapacity;
                    return (
                      <option key={r.id} value={r.id} disabled={!isEligible}>
                        {r.fullName} — {r.territory} ({r.activeLeadCount}/{r.maxCapacity} active,{' '}
                        {getAvailabilityBadge(r.availabilityStatus).label}
                        {!isEligible ? ' — Ineligible' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-800 mb-1">
                  Reassignment Reason / Notes
                </label>
                <input
                  type="text"
                  value={assignNotes}
                  onChange={(e) => setAssignNotes(e.target.value)}
                  placeholder="Optional routing instructions..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Confirm Assignment
                </button>
                <button
                  type="button"
                  onClick={() => setAssigningLeadId(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Organisation &amp; Inquiry</th>
                  <th className="py-3 px-4">Territory &amp; Therapy</th>
                  <th className="py-3 px-4">Score &amp; Business Potential</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">Assignment</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 px-4 text-center text-sm text-slate-500">
                      {queueFilter === 'unassigned'
                        ? 'No leads are currently waiting in the Unassigned queue.'
                        : 'No leads match the selected filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => {
                    const isExpanded = expandedLeadId === lead.id;
                    const bpStatusLabel =
                      lead.businessPotentialStatus === 'gross_profit_verified'
                        ? 'Gross profit verified'
                        : lead.businessPotentialStatus === 'order_value_proxy'
                        ? 'Order value proxy'
                        : 'Pending pricing';
                    const catTone =
                      lead.scoreCategory === 'Hot'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : lead.scoreCategory === 'Warm'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200';
                    return (
                      <React.Fragment key={lead.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="py-3.5 px-4 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {lead.referenceCode && (
                                <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                                  {lead.referenceCode}
                                </span>
                              )}
                              <p className="font-semibold text-slate-900">{lead.orgName}</p>
                            </div>
                            <p className="text-xs text-slate-700 mt-0.5">
                              {lead.productInterest || 'N/A'}
                              {lead.quantity !== null
                                ? ` · ${lead.quantity.toLocaleString()} ${lead.unit || ''}`
                                : ''}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {lead.orgType.replace(/_/g, ' ')} · {lead.contactName}
                              {lead.duplicateFlag ? ' · Duplicate Alert' : ''}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <p className="text-slate-800">{lead.territory}</p>
                            <p className="text-xs text-slate-500 mt-0.5">{lead.therapeuticArea}</p>
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            {lead.qualificationScore !== null ? (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono-tabular font-semibold text-blue-700">
                                    {lead.qualificationScore}/100
                                  </span>
                                  {lead.scoreCategory && (
                                    <span
                                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${catTone}`}
                                    >
                                      {lead.scoreCategory}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-600">
                                  {bpStatusLabel}
                                  {lead.isScoreProvisional ? ' · Provisional' : ''}
                                </p>
                                {lead.estimatedOrderValue !== null && (
                                  <p className="text-[11px] font-mono-tabular text-slate-600">
                                    Value: ₹{lead.estimatedOrderValue.toLocaleString('en-IN')}
                                    {lead.estimatedGrossProfit !== null
                                      ? ` · Profit: ₹${lead.estimatedGrossProfit.toLocaleString('en-IN')}`
                                      : ''}
                                  </p>
                                )}
                                {(lead.scoreBreakdown ||
                                  (lead.assignmentHistory && lead.assignmentHistory.length > 0)) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedLeadId(isExpanded ? null : lead.id)
                                    }
                                    className="text-[11px] font-medium text-blue-700 hover:underline"
                                  >
                                    {isExpanded ? 'Hide breakdown & history' : 'View breakdown & history'}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div>
                                <span className="text-xs font-medium text-slate-700">
                                  Pending pricing
                                </span>
                                <p className="text-xs text-slate-500">Not scored</p>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 align-top capitalize text-slate-700">
                            {lead.opportunityStage.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            {lead.assignedRepName ? (
                              <div>
                                <p className="font-medium text-slate-900">
                                  {lead.assignedRepName}
                                </p>
                                <p className="text-xs text-slate-500 capitalize">
                                  {lead.assignmentMethod?.replace(/_/g, ' ')}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Email:{' '}
                                  {lead.emailDeliveryStatus === 'email_not_configured'
                                    ? 'Email not configured'
                                    : 'Pending'}
                                </p>
                              </div>
                            ) : (
                              <div>
                                <span className="text-xs font-semibold text-amber-700">
                                  Unassigned Queue
                                </span>
                                {lead.assignmentReason && (
                                  <p className="text-[11px] text-slate-500 mt-0.5 max-w-[200px]">
                                    {lead.assignmentReason}
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 align-top text-right">
                            <button
                              type="button"
                              onClick={() => setAssigningLeadId(lead.id)}
                              className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md whitespace-nowrap"
                            >
                              {lead.assignedRepId ? 'Reassign' : 'Assign Rep'}
                            </button>
                          </td>
                        </tr>
                        {isExpanded && (lead.scoreBreakdown || (lead.assignmentHistory && lead.assignmentHistory.length > 0)) && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={6} className="px-6 py-4 text-xs text-slate-700 space-y-3">
                              {lead.scoreBreakdown && (
                                <>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="font-semibold text-slate-900">
                                      Score Breakdown &amp; Explanation
                                    </p>
                                    <p className="text-slate-600">{lead.scoreBreakdown.explanation}</p>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
                                    <div className="p-2.5 rounded bg-white border border-slate-200">
                                      <p className="text-slate-500">Business Potential</p>
                                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                        {lead.scoreBreakdown.businessPotential.score} / 40
                                      </p>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {bpStatusLabel}
                                      </p>
                                    </div>
                                    <div className="p-2.5 rounded bg-white border border-slate-200">
                                      <p className="text-slate-500">Purchase Intent</p>
                                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                        {lead.scoreBreakdown.purchaseIntent.score} / 20
                                      </p>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {lead.scoreBreakdown.purchaseIntent.value.replace(/_/g, ' ')}
                                      </p>
                                    </div>
                                    <div className="p-2.5 rounded bg-white border border-slate-200">
                                      <p className="text-slate-500">Timeline</p>
                                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                        {lead.scoreBreakdown.purchaseTimeline.score} / 15
                                      </p>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {lead.scoreBreakdown.purchaseTimeline.value}
                                      </p>
                                    </div>
                                    <div className="p-2.5 rounded bg-white border border-slate-200">
                                      <p className="text-slate-500">Quantity</p>
                                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                        {lead.scoreBreakdown.quantity.score} / 10
                                      </p>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {lead.scoreBreakdown.quantity.value.toLocaleString()} units
                                      </p>
                                    </div>
                                    <div className="p-2.5 rounded bg-white border border-slate-200">
                                      <p className="text-slate-500">Engagement</p>
                                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                        {lead.scoreBreakdown.engagement.score} / 15
                                      </p>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {lead.scoreBreakdown.engagement.label}
                                      </p>
                                    </div>
                                  </div>
                                </>
                              )}
                              {lead.assignmentReason && (
                                <p className="text-[11px] text-slate-600 pt-1">
                                  <span className="font-medium text-slate-800">Routing note: </span>
                                  {lead.assignmentReason}
                                </p>
                              )}
                              {lead.assignmentHistory && lead.assignmentHistory.length > 0 && (
                                <div className="pt-2 border-t border-slate-200">
                                  <p className="font-semibold text-slate-900 mb-1.5">
                                    Assignment &amp; Reassignment Audit Log
                                  </p>
                                  <div className="space-y-1.5">
                                    {lead.assignmentHistory.map((item) => (
                                      <div
                                        key={item.id}
                                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-white border border-slate-200 text-[11px]"
                                      >
                                        <div>
                                          <span className="font-semibold text-slate-900">
                                            {item.repName}
                                          </span>{' '}
                                          <span className="capitalize text-slate-600">
                                            ({item.assignmentMethod.replace(/_/g, ' ')} · {item.status})
                                          </span>
                                          {item.notes && (
                                            <p className="text-slate-600 mt-0.5">{item.notes}</p>
                                          )}
                                        </div>
                                        <div className="text-right text-slate-500 font-mono-tabular">
                                          <p>{new Date(item.assignedAt).toLocaleString()}</p>
                                          <p>
                                            Email:{' '}
                                            {item.emailDeliveryStatus === 'email_not_configured'
                                              ? 'Email not configured'
                                              : item.emailDeliveryStatus}
                                          </p>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : activeTab === 'catalog' ? (
        <div className="space-y-6">
          {/* Add New Demo Product */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900 flex items-center gap-2">
                  <Plus className="w-4 h-4 text-blue-700" />
                  Add Demo Product to Catalog
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  All records below are demo catalog data stored in PostgreSQL and available across
                  catalog matching, verification requests, quotations, and lead scoring. Live ERP
                  inventory integration is pending.
                </p>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                Demo Data · Live ERP Integration Pending
              </span>
            </div>

            <form onSubmit={handleCreateDemoProduct} className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={newProductForm.name}
                  onChange={(e) => setNewProductForm((s) => ({ ...s, name: e.target.value }))}
                  placeholder="e.g. BioTarget Peg-300"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Formulation *</label>
                <input
                  type="text"
                  required
                  value={newProductForm.formulation}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, formulation: e.target.value }))
                  }
                  placeholder="e.g. Prefilled Syringe 6mg/0.6mL"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU *</label>
                <input
                  type="text"
                  required
                  value={newProductForm.sku}
                  onChange={(e) => setNewProductForm((s) => ({ ...s, sku: e.target.value }))}
                  placeholder="e.g. ONC-PEG-300"
                  className="w-full px-3 py-2 text-sm font-mono-tabular uppercase border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Unit of Sale *</label>
                <input
                  type="text"
                  required
                  value={newProductForm.unitOfMeasure}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, unitOfMeasure: e.target.value }))
                  }
                  placeholder="e.g. Syringes (0.6mL)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Therapeutic Area *</label>
                <input
                  type="text"
                  required
                  value={newProductForm.therapeuticArea}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, therapeuticArea: e.target.value }))
                  }
                  placeholder="e.g. Oncology"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category</label>
                <input
                  type="text"
                  value={newProductForm.category}
                  onChange={(e) => setNewProductForm((s) => ({ ...s, category: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Demo Stock Qty
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={newProductForm.availableStockQuantity}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, availableStockQuantity: e.target.value }))
                  }
                  placeholder="Blank = Pending verification"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Demo Unit Selling Price (₹)
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={newProductForm.verifiedSellingPrice}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, verifiedSellingPrice: e.target.value }))
                  }
                  placeholder="Blank = Pending verification"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Internal Unit Cost (₹ · Staff Only)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newProductForm.verifiedUnitCost}
                  onChange={(e) =>
                    setNewProductForm((s) => ({ ...s, verifiedUnitCost: e.target.value }))
                  }
                  placeholder="Optional internal cost"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Add Demo Product
                </button>
              </div>
            </form>
          </section>

          {/* Edit Demo Product Form */}
          {editingProductId !== null && (
            <section className="bg-blue-50/60 border border-blue-200 rounded-xl p-6">
              <div className="pb-3 border-b border-blue-200 flex items-center justify-between">
                <h3 className="font-display font-semibold text-sm text-slate-900">
                  Edit Demo Product #{editingProductId}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingProductId(null)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>
              <form onSubmit={handleSaveEditProduct} className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Product Name</label>
                  <input
                    type="text"
                    required
                    value={editProductForm.name}
                    onChange={(e) => setEditProductForm((s) => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Formulation</label>
                  <input
                    type="text"
                    required
                    value={editProductForm.formulation}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, formulation: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">SKU</label>
                  <input
                    type="text"
                    required
                    value={editProductForm.sku}
                    onChange={(e) => setEditProductForm((s) => ({ ...s, sku: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular uppercase border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Unit of Sale</label>
                  <input
                    type="text"
                    required
                    value={editProductForm.unitOfMeasure}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, unitOfMeasure: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Therapeutic Area</label>
                  <input
                    type="text"
                    required
                    value={editProductForm.therapeuticArea}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, therapeuticArea: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={editProductForm.category}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, category: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Demo Stock Qty</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={editProductForm.availableStockQuantity}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, availableStockQuantity: e.target.value }))
                    }
                    placeholder="Blank = Pending"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Demo Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={editProductForm.verifiedSellingPrice}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, verifiedSellingPrice: e.target.value }))
                    }
                    placeholder="Blank = Pending"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Internal Unit Cost (₹ · Staff Only)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editProductForm.verifiedUnitCost}
                    onChange={(e) =>
                      setEditProductForm((s) => ({ ...s, verifiedUnitCost: e.target.value }))
                    }
                    placeholder="Optional"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="flex-1 py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Product Catalog Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Demo Stock &amp; Pricing Catalog ({products.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Staff-only internal unit costs are restricted from lead accounts.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Product &amp; Formulation</th>
                    <th className="py-3 px-4">SKU &amp; Unit of Sale</th>
                    <th className="py-3 px-4 text-right">Demo Stock</th>
                    <th className="py-3 px-4 text-right">Demo Price (₹)</th>
                    <th className="py-3 px-4 text-right">Internal Cost (₹ · Staff)</th>
                    <th className="py-3 px-4">Last Updated</th>
                    <th className="py-3 px-4 text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {products.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">{p.name}</p>
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                            DEMO DATA
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">{p.formulation}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {p.therapeuticArea} · {p.category}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-mono-tabular text-xs font-semibold text-blue-700">
                          {p.sku}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">{p.unitOfMeasure}</p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono-tabular">
                        {p.availableStockQuantity !== null && p.availableStockQuantity !== undefined ? (
                          <span className="font-medium text-slate-900">
                            {p.availableStockQuantity.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="text-xs text-amber-700 font-sans">Pending verification</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono-tabular">
                        {p.verifiedSellingPrice !== null && p.verifiedSellingPrice !== undefined ? (
                          <span className="font-medium text-slate-900">
                            ₹{p.verifiedSellingPrice.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="text-xs text-amber-700 font-sans">Pending verification</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono-tabular text-slate-700">
                        {p.verifiedUnitCost !== null && p.verifiedUnitCost !== undefined ? (
                          <span>₹{p.verifiedUnitCost.toLocaleString('en-IN')}</span>
                        ) : (
                          <span className="text-xs text-slate-400 font-sans">Not set</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-xs text-slate-500">
                        <p className="font-mono-tabular">
                          {p.updatedAt ? new Date(p.updatedAt).toLocaleDateString() : '—'}
                        </p>
                        <p className="text-[11px]">{p.erpStatus}</p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => startEditProduct(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : activeTab === 'verifications' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                Stock &amp; Pricing Verification Requests
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Review demo stock and unit selling prices submitted by sales representatives.
                Salespeople may proceed to quotation requests only after a request is marked
                Verified.
              </p>
            </div>
            <span className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
              Demo Data · Live ERP Integration Pending
            </span>
          </div>

          <div className="px-6 py-3 bg-amber-50/60 border-b border-amber-200 text-xs text-amber-900">
            <strong>Demo Data Notice:</strong> Displayed stock quantities and unit selling prices
            are demo catalog records stored in PostgreSQL, not live ERP inventory or verified
            company stock. Live ERP integration remains pending.
          </div>

          {stockVerifications.length === 0 ? (
            <div className="p-8 text-sm text-slate-500">
              No stock and pricing verification requests have been submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {stockVerifications.map((reqItem) => {
                const badge = getVerificationStatusBadge(reqItem.verificationStatus);
                return (
                  <div key={reqItem.id} className="p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                            Inquiry #{reqItem.inquiryId ?? 'N/A'}
                            {reqItem.referenceCode ? ` · ${reqItem.referenceCode}` : ''}
                          </span>
                          <span className="text-sm font-semibold text-slate-900">
                            {reqItem.orgName}
                          </span>
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                            DEMO DATA · ERP PENDING
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 mt-1">
                          {reqItem.productName}
                          {reqItem.sku && (
                            <span className="ml-2 font-mono-tabular text-xs font-semibold text-blue-700">
                              SKU: {reqItem.sku}
                            </span>
                          )}
                        </h3>
                        <p className="text-xs text-slate-600 mt-1">
                          Submitted by <span className="font-medium">{reqItem.repName}</span> ·
                          Submitted{' '}
                          <span className="font-mono-tabular">
                            {new Date(reqItem.createdAt).toLocaleString()}
                          </span>{' '}
                          · Urgency: <span className="capitalize">{reqItem.urgency}</span>
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 text-xs font-semibold rounded border whitespace-nowrap ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
                      <div>
                        <p className="text-slate-500">Inquiry ID</p>
                        <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                          #{reqItem.inquiryId ?? '—'}
                          {reqItem.referenceCode ? ` (${reqItem.referenceCode})` : ''}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Requested Quantity</p>
                        <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                          {reqItem.requestedQuantity.toLocaleString()}{' '}
                          {reqItem.unitOfMeasure || 'units'}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Delivery Territory</p>
                        <p className="font-semibold text-slate-900 mt-0.5">
                          {reqItem.deliveryTerritory}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Demo Stock Available</p>
                        <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                          {reqItem.demoStockAvailable !== null &&
                          reqItem.demoStockAvailable !== undefined
                            ? `${reqItem.demoStockAvailable.toLocaleString()} ${reqItem.unitOfMeasure || ''}`
                            : 'Pending Verification'}
                        </p>
                        <p className="text-[10px] text-amber-700 mt-0.5">Demo data · ERP pending</p>
                      </div>
                      <div>
                        <p className="text-slate-500">Demo Unit Selling Price</p>
                        <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                          {reqItem.demoUnitSellingPrice !== null &&
                          reqItem.demoUnitSellingPrice !== undefined
                            ? `₹${reqItem.demoUnitSellingPrice.toLocaleString('en-IN')}`
                            : 'Pending Verification'}
                        </p>
                        {reqItem.estimatedOrderValue !== null &&
                          reqItem.estimatedOrderValue !== undefined && (
                            <p className="text-[10px] text-slate-500 font-mono-tabular mt-0.5">
                              Est. Total: ₹{reqItem.estimatedOrderValue.toLocaleString('en-IN')}
                            </p>
                          )}
                      </div>
                    </div>

                    {reqItem.notes && (
                      <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
                        <span className="font-semibold text-slate-800">Salesperson Note: </span>
                        {reqItem.notes}
                      </div>
                    )}

                    {reqItem.responseNotes && (
                      <div
                        className={`text-xs rounded-lg px-3.5 py-2.5 border ${
                          reqItem.verificationStatus === 'verified'
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                            : reqItem.verificationStatus === 'rejected'
                            ? 'bg-red-50/70 border-red-200 text-red-900'
                            : 'bg-amber-50/70 border-amber-200 text-amber-900'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">
                            Manager Decision ({badge.label})
                            {reqItem.reviewedByName ? ` — ${reqItem.reviewedByName}` : ''}
                          </span>
                          {reqItem.reviewedAt && (
                            <span className="font-mono-tabular text-[11px]">
                              {new Date(reqItem.reviewedAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                        <p className="mt-1">{reqItem.responseNotes}</p>
                      </div>
                    )}

                    <div className="pt-2 space-y-3">
                      <label
                        htmlFor={`ver-comment-${reqItem.id}`}
                        className="block text-xs font-medium text-slate-700"
                      >
                        Manager Review Comments (optional for Verify; required for Reject or Request
                        Clarification)
                      </label>
                      <input
                        id={`ver-comment-${reqItem.id}`}
                        type="text"
                        value={verificationComments[reqItem.id] || ''}
                        onChange={(e) =>
                          setVerificationComments((prev) => ({
                            ...prev,
                            [reqItem.id]: e.target.value,
                          }))
                        }
                        placeholder="Enter verification note, rejection reason, or clarification question for the salesperson..."
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleStockVerificationDecision(reqItem.id, 'verified')
                          }
                          className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                        >
                          Verify
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStockVerificationDecision(reqItem.id, 'clarification_requested')
                          }
                          className="px-4 py-2 text-xs font-medium text-slate-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg"
                        >
                          Request Clarification
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStockVerificationDecision(reqItem.id, 'rejected')
                          }
                          className="px-4 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : activeTab === 'emergency' ? (
        <div className="space-y-6">
          {/* Demo Scenario Clarity Notice & Emergency KPI Strip */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Emergency Lead Reassignment Dashboard
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Manage sudden representative leave, prioritize affected Hot → Warm → Cold leads,
                  review intelligent recommendations, and approve reassignments without losing lead
                  history.
                </p>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                Demo Scenario · Live PostgreSQL Records
              </span>
            </div>

            <div className="px-6 py-3 bg-amber-50/60 border-b border-amber-200 text-xs text-amber-900">
              <strong>Demo Data Notice:</strong> Leave simulations use existing demo representative
              and lead records in PostgreSQL (no fabricated live business data). Existing
              assignments are never silently overwritten — every reassignment requires explicit
              Commercial Manager approval.
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-6 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              <div className="p-4">
                <p className="text-xs text-slate-500">Reps On Leave</p>
                <p className="mt-1 font-mono-tabular font-bold text-2xl text-red-700">
                  {emergencyData?.summary.onLeaveRepCount ?? 0}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Affected Leads</p>
                <p className="mt-1 font-mono-tabular font-bold text-2xl text-slate-900">
                  {emergencyData?.summary.affectedLeadsCount ?? 0}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Priority Mix</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular font-semibold">
                  <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-800 border border-red-200">
                    Hot: {emergencyData?.priorityCounts.Hot ?? 0}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    Warm: {emergencyData?.priorityCounts.Warm ?? 0}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                    Cold: {emergencyData?.priorityCounts.Cold ?? 0}
                  </span>
                </div>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Awaiting Reassignment</p>
                <p className="mt-1 font-mono-tabular font-bold text-2xl text-amber-700">
                  {emergencyData?.summary.awaitingReassignmentCount ?? 0}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Successfully Reassigned</p>
                <p className="mt-1 font-mono-tabular font-bold text-2xl text-emerald-700">
                  {emergencyData?.summary.successfullyReassignedCount ?? 0}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Moved to Unassigned</p>
                <p className="mt-1 font-mono-tabular font-bold text-2xl text-blue-700">
                  {emergencyData?.summary.movedToUnassignedCount ?? 0}
                </p>
              </div>
            </div>
          </section>

          {/* Representative Availability Controls */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-display font-semibold text-base text-slate-900">
                Representative Availability Controls
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Marking a representative as On Leave immediately excludes them from all future lead
                assignments while preserving their existing leads and assignment history for review
                below.
              </p>
            </div>
            <div className="divide-y divide-slate-200">
              {reps.map((rep) => {
                const badge = getAvailabilityBadge(rep.availabilityStatus);
                return (
                  <div
                    key={rep.id}
                    className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">{rep.fullName}</p>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="text-xs font-mono-tabular text-slate-600">
                          {rep.activeLeadCount}/{rep.maxCapacity} active leads
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {rep.territory} · {rep.therapeuticExpertise} · {rep.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <label
                        htmlFor={`emerg-avail-${rep.id}`}
                        className="text-xs text-slate-600"
                      >
                        Status:
                      </label>
                      <select
                        id={`emerg-avail-${rep.id}`}
                        disabled={updatingRepId === rep.id}
                        value={rep.availabilityStatus}
                        onChange={(e) =>
                          handleUpdateRepAvailability(
                            rep.id,
                            e.target.value as RepresentativeAvailabilityStatus
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white disabled:opacity-50"
                      >
                        <option value="available">Available</option>
                        <option value="on_leave">On Leave</option>
                        <option value="unavailable">Unavailable</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Affected Leads Queue (Hot -> Warm -> Cold) with Manager Approval */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-semibold text-base text-slate-900">
                  Affected Leads Awaiting Manager Approval (Prioritized Hot → Warm → Cold)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Recommendations use territory compatibility, therapeutic expertise, workload
                  headroom, and existing organisation relationships.
                </p>
              </div>
              {(emergencyData?.affectedLeads ?? []).some((i) => i.canAutoReassign) && (
                <button
                  type="button"
                  disabled={executingEmergency}
                  onClick={handleApproveAllRecommended}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  Approve All Recommended Reassignments
                </button>
              )}
            </div>

            {!emergencyData || emergencyData.affectedLeads.length === 0 ? (
              <div className="p-8 text-sm text-slate-500">
                No active leads are currently awaiting emergency reassignment. Mark one or more
                representatives as <strong>On Leave</strong> above to review affected leads.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {emergencyData.affectedLeads.map((item) => {
                  const eligibleManualReps = reps.filter(
                    (r) =>
                      r.id !== item.previousRepId &&
                      r.availabilityStatus === 'available' &&
                      r.activeLeadCount < r.maxCapacity
                  );
                  const draftTarget = emergencyTargetDraft[item.leadId] ?? '';

                  return (
                    <div key={item.leadId} className="p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${getPriorityBadge(
                                item.priority
                              )}`}
                            >
                              {item.priority} Priority
                            </span>
                            <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                              {item.qualificationScore !== null
                                ? `Score ${item.qualificationScore}/100`
                                : 'Unscored'}
                            </span>
                            <span className="font-mono-tabular text-xs text-slate-600">
                              Inquiry #{item.inquiryId ?? '—'}
                              {item.referenceCode ? ` (${item.referenceCode})` : ''}
                            </span>
                          </div>
                          <h4 className="text-base font-semibold text-slate-900 mt-1">
                            {item.orgName}{' '}
                            <span className="font-normal text-sm text-slate-600">
                              · Lead Contact: {item.leadName}
                            </span>
                          </h4>
                          <p className="text-xs text-slate-600 mt-0.5">
                            Territory: <span className="font-medium">{item.territory}</span> ·
                            Therapeutic Area:{' '}
                            <span className="font-medium">{item.therapeuticArea}</span>
                            {item.productInterest ? ` · Product: ${item.productInterest}` : ''}
                          </p>
                          <p className="text-xs text-red-700 mt-1">
                            Previous Representative (On Leave):{' '}
                            <span className="font-semibold">{item.previousRepName}</span> (
                            {item.previousRepTerritory})
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          {item.canAutoReassign && item.recommendedRepName ? (
                            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-left">
                              <p className="text-[11px] text-emerald-700 font-medium">
                                Recommended Representative
                              </p>
                              <p className="text-sm font-semibold text-emerald-950">
                                {item.recommendedRepName}
                              </p>
                              <p className="text-[11px] font-mono-tabular text-emerald-800">
                                Match {item.recommendedMatchScore}/100 · {item.recommendedRepTerritory}
                              </p>
                            </div>
                          ) : (
                            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-left">
                              <p className="text-[11px] text-amber-800 font-medium">
                                No Automatic Territory Match
                              </p>
                              <p className="text-xs font-semibold text-amber-950">
                                Unassigned Queue Recommended
                              </p>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">Routing Assessment: </span>
                        {item.recommendationReason}
                      </div>

                      {/* Manager Decision Controls */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label
                            htmlFor={`emerg-target-${item.leadId}`}
                            className="block font-medium text-slate-700 mb-1"
                          >
                            Select Eligible Available Representative (Manual Override)
                          </label>
                          <select
                            id={`emerg-target-${item.leadId}`}
                            value={draftTarget}
                            onChange={(e) =>
                              setEmergencyTargetDraft((prev) => ({
                                ...prev,
                                [item.leadId]: e.target.value,
                              }))
                            }
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="">-- Choose an eligible available representative --</option>
                            {eligibleManualReps.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.fullName} — {r.territory} ({r.activeLeadCount}/{r.maxCapacity}{' '}
                                active) · {r.therapeuticExpertise}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor={`emerg-note-${item.leadId}`}
                            className="block font-medium text-slate-700 mb-1"
                          >
                            Manager Decision Note (Recorded in Audit History)
                          </label>
                          <input
                            id={`emerg-note-${item.leadId}`}
                            type="text"
                            value={emergencyNotesDraft[item.leadId] || ''}
                            onChange={(e) =>
                              setEmergencyNotesDraft((prev) => ({
                                ...prev,
                                [item.leadId]: e.target.value,
                              }))
                            }
                            placeholder="Optional handover instructions or escalation note..."
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        {item.canAutoReassign && item.recommendedRepId && (
                          <button
                            type="button"
                            disabled={executingEmergency}
                            onClick={() =>
                              handleExecuteEmergencyDecision(item, 'approve_recommended')
                            }
                            className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
                          >
                            Approve Recommended ({item.recommendedRepName})
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={executingEmergency || !draftTarget}
                          onClick={() => handleExecuteEmergencyDecision(item, 'manual_select')}
                          className="px-4 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg"
                        >
                          Assign Selected Representative
                        </button>
                        <button
                          type="button"
                          disabled={executingEmergency}
                          onClick={() => handleExecuteEmergencyDecision(item, 'move_to_unassigned')}
                          className="px-4 py-2 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 disabled:opacity-50 rounded-lg"
                        >
                          Move to Unassigned Queue
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Available Representative Workload After Reassignment */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-display font-semibold text-base text-slate-900">
                Available Representative Workload After Reassignment
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Projected caseload for available representatives if all recommended reassignments
                above are approved. Representatives on leave or at capacity are excluded.
              </p>
            </div>
            <div className="divide-y divide-slate-200">
              {!emergencyData || emergencyData.projectedWorkloads.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No representatives are currently marked Available.
                </div>
              ) : (
                emergencyData.projectedWorkloads.map((w) => {
                  const pct = Math.min(
                    100,
                    Math.round((w.projectedActiveLeads / Math.max(1, w.maxCapacity)) * 100)
                  );
                  return (
                    <div
                      key={w.id}
                      className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{w.fullName}</p>
                          <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            Available
                          </span>
                          {w.recommendedIncomingLeads > 0 && (
                            <span className="px-2 py-0.5 text-[11px] font-mono-tabular font-semibold rounded bg-blue-50 text-blue-700 border border-blue-200">
                              +{w.recommendedIncomingLeads} recommended
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {w.territory} · {w.therapeuticExpertise}
                        </p>
                      </div>
                      <div className="w-full md:w-72">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="text-slate-600">
                            Current: <strong className="font-mono-tabular">{w.currentActiveLeads}</strong> →
                            Projected: <strong className="font-mono-tabular">{w.projectedActiveLeads}</strong> /{' '}
                            {w.maxCapacity}
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {w.remainingCapacityAfter} free
                          </span>
                        </div>
                        <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                          <div
                            className="h-full bg-blue-700 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Emergency Reassignment Audit History */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-display font-semibold text-base text-slate-900">
                Emergency Reassignment Audit History
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable PostgreSQL log recording previous representative, new representative,
                reassignment date, lead score, priority, reason, and manager decision.
              </p>
            </div>
            {!emergencyData || emergencyData.auditHistory.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No emergency reassignments have been recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {emergencyData.auditHistory.map((log) => (
                  <div key={log.id} className="px-6 py-4 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${getPriorityBadge(
                            log.leadPriority
                          )}`}
                        >
                          {log.leadPriority}
                          {log.leadScore !== null ? ` (${log.leadScore}/100)` : ''}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {log.orgName} ({log.leadName})
                        </span>
                        {log.referenceCode && (
                          <span className="font-mono-tabular text-blue-700">
                            {log.referenceCode}
                          </span>
                        )}
                        {log.isDemoScenario && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                            DEMO SCENARIO
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tabular text-slate-500">
                        {new Date(log.reassignedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-800">
                      <span className="font-medium text-red-700">{log.previousRepName}</span> →{' '}
                      {log.newRepName ? (
                        <span className="font-semibold text-emerald-800">{log.newRepName}</span>
                      ) : (
                        <span className="font-semibold text-amber-800">Unassigned Queue</span>
                      )}{' '}
                      · Decision:{' '}
                      <span className="capitalize font-medium">
                        {log.decision.replace(/_/g, ' ')}
                      </span>{' '}
                      · By {log.decidedByName}
                    </p>
                    <p className="text-slate-600">{log.reason}</p>
                    {log.managerNotes && (
                      <p className="text-slate-700">
                        <span className="font-medium">Manager Note: </span>
                        {log.managerNotes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : activeTab === 'reps' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                Assigned Representatives, Availability &amp; Workload
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Territory coverage, therapeutic expertise, availability status, and live active
                caseload capacity.
              </p>
            </div>
            {(analytics.onLeaveRepsCount ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('emergency')}
                className="px-3.5 py-2 text-xs font-medium text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
              >
                Open Emergency Reassignment ({analytics.emergencyAffectedLeadsCount ?? 0} affected)
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-200">
            {reps.map((rep) => {
              const pct = Math.min(
                100,
                Math.round((rep.activeLeadCount / Math.max(1, rep.maxCapacity)) * 100)
              );
              const badge = getAvailabilityBadge(rep.availabilityStatus);
              return (
                <div key={rep.id} className="p-6 flex flex-col md:flex-row md:items-center gap-6">
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <p className="text-base font-semibold text-slate-900">{rep.fullName}</p>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{rep.email}</p>
                    <p className="text-sm text-slate-700 mt-2">
                      Territory: <span className="font-medium">{rep.territory}</span> · Expertise:{' '}
                      {rep.therapeuticExpertise}
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div>
                      <label
                        htmlFor={`rep-avail-${rep.id}`}
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        Availability Status
                      </label>
                      <select
                        id={`rep-avail-${rep.id}`}
                        disabled={updatingRepId === rep.id}
                        value={rep.availabilityStatus}
                        onChange={(e) =>
                          handleUpdateRepAvailability(
                            rep.id,
                            e.target.value as RepresentativeAvailabilityStatus
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white disabled:opacity-50"
                      >
                        <option value="available">Available</option>
                        <option value="on_leave">On Leave</option>
                        <option value="unavailable">Unavailable</option>
                      </select>
                    </div>
                    <div className="w-full sm:w-56">
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="text-slate-600">Active Workload</span>
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {rep.activeLeadCount} / {rep.maxCapacity} leads ({pct}%)
                        </span>
                      </div>
                      <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                        <div
                          className="h-full bg-blue-700 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : activeTab === 'duplicates' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Duplicate Lead Alerts
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Same-organisation overlapping therapy requests flagged for manager verification.
            </p>
          </div>
          {duplicateLeads.length === 0 ? (
            <div className="p-8 text-sm text-slate-500">
              No active duplicate lead alerts in the queue.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {duplicateLeads.map((dup) => (
                <div
                  key={dup.id}
                  className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-xs font-medium text-amber-700">
                      Lead #{dup.id} · Possible overlap with Lead #{dup.duplicateOfLeadId ?? 'N/A'}
                    </p>
                    <p className="text-base font-semibold text-slate-900 mt-1">
                      {dup.orgName} — {dup.therapeuticArea}
                    </p>
                    <p className="text-sm text-slate-600 mt-1">
                      {dup.duplicateReason || dup.summaryNote}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResolveDuplicate(dup.id)}
                    className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Mark Reviewed &amp; Clear
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : activeTab === 'quotations' ? (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Quotation Requests &amp; Manager Approvals
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review quotation requests submitted by sales representatives. Approval authorizes
                commercial quotation terms only and is not a confirmed order.
              </p>
            </div>
            <div className="divide-y divide-slate-200">
              {quotations.map((q) => {
                const isPending = q.status === 'pending_approval' || q.status === 'info_requested';
                return (
                  <div key={q.id} className="p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div>
                        <p className="font-mono-tabular text-xs font-semibold text-blue-700">
                          {q.quotationNumber} · {q.orgName} ({q.territory})
                        </p>
                        <h3 className="text-base font-semibold text-slate-900 mt-1">
                          {q.productSummary}
                        </h3>
                        <p className="text-xs text-slate-600 mt-1">
                          Requested by <span className="font-medium">{q.repName}</span> · Qty{' '}
                          <span className="font-mono-tabular">{q.requestedQuantity.toLocaleString()}</span>
                          {q.matchedUnitPrice !== null && q.matchedUnitPrice !== undefined && (
                            <>
                              {' '}
                              · Demo Unit Price{' '}
                              <span className="font-mono-tabular font-medium">
                                ₹{q.matchedUnitPrice.toLocaleString('en-IN')}
                              </span>
                            </>
                          )}
                          {q.estimatedOrderValue !== null && q.estimatedOrderValue !== undefined && (
                            <>
                              {' '}
                              · Est. Order Value{' '}
                              <span className="font-mono-tabular font-semibold text-slate-900">
                                ₹{q.estimatedOrderValue.toLocaleString('en-IN')}
                              </span>
                            </>
                          )}{' '}
                          · {q.pricingStatus.replace(/_/g, ' ')}
                        </p>
                      </div>
                      <span className="text-xs font-semibold capitalize text-slate-900 whitespace-nowrap">
                        Status: {q.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
                      <div>
                        <p className="font-medium text-slate-700">Proposed Commercial Terms</p>
                        <p className="text-slate-600 mt-1">{q.proposedTerms}</p>
                      </div>
                      <div>
                        <p className="font-medium text-slate-700">Rep Justification</p>
                        <p className="text-slate-600 mt-1">{q.justification}</p>
                      </div>
                    </div>

                    {q.managerNotes && (
                      <p className="text-xs text-slate-700">
                        Previous Manager Note: {q.managerNotes}
                      </p>
                    )}

                    {isPending && (
                      <div className="pt-2 space-y-3">
                        <input
                          type="text"
                          value={decisionComments[q.id] || ''}
                          onChange={(e) =>
                            setDecisionComments((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder="Enter approval, rejection, or clarification comments..."
                          className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleQuotationDecision(q.id, 'approved')}
                            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                          >
                            Approve Quotation
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuotationDecision(q.id, 'info_requested')}
                            className="px-4 py-2 text-xs font-medium text-slate-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg"
                          >
                            Request Information
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuotationDecision(q.id, 'rejected')}
                            className="px-4 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Approval Decision Log
              </h2>
            </div>
            <div className="divide-y divide-slate-200 text-sm">
              {approvals.map((ap) => (
                <div key={ap.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-slate-900 capitalize">
                      Quotation #{ap.quotationId} · {ap.decision.replace(/_/g, ' ')}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">{ap.comments}</p>
                  </div>
                  <div className="text-right text-xs text-slate-500 shrink-0">
                    <p>{ap.reviewerName}</p>
                    <p className="font-mono-tabular">
                      {new Date(ap.decidedAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        /* Pipeline Analytics & Verified Product Pricing */
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="pb-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Opportunity Stages &amp; Pipeline Analytics
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live stage distribution computed directly from PostgreSQL lead records.
              </p>
            </div>

            <div className="space-y-4">
              {STAGE_ORDER.map((stage) => {
                const count = analytics.stageCounts[stage.key] ?? 0;
                const pct =
                  analytics.totalLeads > 0 ? Math.round((count / analytics.totalLeads) * 100) : 0;
                return (
                  <div key={stage.key}>
                    <div className="flex items-center justify-between text-sm mb-1.5">
                      <span className="font-medium text-slate-800">{stage.label}</span>
                      <span className="font-mono-tabular text-slate-700">
                        {count} leads ({pct}%)
                      </span>
                    </div>
                    <div className="h-3 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                      <div
                        className="h-full bg-blue-700 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Verified Product Pricing (Staff-Only Business Potential Inputs)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Updating verified selling price or internal unit cost automatically recalculates
                affected lead scores. Leave blank to mark as Pending pricing.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Source Status</th>
                    <th className="py-3 px-4">Verified Unit Price (₹)</th>
                    <th className="py-3 px-4">Verified Unit Cost (₹)</th>
                    <th className="py-3 px-4 text-right">Update</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {products.map((p) => {
                    const draft = pricingDrafts[p.id] || { price: '', cost: '' };
                    return (
                      <tr key={p.id}>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{p.name}</p>
                          <p className="text-xs text-slate-500">
                            {p.sku} · {p.unitOfMeasure}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {p.erpStatus}
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder="Pending"
                            value={draft.price}
                            onChange={(e) =>
                              setPricingDrafts((prev) => ({
                                ...prev,
                                [p.id]: { ...draft, price: e.target.value },
                              }))
                            }
                            className="w-28 px-2.5 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-md"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder="Optional"
                            value={draft.cost}
                            onChange={(e) =>
                              setPricingDrafts((prev) => ({
                                ...prev,
                                [p.id]: { ...draft, cost: e.target.value },
                              }))
                            }
                            className="w-28 px-2.5 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-md"
                          />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleSaveProductPricing(p.id)}
                            className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                          >
                            Save &amp; Recalculate
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {scoringConfig && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display font-semibold text-base text-slate-900">
                    Configurable Rule-Based Scoring Model &amp; Value Bands
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Transparent 100-point rubric: Hot ({scoringConfig.thresholds.hotMin}–100), Warm (
                    {scoringConfig.thresholds.warmMin}–{scoringConfig.thresholds.hotMin - 1}), Cold (0–
                    {scoringConfig.thresholds.warmMin - 1}).
                  </p>
                </div>
                {analytics.scoreCategoryCounts && (
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular">
                    <span className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                      Hot: {analytics.scoreCategoryCounts.Hot}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200">
                      Warm: {analytics.scoreCategoryCounts.Warm}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-700 border border-slate-200">
                      Cold: {analytics.scoreCategoryCounts.Cold}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200">
                      Provisional: {analytics.scoreCategoryCounts.Provisional}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Business Potential</p>
                  <p className="font-mono-tabular font-bold text-slate-900 text-base mt-0.5">
                    {scoringConfig.weights.businessPotential} pts
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Purchase Intent</p>
                  <p className="font-mono-tabular font-bold text-slate-900 text-base mt-0.5">
                    {scoringConfig.weights.purchaseIntent} pts
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Purchase Timeline</p>
                  <p className="font-mono-tabular font-bold text-slate-900 text-base mt-0.5">
                    {scoringConfig.weights.purchaseTimeline} pts
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Quantity</p>
                  <p className="font-mono-tabular font-bold text-slate-900 text-base mt-0.5">
                    {scoringConfig.weights.quantity} pts
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Completeness</p>
                  <p className="font-mono-tabular font-bold text-slate-900 text-base mt-0.5">
                    {scoringConfig.weights.engagement} pts
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    Gross Profit Bands (used when unit cost is available)
                  </p>
                  {scoringConfig.grossProfitBands.map((b) => (
                    <div key={b.label} className="flex justify-between text-slate-700">
                      <span>{b.label}</span>
                      <span className="font-mono-tabular font-semibold">{b.points} pts</span>
                    </div>
                  ))}
                </div>
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    Order-Value Proxy Bands (used when unit cost is unavailable)
                  </p>
                  {scoringConfig.orderValueProxyBands.map((b) => (
                    <div key={b.label} className="flex justify-between text-slate-700">
                      <span>{b.label}</span>
                      <span className="font-mono-tabular font-semibold">{b.points} pts</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </PortalShell>
  );
}
