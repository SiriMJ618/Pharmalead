import React, { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  PackageSearch,
} from 'lucide-react';
import { PortalShell, type PortalNavItem } from '../components/PortalShell';
import { useAuth } from '../context/AuthContext';
import type {
  FollowUpItem,
  NotificationItem,
  ProductItem,
  QuotationItem,
  RepAssignedLead,
  RepInquiryStockPricingDetail,
  SessionUser,
  StockEnquiryItem,
  StockVerificationStatus,
} from '../types';

interface SalesRepPortalProps {
  user: SessionUser;
  onLogout: () => void;
}

interface RepInquiry {
  id: number;
  referenceCode: string;
  leadId: number;
  productCategory: string;
  productInterest: string;
  therapeuticArea: string;
  territory: string;
  quantity: number;
  unit: string;
  expectedTimeline: string;
  businessRequirements: string;
  status: string;
}

const OPPORTUNITY_STAGES = [
  { value: 'new_inquiry', label: 'New Inquiry' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'proposal_review', label: 'Proposal Review' },
  { value: 'negotiation', label: 'Negotiation' },
  { value: 'closed_won', label: 'Closed Won' },
  { value: 'closed_lost', label: 'Closed Lost' },
];

function getVerificationBadge(status: StockVerificationStatus | string | null | undefined) {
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
    case 'pending':
      return {
        label: 'Pending Manager Review',
        className: 'bg-blue-50 text-blue-800 border-blue-200',
      };
    default:
      return {
        label: 'Not Submitted',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}

export function SalesRepPortal({ user, onLogout }: SalesRepPortalProps) {
  const { apiFetch } = useAuth();
  const [activeTab, setActiveTab] = useState<'leads' | 'followups' | 'stock' | 'quotations'>('leads');
  const [assignedLeads, setAssignedLeads] = useState<RepAssignedLead[]>([]);
  const [inquiries, setInquiries] = useState<RepInquiry[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([]);
  const [stockEnquiries, setStockEnquiries] = useState<StockEnquiryItem[]>([]);
  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Follow-up form
  const [taskForm, setTaskForm] = useState({
    leadId: '',
    title: '',
    dueDate: '2026-12-10',
    priority: 'medium',
    notes: '',
  });

  // Stock & pricing verification state (hydrated from saved PostgreSQL inquiry by inquiry ID)
  const [stockLeadId, setStockLeadId] = useState('');
  const [stockInquiryId, setStockInquiryId] = useState('');
  const [stockInquiryDetail, setStockInquiryDetail] =
    useState<RepInquiryStockPricingDetail | null>(null);
  const [stockDetailLoading, setStockDetailLoading] = useState(false);
  const [stockVerificationNote, setStockVerificationNote] = useState('');

  // Quotation request form (pre-populated from original inquiry ID & matched catalog product)
  const [quoteForm, setQuoteForm] = useState({
    leadId: '',
    inquiryId: '',
    inquiryReferenceCode: '',
    productId: '',
    matchedSku: '',
    catalogMatchType: 'manual',
    matchedUnitPrice: null as number | null,
    estimatedOrderValue: null as number | null,
    productSummary: '',
    requestedQuantity: '',
    proposedTerms: '',
    justification: '',
  });

  // Manual catalog confirmation selection per inquiry
  const [confirmMatchDraft, setConfirmMatchDraft] = useState<Record<number, string>>({});

  const fetchInquiryStockPricing = useCallback(
    async (inquiryId: number): Promise<RepInquiryStockPricingDetail | null> => {
      if (!Number.isInteger(inquiryId) || inquiryId <= 0) return null;
      setStockDetailLoading(true);
      try {
        const detail = await apiFetch<RepInquiryStockPricingDetail>(
          `/api/rep/inquiries/${inquiryId}/stock-pricing`
        );
        setStockInquiryDetail(detail);
        return detail;
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load saved inquiry stock & pricing details.'
        );
        setStockInquiryDetail(null);
        return null;
      } finally {
        setStockDetailLoading(false);
      }
    },
    [apiFetch]
  );

  const applyInquiryDetailToQuotation = useCallback((detail: RepInquiryStockPricingDetail) => {
    const { inquiry, catalogMatch } = detail;
    const matchedProd = catalogMatch.product;
    const isConfirmedMatch = Boolean(matchedProd && !catalogMatch.requiresConfirmation);
    setQuoteForm((s) => ({
      ...s,
      leadId: String(inquiry.leadId),
      inquiryId: String(inquiry.id),
      inquiryReferenceCode: inquiry.referenceCode,
      productId: isConfirmedMatch && matchedProd ? String(matchedProd.id) : '',
      matchedSku: isConfirmedMatch && matchedProd ? matchedProd.sku : inquiry.requestedSku || '',
      catalogMatchType:
        isConfirmedMatch && catalogMatch.status === 'sku_matched'
          ? 'sku_match'
          : isConfirmedMatch
          ? 'confirmed_suggestion'
          : 'manual',
      matchedUnitPrice:
        isConfirmedMatch &&
        catalogMatch.pricingStatus === 'demo_available' &&
        matchedProd?.verifiedSellingPrice !== null &&
        matchedProd?.verifiedSellingPrice !== undefined
          ? matchedProd.verifiedSellingPrice
          : null,
      estimatedOrderValue: isConfirmedMatch ? catalogMatch.estimatedOrderValue ?? null : null,
      productSummary:
        isConfirmedMatch && matchedProd
          ? `${matchedProd.sku} — ${matchedProd.name} (${matchedProd.formulation})`
          : inquiry.productName,
      requestedQuantity: String(inquiry.requestedQuantity),
    }));
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dashRes, prodRes, notifRes] = await Promise.all([
        apiFetch<{
          assignedLeads: RepAssignedLead[];
          inquiries: RepInquiry[];
          followUps: FollowUpItem[];
          stockEnquiries: StockEnquiryItem[];
          quotations: QuotationItem[];
        }>('/api/rep/dashboard'),
        apiFetch<{ products: ProductItem[] }>('/api/products'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);

      const nextAssignedLeads = Array.isArray(dashRes?.assignedLeads) ? dashRes.assignedLeads : [];
      const nextInquiries = Array.isArray(dashRes?.inquiries) ? dashRes.inquiries : [];
      setAssignedLeads(nextAssignedLeads);
      setInquiries(nextInquiries);
      setFollowUps(Array.isArray(dashRes?.followUps) ? dashRes.followUps : []);
      setStockEnquiries(Array.isArray(dashRes?.stockEnquiries) ? dashRes.stockEnquiries : []);
      setQuotations(Array.isArray(dashRes?.quotations) ? dashRes.quotations : []);
      setProducts(Array.isArray(prodRes?.products) ? prodRes.products : []);
      setNotifications(Array.isArray(notifRes?.notifications) ? notifRes.notifications : []);

      if (nextAssignedLeads[0]) {
        const firstLead = nextAssignedLeads[0];
        const firstLeadId = firstLead.leadId;
        const firstInqId =
          firstLead.inquiryId ?? nextInquiries.find((i) => i.leadId === firstLeadId)?.id ?? null;

        setSelectedLeadId((prev) => prev ?? firstLeadId);
        setTaskForm((s) => ({ ...s, leadId: s.leadId || String(firstLeadId) }));
        setStockLeadId((prev) => prev || String(firstLeadId));
        if (firstInqId) {
          setStockInquiryId((prev) => prev || String(firstInqId));
        }
        setQuoteForm((s) => ({ ...s, leadId: s.leadId || String(firstLeadId) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load representative portal.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Fetch saved inquiry from PostgreSQL whenever the selected inquiry ID changes
  useEffect(() => {
    const idNum = Number(stockInquiryId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      setStockInquiryDetail(null);
      return;
    }
    let cancelled = false;
    fetchInquiryStockPricing(idNum).then((detail) => {
      if (cancelled || !detail) return;
      setQuoteForm((prev) => {
        // Pre-populate quotation form if not yet hydrated for a lead/inquiry
        if (!prev.inquiryId || prev.inquiryId === String(detail.inquiry.id)) {
          const matchedProd = detail.catalogMatch.product;
          const isConfirmedMatch = Boolean(matchedProd && !detail.catalogMatch.requiresConfirmation);
          return {
            ...prev,
            leadId: String(detail.inquiry.leadId),
            inquiryId: String(detail.inquiry.id),
            inquiryReferenceCode: detail.inquiry.referenceCode,
            productId: isConfirmedMatch && matchedProd ? String(matchedProd.id) : '',
            matchedSku:
              isConfirmedMatch && matchedProd
                ? matchedProd.sku
                : detail.inquiry.requestedSku || '',
            catalogMatchType:
              isConfirmedMatch && detail.catalogMatch.status === 'sku_matched'
                ? 'sku_match'
                : isConfirmedMatch
                ? 'confirmed_suggestion'
                : 'manual',
            matchedUnitPrice:
              isConfirmedMatch &&
              detail.catalogMatch.pricingStatus === 'demo_available' &&
              matchedProd?.verifiedSellingPrice !== null &&
              matchedProd?.verifiedSellingPrice !== undefined
                ? matchedProd.verifiedSellingPrice
                : null,
            estimatedOrderValue: isConfirmedMatch
              ? detail.catalogMatch.estimatedOrderValue ?? null
              : null,
            productSummary:
              isConfirmedMatch && matchedProd
                ? `${matchedProd.sku} — ${matchedProd.name} (${matchedProd.formulation})`
                : detail.inquiry.productName,
            requestedQuantity: String(detail.inquiry.requestedQuantity),
          };
        }
        return prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [stockInquiryId, fetchInquiryStockPricing]);

  const handleMarkRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' }).catch(() => null);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  };

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => null);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const handleStageUpdate = async (leadId: number, opportunityStage: string) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/rep/leads/${leadId}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({ opportunityStage }),
      });
      setAssignedLeads((prev) =>
        prev.map((l) => (l.leadId === leadId ? { ...l, opportunityStage } : l))
      );
      setFeedback(`Updated Lead #${leadId} opportunity stage.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update stage.');
    }
  };

  const [editingQty, setEditingQty] = useState<Record<number, string>>({});

  const handleRecalculateQuantity = async (inquiryId: number) => {
    const rawQty = Number(editingQty[inquiryId]);
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      setError('Enter a valid positive quantity.');
      return;
    }
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/rep/inquiries/${inquiryId}/quantity`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: Math.round(rawQty) }),
      });
      setFeedback('Updated inquiry quantity and recalculated lead score.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update quantity.');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/rep/follow-ups', {
        method: 'POST',
        body: JSON.stringify({
          ...taskForm,
          leadId: Number(taskForm.leadId),
        }),
      });
      setTaskForm((s) => ({ ...s, title: '', notes: '' }));
      setFeedback('Follow-up task added.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create follow-up task.');
    }
  };

  const handleToggleTaskStatus = async (task: FollowUpItem, nextStatus: string) => {
    setError(null);
    try {
      await apiFetch(`/api/rep/follow-ups/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setFollowUps((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  };

  const handleSelectStockLead = (nextLeadIdStr: string) => {
    setStockLeadId(nextLeadIdStr);
    const leadIdNum = Number(nextLeadIdStr);
    const lead = assignedLeads.find((l) => l.leadId === leadIdNum);
    const leadInqId =
      lead?.inquiryId ?? inquiries.find((i) => i.leadId === leadIdNum)?.id ?? null;
    setStockInquiryId(leadInqId ? String(leadInqId) : '');
  };

  const handleSubmitStockEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockInquiryDetail) {
      setError('Select an assigned lead with a saved inquiry first.');
      return;
    }
    setError(null);
    setFeedback(null);
    try {
      const matchedProd =
        stockInquiryDetail.catalogMatch.status === 'sku_matched'
          ? stockInquiryDetail.catalogMatch.product
          : null;
      await apiFetch('/api/rep/stock-enquiries', {
        method: 'POST',
        body: JSON.stringify({
          inquiryId: stockInquiryDetail.inquiry.id,
          leadId: stockInquiryDetail.inquiry.leadId,
          productId: matchedProd?.id ?? stockInquiryDetail.inquiry.productId ?? null,
          productName: matchedProd?.name ?? stockInquiryDetail.inquiry.productName,
          requestedQuantity: stockInquiryDetail.inquiry.requestedQuantity,
          deliveryTerritory: stockInquiryDetail.inquiry.deliveryTerritory,
          urgency: stockInquiryDetail.inquiry.urgency,
          notes: stockVerificationNote.trim() || stockInquiryDetail.inquiry.businessRequirements,
        }),
      });
      setStockVerificationNote('');
      setFeedback(
        `Stock & pricing verification request submitted to Commercial Manager for ${stockInquiryDetail.inquiry.orgName} (${stockInquiryDetail.inquiry.referenceCode}). Quotation submission unlocks once Verified.`
      );
      await loadDashboard();
      await fetchInquiryStockPricing(stockInquiryDetail.inquiry.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit stock enquiry.');
    }
  };

  const handleConfirmCatalogMatch = async (inquiryId: number, productId: number) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ matchedSku: string }>(
        `/api/rep/inquiries/${inquiryId}/confirm-catalog-match`,
        {
          method: 'POST',
          body: JSON.stringify({ productId }),
        }
      );
      setFeedback(`Catalog match confirmed (${res.matchedSku}) and lead score updated.`);
      await loadDashboard();
      if (Number(stockInquiryId) === inquiryId) {
        const refreshed = await fetchInquiryStockPricing(inquiryId);
        if (refreshed && quoteForm.inquiryId === String(inquiryId)) {
          applyInquiryDetailToQuotation(refreshed);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm catalog match.');
    }
  };

  const handleProceedToQuotation = (detail: RepInquiryStockPricingDetail) => {
    if (!detail.canProceedToQuotation) {
      setError(
        'Commercial Manager verification must be marked Verified before proceeding to a quotation request.'
      );
      return;
    }
    applyInquiryDetailToQuotation(detail);
    setActiveTab('quotations');
  };

  const handleSelectQuoteLead = async (nextLeadIdStr: string) => {
    const leadIdNum = Number(nextLeadIdStr);
    const lead = assignedLeads.find((l) => l.leadId === leadIdNum);
    const leadInqId =
      lead?.inquiryId ?? inquiries.find((i) => i.leadId === leadIdNum)?.id ?? null;

    setQuoteForm((s) => ({
      ...s,
      leadId: nextLeadIdStr,
      inquiryId: leadInqId ? String(leadInqId) : '',
    }));

    if (leadInqId) {
      const detail = await fetchInquiryStockPricing(leadInqId);
      if (detail) {
        applyInquiryDetailToQuotation(detail);
      }
    }
  };

  const handleSubmitQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/rep/quotations', {
        method: 'POST',
        body: JSON.stringify({
          leadId: Number(quoteForm.leadId),
          inquiryId: quoteForm.inquiryId ? Number(quoteForm.inquiryId) : null,
          productId: quoteForm.productId ? Number(quoteForm.productId) : null,
          catalogMatchType: quoteForm.catalogMatchType,
          productSummary: quoteForm.productSummary,
          requestedQuantity: Number(quoteForm.requestedQuantity),
          proposedTerms: quoteForm.proposedTerms,
          justification: quoteForm.justification,
        }),
      });
      setQuoteForm((s) => ({
        ...s,
        proposedTerms: '',
        justification: '',
      }));
      setFeedback(
        'Quotation request sent to Manager Quotation Approvals (linked to original inquiry and matched catalog product).'
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit quotation request.');
    }
  };

  const selectedLead = assignedLeads.find((l) => l.leadId === selectedLeadId) ?? assignedLeads[0];
  const selectedLeadInquiries = selectedLead
    ? inquiries.filter((i) => i.leadId === selectedLead.leadId)
    : [];

  const navItems: PortalNavItem[] = [
    {
      id: 'leads',
      label: 'Assigned Leads',
      icon: <Briefcase className="w-4 h-4" />,
      badgeCount: assignedLeads.length,
    },
    {
      id: 'followups',
      label: 'Follow-Up Tasks',
      icon: <CalendarClock className="w-4 h-4" />,
      badgeCount: followUps.filter((f) => f.status === 'pending').length,
    },
    {
      id: 'stock',
      label: 'Stock & Pricing',
      icon: <PackageSearch className="w-4 h-4" />,
      badgeCount: stockEnquiries.length,
    },
    {
      id: 'quotations',
      label: 'Quotation Requests',
      icon: <FileSpreadsheet className="w-4 h-4" />,
      badgeCount: quotations.length,
    },
  ];

  return (
    <PortalShell
      user={user}
      portalLabel="Sales Representative Portal"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => {
        const nextTab = id as typeof activeTab;
        setActiveTab(nextTab);
        if (nextTab === 'stock' || nextTab === 'quotations') {
          loadDashboard();
          const inqIdNum = Number(nextTab === 'quotations' ? quoteForm.inquiryId || stockInquiryId : stockInquiryId);
          if (Number.isInteger(inqIdNum) && inqIdNum > 0) {
            fetchInquiryStockPricing(inqIdNum);
          }
        }
      }}
      notifications={notifications}
      onMarkNotificationRead={handleMarkRead}
      onMarkAllNotificationsRead={handleMarkAllRead}
      onLogout={onLogout}
    >
      {/* Rep Header Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-700">
              Territory: {user.representative?.territory || 'Unassigned'}
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              Expertise: {user.representative?.therapeuticExpertise || 'General'}
            </p>
            <h1 className="mt-1 font-display font-bold text-2xl text-slate-900">
              {user.fullName} — Assigned Territory Queue
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Access is strictly scoped to leads actively assigned to your representative profile.
            </p>
          </div>
          <div className="flex items-center gap-6 text-sm border-t md:border-t-0 pt-3 md:pt-0 border-slate-200">
            <div>
              <p className="text-xs text-slate-500">Assigned Leads</p>
              <p className="font-mono-tabular font-semibold text-lg text-slate-900">
                {assignedLeads.length} / {user.representative?.maxCapacity ?? 12}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Pending Tasks</p>
              <p className="font-mono-tabular font-semibold text-lg text-slate-900">
                {followUps.filter((f) => f.status === 'pending').length}
              </p>
            </div>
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
          Loading assigned territory records...
        </div>
      ) : activeTab === 'leads' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Assigned Leads List */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Assigned Leads &amp; Qualification Scores
              </h2>
            </div>

            {assignedLeads.length === 0 ? (
              <div className="p-8 text-sm text-slate-500">
                No leads are currently assigned to you.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {assignedLeads.map((lead) => {
                  const isSelected = selectedLead?.leadId === lead.leadId;
                  const catTone =
                    lead.scoreCategory === 'Hot'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : lead.scoreCategory === 'Warm'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200';
                  return (
                    <div
                      key={lead.leadId}
                      onClick={() => setSelectedLeadId(lead.leadId)}
                      className={`p-4 cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {lead.referenceCode && (
                              <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                                {lead.referenceCode}
                              </span>
                            )}
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {lead.orgName}
                            </p>
                          </div>
                          <p className="text-xs text-slate-700 mt-1">
                            Product: <span className="font-medium">{lead.productInterest || 'N/A'}</span>
                            {lead.quantity !== null && (
                              <>
                                {' '}
                                · Qty{' '}
                                <span className="font-mono-tabular font-medium">
                                  {lead.quantity.toLocaleString()}
                                </span>{' '}
                                {lead.unit}
                              </>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {lead.orgType.replace(/_/g, ' ')} · {lead.territory} ·{' '}
                            {lead.therapeuticArea}
                          </p>
                        </div>
                        <div className="text-right shrink-0 space-y-1">
                          {lead.qualificationScore !== null ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-mono-tabular text-sm font-semibold text-blue-700">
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
                          ) : (
                            <p className="text-xs font-medium text-slate-500">Not scored</p>
                          )}
                          <p className="text-[11px] text-slate-500">
                            {lead.isScoreProvisional ? 'Provisional · Pending pricing' : 'Verified score'}
                          </p>
                        </div>
                      </div>

                      <div className="mt-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        <span className="font-medium text-slate-900">Next action: </span>
                        {lead.recommendedNextAction}
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600">
                          Assigned {new Date(lead.assignedAt).toLocaleDateString()} · Contact:{' '}
                          {lead.contactName}
                        </span>
                        <span className="font-medium text-blue-700 capitalize">
                          {lead.opportunityStage.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Selected Lead Detail */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            {!selectedLead ? (
              <p className="text-sm text-slate-500">Select an assigned lead to inspect details.</p>
            ) : (
              <div className="space-y-5">
                <div className="pb-4 border-b border-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-blue-700 font-medium">
                      {selectedLead.referenceCode || `Lead #${selectedLead.leadId}`} ·{' '}
                      {selectedLead.therapeuticArea}
                    </p>
                    {selectedLead.scoreCategory && (
                      <span className="text-xs font-semibold text-slate-900">
                        {selectedLead.scoreCategory} ({selectedLead.qualificationScore}/100)
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 font-display font-semibold text-lg text-slate-900">
                    {selectedLead.orgName}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    {selectedLead.contactName} · {selectedLead.orgEmail}
                    {selectedLead.orgPhone ? ` · ${selectedLead.orgPhone}` : ''}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Assigned: {new Date(selectedLead.assignedAt).toLocaleDateString()} · Email
                    notification:{' '}
                    {selectedLead.emailDeliveryStatus === 'email_not_configured'
                      ? 'Email not configured'
                      : 'Pending'}
                  </p>
                </div>

                {/* Recommended Next Action */}
                <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs">
                  <p className="font-semibold text-blue-900">Recommended Next Action</p>
                  <p className="text-blue-800 mt-1 leading-relaxed">
                    {selectedLead.recommendedNextAction}
                  </p>
                </div>

                {/* Score Breakdown */}
                {selectedLead.scoreBreakdown && (
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        Rule-Based Score Breakdown
                      </span>
                      <span className="font-mono-tabular font-semibold text-blue-700">
                        {selectedLead.scoreBreakdown.total}/100 ({selectedLead.scoreBreakdown.category}
                        {selectedLead.scoreBreakdown.isProvisional ? ' · Provisional' : ''})
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {selectedLead.scoreBreakdown.explanation}
                    </p>
                    <div className="space-y-1.5 pt-1 border-t border-slate-200">
                      <div className="flex justify-between">
                        <span className="text-slate-600">Business Potential</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {selectedLead.scoreBreakdown.businessPotential.score}/40
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {selectedLead.scoreBreakdown.businessPotential.basisLabel}
                      </p>
                      {selectedLead.scoreBreakdown.businessPotential.estimatedOrderValue !== null && (
                        <p className="text-[11px] text-slate-700 font-mono-tabular">
                          Est. Order Value: ₹
                          {selectedLead.scoreBreakdown.businessPotential.estimatedOrderValue.toLocaleString('en-IN')}
                          {selectedLead.scoreBreakdown.businessPotential.estimatedGrossProfit !== null
                            ? ` · Est. Gross Profit: ₹${selectedLead.scoreBreakdown.businessPotential.estimatedGrossProfit.toLocaleString('en-IN')}`
                            : ' (unit cost unavailable — order value proxy)'}
                        </p>
                      )}
                      <div className="flex justify-between pt-1">
                        <span className="text-slate-600">Purchase Intent</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {selectedLead.scoreBreakdown.purchaseIntent.score}/20
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Purchase Timeline</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {selectedLead.scoreBreakdown.purchaseTimeline.score}/15
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Quantity</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {selectedLead.scoreBreakdown.quantity.score}/10
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Engagement / Completeness</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {selectedLead.scoreBreakdown.engagement.score}/15
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="rep-stage-select"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Opportunity Status
                  </label>
                  <select
                    id="rep-stage-select"
                    value={selectedLead.opportunityStage}
                    onChange={(e) => handleStageUpdate(selectedLead.leadId, e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {OPPORTUNITY_STAGES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-700 mb-2">
                    Product Interest &amp; Inquiries
                  </p>
                  {selectedLeadInquiries.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {selectedLead.summaryNote || 'No inquiry details recorded.'}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {selectedLeadInquiries.map((inq) => (
                        <div
                          key={inq.id}
                          className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-2"
                        >
                          <div className="flex items-center justify-between font-medium text-slate-900">
                            <span>{inq.productInterest}</span>
                            <span className="font-mono-tabular text-blue-700">
                              {inq.referenceCode}
                            </span>
                          </div>
                          <p className="text-slate-600">
                            Qty: <span className="font-mono-tabular">{inq.quantity}</span> {inq.unit}{' '}
                            · Timeline: {inq.expectedTimeline}
                          </p>
                          <p className="text-slate-600 leading-relaxed">
                            {inq.businessRequirements}
                          </p>
                          <div className="pt-2 border-t border-slate-200 flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              value={editingQty[inq.id] ?? String(inq.quantity)}
                              onChange={(e) =>
                                setEditingQty((prev) => ({ ...prev, [inq.id]: e.target.value }))
                              }
                              aria-label={`Update quantity for ${inq.referenceCode}`}
                              className="w-24 px-2 py-1 text-xs font-mono-tabular border border-slate-300 rounded bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => handleRecalculateQuantity(inq.id)}
                              className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded"
                            >
                              Update Qty &amp; Rescore
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      ) : activeTab === 'followups' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Follow-Up Tasks
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {followUps.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">No follow-up tasks scheduled.</div>
              ) : (
                followUps.map((task) => {
                  const lead = assignedLeads.find((l) => l.leadId === task.leadId);
                  return (
                    <div key={task.id} className="p-4 flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-slate-900">{task.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {lead?.orgName || `Lead #${task.leadId}`} · Due{' '}
                          <span className="font-mono-tabular">{task.dueDate}</span> · Priority:{' '}
                          <span className="capitalize">{task.priority}</span>
                        </p>
                        {task.notes && (
                          <p className="text-xs text-slate-600 mt-1">{task.notes}</p>
                        )}
                      </div>
                      <select
                        aria-label={`Status for ${task.title}`}
                        value={task.status}
                        onChange={(e) => handleToggleTaskStatus(task, e.target.value)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="pending">Pending</option>
                        <option value="completed">Completed</option>
                        <option value="rescheduled">Rescheduled</option>
                      </select>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display font-semibold text-base text-slate-900 pb-3 border-b border-slate-200">
              Schedule Follow-Up Task
            </h2>
            <form onSubmit={handleCreateTask} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assigned Lead
                </label>
                <select
                  required
                  value={taskForm.leadId}
                  onChange={(e) => setTaskForm((s) => ({ ...s, leadId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {assignedLeads.map((l) => (
                    <option key={l.leadId} value={l.leadId}>
                      {l.orgName} ({l.therapeuticArea})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Task Title</label>
                <input
                  type="text"
                  required
                  value={taskForm.title}
                  onChange={(e) => setTaskForm((s) => ({ ...s, title: e.target.value }))}
                  placeholder="e.g. Review hospital formulary tender docs"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={taskForm.dueDate}
                    onChange={(e) => setTaskForm((s) => ({ ...s, dueDate: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={taskForm.priority}
                    onChange={(e) => setTaskForm((s) => ({ ...s, priority: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={taskForm.notes}
                  onChange={(e) => setTaskForm((s) => ({ ...s, notes: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={assignedLeads.length === 0}
                className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
              >
                Create Follow-Up Task
              </button>
            </form>
          </section>
        </div>
      ) : activeTab === 'stock' ? (
        <div className="space-y-6">
          {/* Inquiry-Backed Stock & Pricing Verification */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Stock &amp; Pricing Verification
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select an assigned lead to load its saved inquiry directly from PostgreSQL,
                  verify automatic SKU or product catalog matching, submit for Commercial Manager
                  verification, and proceed to quotation once Verified.
                </p>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                Demo Data · Live ERP Integration Pending
              </span>
            </div>

            {assignedLeads.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No assigned leads available for stock and pricing verification.
              </div>
            ) : (
              <div className="p-6 space-y-6">
                {/* Lead & Saved Inquiry Selector */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="stock-assigned-lead"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Assigned Lead
                    </label>
                    <select
                      id="stock-assigned-lead"
                      value={stockLeadId}
                      onChange={(e) => handleSelectStockLead(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {assignedLeads.map((l) => (
                        <option key={l.leadId} value={l.leadId}>
                          {l.orgName} — {l.referenceCode || `Lead #${l.leadId}`} ({l.therapeuticArea})
                        </option>
                      ))}
                    </select>
                  </div>

                  {(() => {
                    const leadInquiriesForStock = inquiries.filter(
                      (i) => String(i.leadId) === stockLeadId
                    );
                    return (
                      <div>
                        <label
                          htmlFor="stock-saved-inquiry"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Saved Inquiry (PostgreSQL)
                        </label>
                        <select
                          id="stock-saved-inquiry"
                          value={stockInquiryId}
                          onChange={(e) => setStockInquiryId(e.target.value)}
                          disabled={leadInquiriesForStock.length === 0}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
                        >
                          {leadInquiriesForStock.length === 0 ? (
                            <option value="">No saved inquiry found for this lead</option>
                          ) : (
                            leadInquiriesForStock.map((inq) => (
                              <option key={inq.id} value={inq.id}>
                                {inq.referenceCode} (Inquiry #{inq.id}) — {inq.productInterest} · Qty{' '}
                                {inq.quantity}
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    );
                  })()}
                </div>

                {stockDetailLoading ? (
                  <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-500">
                    Loading saved inquiry and catalog match from PostgreSQL...
                  </div>
                ) : !stockInquiryDetail ? (
                  <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-500">
                    Select an assigned lead with a saved inquiry to inspect stock and pricing.
                  </div>
                ) : (
                  (() => {
                    const inq = stockInquiryDetail.inquiry;
                    const match = stockInquiryDetail.catalogMatch;
                    const matchedProd = match.product;
                    const latestVer = stockInquiryDetail.latestVerification;
                    const verBadge = getVerificationBadge(latestVer?.verificationStatus);
                    const canQuoteNow = Boolean(
                      stockInquiryDetail.canProceedToQuotation &&
                        matchedProd &&
                        !match.requiresConfirmation
                    );
                    const selectedManualId =
                      confirmMatchDraft[inq.id] ||
                      (matchedProd
                        ? String(matchedProd.id)
                        : products[0]
                        ? String(products[0].id)
                        : '');

                    return (
                      <div className="space-y-5">
                        {/* Match Status Header & Primary Proceed CTA */}
                        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                                {inq.referenceCode} · Inquiry #{inq.id}
                              </span>
                              <span className="text-sm font-semibold text-slate-900">
                                {inq.orgName}
                              </span>
                              {match.status === 'sku_matched' && (
                                <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  Matched by Exact SKU
                                </span>
                              )}
                              {match.status === 'suggested_match' && (
                                <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                                  Suggested Match — Confirmation Required
                                </span>
                              )}
                              {match.status === 'unmatched' && (
                                <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                                  Catalog Match Required
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${verBadge.className}`}
                              >
                                Verification: {verBadge.label}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-1">{match.matchReason}</p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                loadDashboard();
                                fetchInquiryStockPricing(inq.id);
                              }}
                              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap"
                            >
                              Refresh Status
                            </button>
                            <button
                              type="button"
                              disabled={!canQuoteNow}
                              onClick={() => handleProceedToQuotation(stockInquiryDetail)}
                              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed rounded-lg whitespace-nowrap"
                            >
                              {canQuoteNow
                                ? 'Proceed to Quotation Request'
                                : 'Quotation Locked (Awaiting Verification)'}
                            </button>
                          </div>
                        </div>

                        {/* Manager Verification Review Status & Comments */}
                        <div
                          className={`p-4 rounded-lg border text-xs space-y-1.5 ${
                            latestVer?.verificationStatus === 'verified'
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                              : latestVer?.verificationStatus === 'rejected'
                              ? 'bg-red-50/70 border-red-200 text-red-900'
                              : latestVer?.verificationStatus === 'clarification_requested'
                              ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                              : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-semibold">
                              Commercial Manager Verification Status: {verBadge.label}
                            </p>
                            {latestVer && (
                              <span className="font-mono-tabular text-[11px] opacity-80">
                                Submitted {new Date(latestVer.createdAt).toLocaleString()}
                              </span>
                            )}
                          </div>
                          {!latestVer ? (
                            <p>
                              No verification request has been submitted for this inquiry yet.
                              Review the saved inquiry and demo catalog values below, then submit a
                              verification request to the Commercial Manager before quoting.
                            </p>
                          ) : latestVer.verificationStatus === 'verified' ? (
                            <p>
                              Demo stock and pricing were verified
                              {latestVer.reviewedByName
                                ? ` by ${latestVer.reviewedByName}`
                                : ' by the Commercial Manager'}
                              {latestVer.reviewedAt
                                ? ` on ${new Date(latestVer.reviewedAt).toLocaleString()}`
                                : ''}
                              . You may now proceed to submit a quotation request. (Demo data only —
                              live ERP integration remains pending.)
                            </p>
                          ) : latestVer.verificationStatus === 'pending' ? (
                            <p>
                              Submitted to the Commercial Manager for demo stock and pricing review.
                              Quotation requests remain locked until the manager clicks Verify.
                            </p>
                          ) : (
                            <p>
                              {latestVer.verificationStatus === 'rejected'
                                ? 'This verification request was rejected by the Commercial Manager. Review the reason below and submit an updated verification request before quoting.'
                                : 'The Commercial Manager requested clarification before verifying. Review the comment below and submit an updated verification request.'}
                            </p>
                          )}
                          {latestVer?.responseNotes && (
                            <div className="mt-2 pt-2 border-t border-current/15">
                              <span className="font-semibold">
                                Manager Comments
                                {latestVer.reviewedByName ? ` (${latestVer.reviewedByName})` : ''}:{' '}
                              </span>
                              <span>{latestVer.responseNotes}</span>
                            </div>
                          )}
                        </div>

                        {/* Auto-Retrieved Inquiry Details (No Manual Re-Entry) */}
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2.5">
                            Saved Inquiry Details (Retrieved Automatically)
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Product Name</p>
                              <p className="font-semibold text-slate-900 mt-0.5">
                                {inq.productName}
                              </p>
                              {inq.inquiryProductInterest !== inq.productName && (
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  Lead requested: {inq.inquiryProductInterest}
                                </p>
                              )}
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Formulation</p>
                              <p className="font-semibold text-slate-900 mt-0.5">
                                {inq.formulation ||
                                  (matchedProd && match.status === 'suggested_match'
                                    ? `${matchedProd.formulation} (Suggested)`
                                    : 'Pending catalog match')}
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">SKU</p>
                              <p className="font-mono-tabular font-semibold text-blue-700 mt-0.5">
                                {inq.requestedSku ||
                                  (matchedProd && match.status === 'suggested_match'
                                    ? `${matchedProd.sku} (Suggested)`
                                    : 'No SKU provided')}
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Requested Quantity &amp; Unit</p>
                              <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                                {inq.requestedQuantity.toLocaleString()} {inq.unitOfMeasure}
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Therapeutic Area</p>
                              <p className="font-semibold text-slate-900 mt-0.5">
                                {inq.therapeuticArea}
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Delivery Territory</p>
                              <p className="font-semibold text-slate-900 mt-0.5">
                                {inq.deliveryTerritory}
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Urgency</p>
                              <p className="font-semibold text-slate-900 mt-0.5 capitalize">
                                {inq.urgency}
                                <span className="font-normal text-slate-500">
                                  {' '}
                                  ({inq.expectedTimeline})
                                </span>
                              </p>
                            </div>
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <p className="text-slate-500">Buyer Requirements</p>
                              <p className="text-slate-800 mt-0.5">
                                {inq.businessRequirements || 'None specified'}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Matched Catalog Stock & Pricing Summary */}
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Matched Manager Catalog Demo Stock &amp; Pricing
                            </h3>
                            <span className="text-[11px] font-medium text-amber-800">
                              Demo Data Only · Live ERP Integration Pending
                            </span>
                          </div>
                          {matchedProd ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-lg bg-blue-50/50 border border-blue-200 text-xs">
                              <div>
                                <p className="text-slate-600">Catalog Product</p>
                                <p className="font-mono-tabular font-semibold text-blue-800 mt-0.5">
                                  {matchedProd.sku}
                                </p>
                                <p className="font-medium text-slate-900">{matchedProd.name}</p>
                                <p className="text-[11px] text-slate-600">
                                  {matchedProd.formulation}
                                </p>
                              </div>
                              <div>
                                <p className="text-slate-600">Demo Stock Available</p>
                                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5 text-sm">
                                  {match.stockStatus === 'demo_available' &&
                                  matchedProd.availableStockQuantity !== null &&
                                  matchedProd.availableStockQuantity !== undefined
                                    ? `${matchedProd.availableStockQuantity.toLocaleString()} ${matchedProd.unitOfMeasure}`
                                    : 'Pending Verification'}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  {match.stockStatus === 'demo_available' &&
                                  matchedProd.availableStockQuantity !== null &&
                                  matchedProd.availableStockQuantity !== undefined &&
                                  matchedProd.availableStockQuantity >= inq.requestedQuantity
                                    ? 'Sufficient for requested quantity'
                                    : match.stockStatus === 'demo_available'
                                    ? 'Below requested quantity'
                                    : 'Awaiting manager stock update'}
                                </p>
                              </div>
                              <div>
                                <p className="text-slate-600">Demo Unit Price</p>
                                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5 text-sm">
                                  {match.pricingStatus === 'demo_available' &&
                                  matchedProd.verifiedSellingPrice !== null &&
                                  matchedProd.verifiedSellingPrice !== undefined
                                    ? `₹${matchedProd.verifiedSellingPrice.toLocaleString('en-IN')}`
                                    : 'Pending Verification'}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  Per {matchedProd.unitOfMeasure}
                                </p>
                              </div>
                              <div>
                                <p className="text-slate-600">Estimated Order Value</p>
                                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5 text-sm">
                                  {match.estimatedOrderValue !== null &&
                                  match.estimatedOrderValue !== undefined
                                    ? `₹${match.estimatedOrderValue.toLocaleString('en-IN')}`
                                    : 'Pending Verification'}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  {inq.requestedQuantity.toLocaleString()} × unit price
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="p-4 rounded-lg bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                              No exact SKU or product name/formulation match was found in the
                              manager catalog. Select a catalog product below to link and verify
                              stock &amp; pricing.
                            </div>
                          )}
                        </div>

                        {/* Confirmation Step when SKU was absent (Suggested Match or Unmatched) */}
                        {(match.requiresConfirmation || match.status === 'unmatched') && (
                          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3">
                            <p className="text-xs font-semibold text-amber-900">
                              {match.status === 'suggested_match'
                                ? 'No SKU was provided by the lead. Please confirm the suggested product match below before proceeding to quotation:'
                                : 'Select the matching catalog product for this inquiry:'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2.5">
                              <select
                                aria-label={`Confirm catalog product for ${inq.orgName}`}
                                value={selectedManualId}
                                onChange={(e) =>
                                  setConfirmMatchDraft((prev) => ({
                                    ...prev,
                                    [inq.id]: e.target.value,
                                  }))
                                }
                                className="flex-1 min-w-[260px] px-3 py-2 text-xs border border-amber-300 rounded-lg bg-white"
                              >
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.sku} — {p.name} ({p.formulation})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!selectedManualId}
                                onClick={() =>
                                  handleConfirmCatalogMatch(inq.id, Number(selectedManualId))
                                }
                                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                              >
                                {match.status === 'suggested_match'
                                  ? 'Confirm Suggested Match'
                                  : 'Confirm Catalog Match'}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Submit Stock & Pricing Verification Request to Manager */}
                        <form
                          onSubmit={handleSubmitStockEnquiry}
                          className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end gap-3"
                        >
                          <div className="flex-1">
                            <label
                              htmlFor="stock-verification-note"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Verification Note / Clarification Response for Manager
                            </label>
                            <input
                              id="stock-verification-note"
                              type="text"
                              value={stockVerificationNote}
                              onChange={(e) => setStockVerificationNote(e.target.value)}
                              placeholder="Optional note or clarification details for Commercial Manager..."
                              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                            />
                          </div>
                          <button
                            type="submit"
                            className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap"
                          >
                            {latestVer?.verificationStatus === 'rejected' ||
                            latestVer?.verificationStatus === 'clarification_requested'
                              ? 'Resubmit Verification Request'
                              : 'Submit Verification Request'}
                          </button>
                          <button
                            type="button"
                            disabled={!canQuoteNow}
                            onClick={() => handleProceedToQuotation(stockInquiryDetail)}
                            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed rounded-lg whitespace-nowrap"
                          >
                            Proceed to Quotation Request
                          </button>
                        </form>
                      </div>
                    );
                  })()
                )}
              </div>
            )}
          </section>

          {/* Submitted Stock & Pricing Verification History */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Submitted Stock &amp; Pricing Verification Requests
              </h2>
              <span className="text-[11px] font-medium text-amber-800">
                Demo Data · Live ERP Integration Pending
              </span>
            </div>
            <div className="divide-y divide-slate-200">
              {stockEnquiries.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No stock and pricing verification requests submitted yet.
                </div>
              ) : (
                stockEnquiries.map((se) => {
                  const badge = getVerificationBadge(se.verificationStatus);
                  return (
                    <div key={se.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                              Inquiry #{se.inquiryId ?? '—'}
                              {se.referenceCode ? ` · ${se.referenceCode}` : ''}
                            </span>
                            {se.orgName && (
                              <span className="text-xs font-semibold text-slate-800">
                                {se.orgName}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-slate-900 mt-0.5">
                            {se.productName}
                            {se.sku && (
                              <span className="ml-2 font-mono-tabular text-xs font-normal text-blue-700">
                                ({se.sku})
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Qty{' '}
                            <span className="font-mono-tabular">
                              {se.requestedQuantity.toLocaleString()}
                            </span>{' '}
                            {se.unitOfMeasure || ''} · {se.deliveryTerritory} · Urgency:{' '}
                            <span className="capitalize">{se.urgency}</span> · Submitted{' '}
                            <span className="font-mono-tabular">
                              {new Date(se.createdAt).toLocaleString()}
                            </span>
                          </p>
                          {se.notes && (
                            <p className="text-xs text-slate-600 mt-1">Your note: {se.notes}</p>
                          )}
                        </div>
                        <span
                          className={`px-2.5 py-0.5 text-xs font-semibold rounded border whitespace-nowrap ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      {se.responseNotes && (
                        <div
                          className={`p-2.5 rounded-lg border text-xs ${
                            se.verificationStatus === 'verified'
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                              : se.verificationStatus === 'rejected'
                              ? 'bg-red-50/70 border-red-200 text-red-900'
                              : 'bg-amber-50/80 border-amber-200 text-amber-950'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">
                              Manager Comments
                              {se.reviewedByName ? ` (${se.reviewedByName})` : ''}:
                            </span>
                            {se.reviewedAt && (
                              <span className="font-mono-tabular text-[11px] opacity-80">
                                {new Date(se.reviewedAt).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5">{se.responseNotes}</p>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      ) : (
        /* Quotation Requests */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Submit Quotation Request to Manager
            </h2>
            <p className="text-xs text-slate-600 mt-1 pb-4 border-b border-slate-200">
              Linked directly to the lead&apos;s original inquiry and matched catalog product.
              Manager approval authorizes commercial quotation terms only and is not a confirmed
              order.
            </p>

            {(() => {
              const quoteInqIdNum = Number(quoteForm.inquiryId);
              const quoteLeadIdNum = Number(quoteForm.leadId);
              const matchedVerFromDetail =
                stockInquiryDetail &&
                (stockInquiryDetail.inquiry.id === quoteInqIdNum ||
                  (!quoteInqIdNum && stockInquiryDetail.inquiry.leadId === quoteLeadIdNum))
                  ? stockInquiryDetail.latestVerification
                  : null;
              const matchedVerFromList =
                stockEnquiries.find((se) =>
                  quoteInqIdNum
                    ? se.inquiryId === quoteInqIdNum ||
                      (se.inquiryId === null && se.leadId === quoteLeadIdNum)
                    : se.leadId === quoteLeadIdNum
                ) ?? null;
              const activeQuoteVer = matchedVerFromDetail ?? matchedVerFromList;
              const isQuoteVerified = activeQuoteVer?.verificationStatus === 'verified';
              const activeQuoteBadge = getVerificationBadge(activeQuoteVer?.verificationStatus);

              return (
                <>
                  {quoteForm.inquiryId && (
                    <div className="mt-4 p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs space-y-1">
                      <p className="font-semibold text-blue-900">
                        Linked Inquiry:{' '}
                        <span className="font-mono-tabular">
                          {quoteForm.inquiryReferenceCode || `Inquiry #${quoteForm.inquiryId}`} (ID #
                          {quoteForm.inquiryId})
                        </span>
                        {quoteForm.matchedSku ? ` · SKU ${quoteForm.matchedSku}` : ''}
                      </p>
                      <p className="text-blue-800">
                        Demo Unit Price:{' '}
                        <span className="font-mono-tabular font-semibold">
                          {quoteForm.matchedUnitPrice !== null
                            ? `₹${quoteForm.matchedUnitPrice.toLocaleString('en-IN')}`
                            : 'Pending Verification'}
                        </span>{' '}
                        · Est. Order Value:{' '}
                        <span className="font-mono-tabular font-semibold">
                          {quoteForm.matchedUnitPrice !== null
                            ? `₹${(quoteForm.matchedUnitPrice * Math.max(1, Number(quoteForm.requestedQuantity) || 0)).toLocaleString('en-IN')}`
                            : 'Pending Verification'}
                        </span>
                      </p>
                      <p className="text-[11px] text-amber-800">
                        Demo Data Only · Live ERP Integration Pending
                      </p>
                    </div>
                  )}

                  {!isQuoteVerified ? (
                    <div className="mt-4 p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          Stock &amp; Pricing Verification Required
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${activeQuoteBadge.className}`}
                        >
                          {activeQuoteBadge.label}
                        </span>
                      </div>
                      <p>
                        You can submit a quotation request only after a Commercial Manager marks
                        this inquiry&apos;s Stock &amp; Pricing verification request as{' '}
                        <strong>Verified</strong>.
                      </p>
                      {activeQuoteVer?.responseNotes && (
                        <p className="pt-1 border-t border-amber-200">
                          <strong>Manager Comment:</strong> {activeQuoteVer.responseNotes}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (quoteForm.leadId) {
                            handleSelectStockLead(quoteForm.leadId);
                          }
                          setActiveTab('stock');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-md"
                      >
                        Go to Stock &amp; Pricing Verification
                      </button>
                    </div>
                  ) : (
                    <div className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                      <span className="font-semibold">Stock &amp; Pricing Verified</span>
                      {activeQuoteVer?.reviewedByName
                        ? ` by ${activeQuoteVer.reviewedByName}`
                        : ''}
                      {activeQuoteVer?.reviewedAt
                        ? ` on ${new Date(activeQuoteVer.reviewedAt).toLocaleString()}`
                        : ''}
                      . Ready to submit quotation request.
                    </div>
                  )}

                  <form onSubmit={handleSubmitQuotation} className="mt-4 space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Assigned Lead
                      </label>
                      <select
                        required
                        value={quoteForm.leadId}
                        onChange={(e) => handleSelectQuoteLead(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {assignedLeads.map((l) => (
                          <option key={l.leadId} value={l.leadId}>
                            {l.orgName} ({l.therapeuticArea})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Matched Catalog Product Summary
                      </label>
                      <input
                        type="text"
                        required
                        value={quoteForm.productSummary}
                        onChange={(e) =>
                          setQuoteForm((s) => ({ ...s, productSummary: e.target.value }))
                        }
                        placeholder="Loaded from matched inquiry product"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Requested Quantity (From Saved Inquiry)
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={quoteForm.requestedQuantity}
                        onChange={(e) =>
                          setQuoteForm((s) => ({ ...s, requestedQuantity: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Proposed Delivery &amp; Commercial Terms
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={quoteForm.proposedTerms}
                        onChange={(e) =>
                          setQuoteForm((s) => ({ ...s, proposedTerms: e.target.value }))
                        }
                        placeholder="e.g. Staggered cold-chain delivery, Net-45 institutional payment terms"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Commercial Justification for Manager
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={quoteForm.justification}
                        onChange={(e) =>
                          setQuoteForm((s) => ({ ...s, justification: e.target.value }))
                        }
                        placeholder="Explain institutional commitment, tender timeline, or volume tier..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={assignedLeads.length === 0 || !isQuoteVerified}
                      className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed rounded-lg"
                    >
                      {isQuoteVerified
                        ? 'Submit Quotation Request'
                        : 'Verification Required Before Quoting'}
                    </button>
                  </form>
                </>
              );
            })()}
          </section>

          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                My Quotation Requests
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {quotations.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No quotation requests submitted yet.
                </div>
              ) : (
                quotations.map((q) => (
                  <div key={q.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="font-mono-tabular text-xs text-blue-700 font-semibold">
                          {q.quotationNumber}
                        </p>
                        <p className="text-sm font-semibold text-slate-900">{q.productSummary}</p>
                      </div>
                      <span className="text-xs font-semibold capitalize text-slate-800">
                        {q.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{q.proposedTerms}</p>
                    <p className="text-xs text-slate-500">
                      Qty <span className="font-mono-tabular">{q.requestedQuantity.toLocaleString()}</span>
                      {q.matchedUnitPrice !== null && q.matchedUnitPrice !== undefined && (
                        <>
                          {' '}
                          · Demo Unit Price{' '}
                          <span className="font-mono-tabular">₹{q.matchedUnitPrice.toLocaleString('en-IN')}</span>
                        </>
                      )}
                      {q.estimatedOrderValue !== null && q.estimatedOrderValue !== undefined && (
                        <>
                          {' '}
                          · Est. Value{' '}
                          <span className="font-mono-tabular font-medium">
                            ₹{q.estimatedOrderValue.toLocaleString('en-IN')}
                          </span>
                        </>
                      )}{' '}
                      · Pricing: {q.pricingStatus.replace(/_/g, ' ')}
                    </p>
                    {q.managerNotes && (
                      <div className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        Manager Note: {q.managerNotes}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
