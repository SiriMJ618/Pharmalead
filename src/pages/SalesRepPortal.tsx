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
  SessionUser,
  StockEnquiryItem,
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

  // Stock & pricing enquiry form
  const [stockForm, setStockForm] = useState({
    leadId: '',
    productId: '',
    productName: '',
    requestedQuantity: '100',
    deliveryTerritory: user.representative?.territory || '',
    urgency: 'standard',
    notes: '',
  });

  // Quotation request form
  const [quoteForm, setQuoteForm] = useState({
    leadId: '',
    inquiryId: '',
    productId: '',
    catalogMatchType: 'manual',
    matchedUnitPrice: null as number | null,
    estimatedOrderValue: null as number | null,
    productSummary: '',
    requestedQuantity: '100',
    proposedTerms: '',
    justification: '',
  });

  // Manual catalog confirmation selection per inquiry
  const [confirmMatchDraft, setConfirmMatchDraft] = useState<Record<number, string>>({});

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
      setAssignedLeads(nextAssignedLeads);
      setInquiries(Array.isArray(dashRes?.inquiries) ? dashRes.inquiries : []);
      setFollowUps(Array.isArray(dashRes?.followUps) ? dashRes.followUps : []);
      setStockEnquiries(Array.isArray(dashRes?.stockEnquiries) ? dashRes.stockEnquiries : []);
      setQuotations(Array.isArray(dashRes?.quotations) ? dashRes.quotations : []);
      setProducts(Array.isArray(prodRes?.products) ? prodRes.products : []);
      setNotifications(Array.isArray(notifRes?.notifications) ? notifRes.notifications : []);

      if (nextAssignedLeads[0]) {
        const firstId = nextAssignedLeads[0].leadId;
        setSelectedLeadId((prev) => prev ?? firstId);
        setTaskForm((s) => ({ ...s, leadId: s.leadId || String(firstId) }));
        setStockForm((s) => ({ ...s, leadId: s.leadId || String(firstId) }));
        setQuoteForm((s) => ({ ...s, leadId: s.leadId || String(firstId) }));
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

  const handleSubmitStockEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/rep/stock-enquiries', {
        method: 'POST',
        body: JSON.stringify({
          ...stockForm,
          leadId: Number(stockForm.leadId),
          productId: stockForm.productId ? Number(stockForm.productId) : null,
          requestedQuantity: Number(stockForm.requestedQuantity),
        }),
      });
      setStockForm((s) => ({ ...s, notes: '' }));
      setFeedback(
        'Stock & pricing enquiry logged (awaiting ERP inventory & pricing integration).'
      );
      await loadDashboard();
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm catalog match.');
    }
  };

  const handlePrepareQuotationFromMatch = (lead: RepAssignedLead) => {
    const match = lead.catalogMatch;
    if (!match?.product) return;
    const qty = match.requestedQuantity || lead.quantity || 1;
    setQuoteForm((s) => ({
      ...s,
      leadId: String(lead.leadId),
      inquiryId: lead.inquiryId ? String(lead.inquiryId) : '',
      productId: String(match.product!.id),
      catalogMatchType: match.status === 'sku_matched' ? 'sku_match' : 'confirmed_suggestion',
      matchedUnitPrice: match.product!.verifiedSellingPrice ?? null,
      estimatedOrderValue: match.estimatedOrderValue ?? null,
      productSummary: `${match.product!.sku} — ${match.product!.name} (${match.product!.formulation})`,
      requestedQuantity: String(qty),
    }));
    setActiveTab('quotations');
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
        productId: '',
        catalogMatchType: 'manual',
        matchedUnitPrice: null,
        estimatedOrderValue: null,
        productSummary: '',
        proposedTerms: '',
        justification: '',
      }));
      setFeedback(
        'Quotation request sent to Manager Quotation Approvals (approval authorizes commercial terms only, not a confirmed order).'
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
      onSelectTab={(id) => setActiveTab(id as typeof activeTab)}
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
                          Est. Order Value: $
                          {selectedLead.scoreBreakdown.businessPotential.estimatedOrderValue.toLocaleString()}
                          {selectedLead.scoreBreakdown.businessPotential.estimatedGrossProfit !== null
                            ? ` · Est. Gross Profit: $${selectedLead.scoreBreakdown.businessPotential.estimatedGrossProfit.toLocaleString()}`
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
          {/* Automatic Catalog Match & Demo Stock/Pricing View */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Assigned Lead Catalog Match &amp; Demo Stock / Pricing
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically matches assigned leads by SKU, or suggests matches by product name
                  and formulation for confirmation. Live ERP integration remains pending.
                </p>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                Demo Catalog Data · Live ERP Pending
              </span>
            </div>

            {assignedLeads.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No assigned leads available for catalog matching.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {assignedLeads.map((lead) => {
                  const match = lead.catalogMatch;
                  const matchedProd = match?.product;
                  const selectedManualId =
                    (lead.inquiryId ? confirmMatchDraft[lead.inquiryId] : '') ||
                    (matchedProd ? String(matchedProd.id) : products[0] ? String(products[0].id) : '');

                  return (
                    <div key={lead.leadId} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {lead.referenceCode && (
                              <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                                {lead.referenceCode}
                              </span>
                            )}
                            <p className="text-sm font-semibold text-slate-900">{lead.orgName}</p>
                            {match?.status === 'sku_matched' && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                Matched by SKU
                              </span>
                            )}
                            {match?.status === 'suggested_match' && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                                Suggested Match — Confirmation Required
                              </span>
                            )}
                            {(!match || match.status === 'unmatched') && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                                Catalog match required
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            Requested: <span className="font-medium">{lead.productInterest || 'N/A'}</span>
                            {lead.requestedSku ? ` (SKU: ${lead.requestedSku})` : ''} · Qty{' '}
                            <span className="font-mono-tabular font-medium">
                              {lead.quantity?.toLocaleString() ?? 'N/A'}
                            </span>{' '}
                            {lead.unit || ''}
                          </p>
                          {match && (
                            <p className="text-[11px] text-slate-500 mt-0.5">{match.matchReason}</p>
                          )}
                        </div>

                        {matchedProd && !match?.requiresConfirmation && (
                          <button
                            type="button"
                            onClick={() => handlePrepareQuotationFromMatch(lead)}
                            className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                          >
                            Use Matched Values for Quotation
                          </button>
                        )}
                      </div>

                      {matchedProd ? (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                          <div className="col-span-2 sm:col-span-1">
                            <p className="text-slate-500">Matched Catalog SKU</p>
                            <p className="font-mono-tabular font-semibold text-blue-700 mt-0.5">
                              {matchedProd.sku}
                            </p>
                            <p className="text-[11px] text-slate-600 truncate" title={matchedProd.formulation}>
                              {matchedProd.name}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Available Demo Stock</p>
                            <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                              {match?.stockStatus === 'demo_available' &&
                              matchedProd.availableStockQuantity !== null &&
                              matchedProd.availableStockQuantity !== undefined
                                ? `${matchedProd.availableStockQuantity.toLocaleString()} ${matchedProd.unitOfMeasure}`
                                : 'Pending verification'}
                            </p>
                            <p className="text-[10px] text-amber-700">Demo data</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Demo Unit Price</p>
                            <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                              {match?.pricingStatus === 'demo_available' &&
                              matchedProd.verifiedSellingPrice !== null &&
                              matchedProd.verifiedSellingPrice !== undefined
                                ? `$${matchedProd.verifiedSellingPrice.toLocaleString()}`
                                : 'Pending verification'}
                            </p>
                            <p className="text-[10px] text-amber-700">ERP sync pending</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Requested Quantity</p>
                            <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                              {match?.requestedQuantity.toLocaleString() ?? 0} {lead.unit || ''}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Estimated Order Value</p>
                            <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                              {match?.estimatedOrderValue !== null &&
                              match?.estimatedOrderValue !== undefined
                                ? `$${match.estimatedOrderValue.toLocaleString()}`
                                : 'Pending verification'}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                          Catalog match required — no SKU or product name/formulation match was
                          found automatically. Select a demo catalog product below to confirm a
                          match.
                        </div>
                      )}

                      {lead.inquiryId && (match?.requiresConfirmation || match?.status === 'unmatched') && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <select
                            aria-label={`Select catalog product for ${lead.orgName}`}
                            value={selectedManualId}
                            onChange={(e) =>
                              setConfirmMatchDraft((prev) => ({
                                ...prev,
                                [lead.inquiryId!]: e.target.value,
                              }))
                            }
                            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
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
                              handleConfirmCatalogMatch(lead.inquiryId!, Number(selectedManualId))
                            }
                            className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                          >
                            {match?.status === 'suggested_match'
                              ? 'Confirm Suggested Match'
                              : 'Confirm Catalog Match'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Stock &amp; Pricing Enquiry Form
            </h2>
            <p className="text-xs text-slate-600 mt-1 pb-4 border-b border-slate-200">
              Live ERP inventory and pricing feeds remain pending integration. Submitted enquiries are
              logged to PostgreSQL for verification.
            </p>

            <form onSubmit={handleSubmitStockEnquiry} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assigned Lead
                </label>
                <select
                  required
                  value={stockForm.leadId}
                  onChange={(e) => setStockForm((s) => ({ ...s, leadId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {assignedLeads.map((l) => (
                    <option key={l.leadId} value={l.leadId}>
                      {l.orgName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Catalog Product
                </label>
                <select
                  value={stockForm.productId}
                  onChange={(e) => {
                    const p = products.find((item) => String(item.id) === e.target.value);
                    setStockForm((s) => ({
                      ...s,
                      productId: e.target.value,
                      productName: p ? p.name : s.productName,
                    }));
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select catalog product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={stockForm.productName}
                  onChange={(e) => setStockForm((s) => ({ ...s, productName: e.target.value }))}
                  placeholder="Enter product name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Requested Quantity
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={stockForm.requestedQuantity}
                    onChange={(e) =>
                      setStockForm((s) => ({ ...s, requestedQuantity: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
                  <select
                    value={stockForm.urgency}
                    onChange={(e) => setStockForm((s) => ({ ...s, urgency: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="standard">Standard</option>
                    <option value="priority">Priority</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Delivery Territory
                </label>
                <input
                  type="text"
                  required
                  value={stockForm.deliveryTerritory}
                  onChange={(e) =>
                    setStockForm((s) => ({ ...s, deliveryTerritory: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={stockForm.notes}
                  onChange={(e) => setStockForm((s) => ({ ...s, notes: e.target.value }))}
                  placeholder="Lot shelf-life or cold-chain warehouse notes..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={assignedLeads.length === 0}
                className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
              >
                Log Stock &amp; Pricing Enquiry
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Submitted Stock &amp; Pricing Enquiries
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {stockEnquiries.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">No stock enquiries logged yet.</div>
              ) : (
                stockEnquiries.map((se) => (
                  <div key={se.id} className="p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{se.productName}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Qty <span className="font-mono-tabular">{se.requestedQuantity}</span> ·{' '}
                          {se.deliveryTerritory} · Urgency: {se.urgency}
                        </p>
                        {se.notes && <p className="text-xs text-slate-600 mt-1">{se.notes}</p>}
                      </div>
                      <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                        {se.erpStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
          </div>
        </div>
      ) : (
        /* Quotation Requests */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Submit Quotation Request to Manager
            </h2>
            <p className="text-xs text-slate-600 mt-1 pb-4 border-b border-slate-200">
              Uses matched demo catalog values when confirmed. Manager approval authorizes commercial
              quotation terms only and is not a confirmed order (live ERP integration pending).
            </p>

            {quoteForm.productId && (
              <div className="mt-4 p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs space-y-1">
                <p className="font-semibold text-blue-900">
                  Matched Demo Catalog Pricing Attached
                </p>
                <p className="text-blue-800">
                  Demo Unit Price:{' '}
                  <span className="font-mono-tabular font-semibold">
                    {quoteForm.matchedUnitPrice !== null
                      ? `$${quoteForm.matchedUnitPrice.toLocaleString()}`
                      : 'Pending verification'}
                  </span>{' '}
                  · Est. Order Value:{' '}
                  <span className="font-mono-tabular font-semibold">
                    {quoteForm.matchedUnitPrice !== null
                      ? `$${(quoteForm.matchedUnitPrice * Math.max(1, Number(quoteForm.requestedQuantity) || 0)).toLocaleString()}`
                      : 'Pending verification'}
                  </span>
                </p>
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
                  onChange={(e) => setQuoteForm((s) => ({ ...s, leadId: e.target.value }))}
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
                  Product Summary
                </label>
                <input
                  type="text"
                  required
                  value={quoteForm.productSummary}
                  onChange={(e) => setQuoteForm((s) => ({ ...s, productSummary: e.target.value }))}
                  placeholder="e.g. OncoShield Mab-400 Concentrate (450 Vials)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Requested Quantity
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
                  onChange={(e) => setQuoteForm((s) => ({ ...s, proposedTerms: e.target.value }))}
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
                  onChange={(e) => setQuoteForm((s) => ({ ...s, justification: e.target.value }))}
                  placeholder="Explain institutional commitment, tender timeline, or volume tier..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={assignedLeads.length === 0}
                className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
              >
                Submit Quotation Request
              </button>
            </form>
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
                          <span className="font-mono-tabular">${q.matchedUnitPrice.toLocaleString()}</span>
                        </>
                      )}
                      {q.estimatedOrderValue !== null && q.estimatedOrderValue !== undefined && (
                        <>
                          {' '}
                          · Est. Value{' '}
                          <span className="font-mono-tabular font-medium">
                            ${q.estimatedOrderValue.toLocaleString()}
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
