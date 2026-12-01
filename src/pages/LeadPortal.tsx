import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardList, MessageSquare, Send, CheckCircle2 } from 'lucide-react';
import { PortalShell, type PortalNavItem } from '../components/PortalShell';
import { useAuth } from '../context/AuthContext';
import type {
  LeadApprovedRequestItem,
  LeadInquiryItem,
  NotificationItem,
  ProductItem,
  SessionUser,
} from '../types';

interface LeadPortalProps {
  user: SessionUser;
  onLogout: () => void;
}

interface ChatMessage {
  id: string;
  sender: 'assistant' | 'user';
  text: string;
}

function formatInr(amount: number | null | undefined): string | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

const CHAT_STEPS: {
  key:
    | 'productCategory'
    | 'productInterest'
    | 'therapeuticArea'
    | 'territory'
    | 'quantity'
    | 'purchaseIntent'
    | 'expectedTimeline'
    | 'businessRequirements';
  prompt: string;
  placeholder: string;
  quickOptions?: string[];
}[] = [
  {
    key: 'productCategory',
    prompt: 'Which pharmaceutical product category are you inquiring about?',
    placeholder: 'e.g. Oncology Biologics, Diagnostic Reagents',
    quickOptions: [
      'Oncology Biologics',
      'Diagnostic Reagents',
      'Cardiovascular Therapeutics',
      'Immunology Biologics',
    ],
  },
  {
    key: 'productInterest',
    prompt: 'Which specific product formulation or SKU are you interested in?',
    placeholder: 'e.g. OncoShield Mab-400 Concentrate',
  },
  {
    key: 'therapeuticArea',
    prompt: 'What is the primary therapeutic or clinical area?',
    placeholder: 'e.g. Oncology, Molecular Diagnostics, Cardiology',
    quickOptions: ['Oncology', 'Molecular Diagnostics', 'Cardiology', 'Immunology', 'Pulmonology'],
  },
  {
    key: 'territory',
    prompt: 'Which delivery territory or region should fulfill this request?',
    placeholder: 'e.g. Shimoga, India, Bangalore, India, or Mumbai, India',
    quickOptions: ['Shimoga, India', 'Bangalore, India', 'Mumbai, India'],
  },
  {
    key: 'quantity',
    prompt: 'What estimated order quantity do you require?',
    placeholder: 'Enter numeric quantity (e.g. 250)',
  },
  {
    key: 'purchaseIntent',
    prompt: 'What is your current purchase intent stage?',
    placeholder: 'e.g. budget_approved, annual_contract, urgent_procurement, exploratory',
    quickOptions: ['exploratory', 'budget_approved', 'urgent_procurement', 'annual_contract'],
  },
  {
    key: 'expectedTimeline',
    prompt: 'What is your expected procurement timeline?',
    placeholder: 'e.g. Within 30 days, 30-60 days, Q1 2027',
    quickOptions: ['Within 14 days', 'Within 30 days', '30-60 days', '60-90 days'],
  },
  {
    key: 'businessRequirements',
    prompt:
      'Please share any regulatory, cold-chain, batch, or tender requirements for our commercial team.',
    placeholder: 'e.g. 2-8°C validated cold-chain telemetry and Certificate of Analysis required.',
  },
];

export function LeadPortal({ user, onLogout }: LeadPortalProps) {
  const { apiFetch } = useAuth();
  const [activeTab, setActiveTab] = useState<'assistant' | 'inquiries'>('assistant');
  const [inquiries, setInquiries] = useState<LeadInquiryItem[]>([]);
  const [approvedRequests, setApprovedRequests] = useState<LeadApprovedRequestItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Structured inquiry state (shared between guided chatbot and direct form)
  const [formState, setFormState] = useState({
    productId: '',
    requestedSku: '',
    productCategory: 'Oncology Biologics',
    productInterest: '',
    therapeuticArea: 'Oncology',
    territory: user.organisation?.territory || 'Shimoga, India',
    quantity: '100',
    unit: 'Vials (100mg)',
    purchaseIntent: 'budget_approved',
    expectedTimeline: 'Within 30 days',
    businessRequirements: '',
  });

  // Guided chatbot conversation state
  const [chatStepIndex, setChatStepIndex] = useState(0);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      text: `Welcome, ${user.organisation?.name || user.fullName}. Answer the 8 questions below and I will submit your inquiry and automatically route it to an eligible commercial specialist.`,
    },
    {
      id: 'q0',
      sender: 'assistant',
      text: CHAT_STEPS[0].prompt,
    },
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inqRes, prodRes, notifRes] = await Promise.all([
        apiFetch<{
          inquiries: LeadInquiryItem[];
          approvedRequests?: LeadApprovedRequestItem[];
        }>('/api/lead/inquiries'),
        apiFetch<{ products: ProductItem[] }>('/api/products'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setInquiries(Array.isArray(inqRes?.inquiries) ? inqRes.inquiries : []);
      setApprovedRequests(Array.isArray(inqRes?.approvedRequests) ? inqRes.approvedRequests : []);
      setProducts(Array.isArray(prodRes?.products) ? prodRes.products : []);
      setNotifications(Array.isArray(notifRes?.notifications) ? notifRes.notifications : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load portal data.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleMarkRead = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // Ignore transient UI update error
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // Ignore
    }
  };

  const handleProductSelect = (productIdStr: string) => {
    const prod = products.find((p) => String(p.id) === productIdStr);
    if (!prod) {
      setFormState((s) => ({ ...s, productId: '', requestedSku: '' }));
      return;
    }
    setFormState((s) => ({
      ...s,
      productId: String(prod.id),
      requestedSku: prod.sku,
      productCategory: prod.category,
      productInterest: prod.name,
      therapeuticArea: prod.therapeuticArea,
      unit: prod.unitOfMeasure,
    }));
  };

  const handleChatAnswer = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const currentStep = CHAT_STEPS[chatStepIndex];
    if (!currentStep) return;

    if (currentStep.key === 'quantity') {
      const parsed = Number(trimmed.replace(/[^0-9.]/g, ''));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setChatMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, sender: 'user', text: trimmed },
          {
            id: `err-${Date.now()}`,
            sender: 'assistant',
            text: 'Please provide a positive numeric quantity (for example: 250).',
          },
        ]);
        setChatInput('');
        return;
      }
      setFormState((s) => ({ ...s, quantity: String(Math.round(parsed)) }));
    } else {
      setFormState((s) => ({ ...s, [currentStep.key]: trimmed }));
    }

    const nextIndex = chatStepIndex + 1;
    const nextMessages: ChatMessage[] = [
      ...chatMessages,
      { id: `u-${Date.now()}`, sender: 'user', text: trimmed },
    ];

    if (nextIndex < CHAT_STEPS.length) {
      nextMessages.push({
        id: `q-${nextIndex}-${Date.now()}`,
        sender: 'assistant',
        text: CHAT_STEPS[nextIndex].prompt,
      });
      setChatStepIndex(nextIndex);
    } else {
      nextMessages.push({
        id: `done-${Date.now()}`,
        sender: 'assistant',
        text: 'All 8 inquiry details are captured. Click "Submit & Route Inquiry" below (or Submit Inquiry on the right) to save and automatically assign an eligible specialist.',
      });
      setChatStepIndex(CHAT_STEPS.length);
    }

    setChatMessages(nextMessages);
    setChatInput('');
  };

  const submitInquiryRecord = async (switchToListTab: boolean) => {
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ inquiry: LeadInquiryItem }>('/api/lead/inquiries', {
        method: 'POST',
        body: JSON.stringify({
          ...formState,
          productId: formState.productId ? Number(formState.productId) : null,
          requestedSku: formState.requestedSku.trim() || null,
          quantity: Number(formState.quantity),
          captureChannel: 'chatbot_form',
        }),
      });
      if (!res?.inquiry?.id || !res?.inquiry?.referenceCode) {
        throw new Error('Inquiry submission did not return a saved confirmation ID.');
      }
      const isAutoAssigned = res.inquiry.status === 'assigned';
      const confirmationText = isAutoAssigned
        ? `Inquiry ${res.inquiry.referenceCode} (ID #${res.inquiry.id}) saved and automatically assigned to an eligible sales representative.`
        : `Inquiry ${res.inquiry.referenceCode} (ID #${res.inquiry.id}) saved and queued for commercial manager assignment.`;
      setSuccessMsg(confirmationText);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `submitted-${Date.now()}`,
          sender: 'assistant',
          text: confirmationText,
        },
      ]);
      setFormState((s) => ({
        ...s,
        productId: '',
        requestedSku: '',
        productInterest: '',
        businessRequirements: '',
      }));
      await loadData();
      if (switchToListTab) {
        setActiveTab('inquiries');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to submit inquiry. Please check all required fields and try again.';
      setError(msg);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `submit-err-${Date.now()}`,
          sender: 'assistant',
          text: `Submission failed: ${msg}`,
        },
      ]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitInquiryRecord(true);
  };

  const navItems: PortalNavItem[] = [
    {
      id: 'assistant',
      label: 'Inquiry Assistant',
      icon: <MessageSquare className="w-4 h-4" />,
    },
    {
      id: 'inquiries',
      label: 'My Inquiries',
      icon: <ClipboardList className="w-4 h-4" />,
      badgeCount: inquiries.length,
    },
  ];

  const currentChatStep = CHAT_STEPS[chatStepIndex];

  return (
    <PortalShell
      user={user}
      portalLabel="Lead Organisation Portal"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as 'assistant' | 'inquiries')}
      notifications={notifications}
      onMarkNotificationRead={handleMarkRead}
      onMarkAllNotificationsRead={handleMarkAllRead}
      onLogout={onLogout}
    >
      {/* Welcome Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-700">
              {user.organisation?.orgType.replace(/_/g, ' ') || 'Buyer Organisation'}
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              {user.organisation?.territory || 'Territory Pending'}
            </p>
            <h1 className="mt-1 font-display font-bold text-2xl text-slate-900">
              Welcome, {user.organisation?.name || user.fullName}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Submit pharmaceutical product inquiries and track commercial review statuses scoped
              exclusively to your organisation.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className={`px-4 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                activeTab === 'assistant'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              New Inquiry
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inquiries')}
              className={`px-4 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                activeTab === 'inquiries'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              My Inquiries ({inquiries.length})
            </button>
          </div>
        </div>
      </section>

      {approvedRequests.length > 0 && (
        <section
          role="status"
          aria-live="polite"
          className="mb-6 rounded-xl bg-emerald-50 border border-emerald-200 p-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display font-semibold text-base text-emerald-950">
                  {approvedRequests.length === 1
                    ? 'Your request has been approved by our Commercial Manager'
                    : `${approvedRequests.length} of your requests have been approved by our Commercial Manager`}
                </h2>
                <p className="text-sm text-emerald-900 mt-1">
                  Good news — your organisation&apos;s commercial request has been reviewed and
                  approved. Our sales representative will follow up with you regarding final
                  delivery and quotation steps.
                </p>

                <div className="mt-3 space-y-2">
                  {approvedRequests.map((reqItem) => (
                    <div
                      key={reqItem.quotationId}
                      className="bg-white/90 border border-emerald-200 rounded-lg px-4 py-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-slate-900">
                          {reqItem.productSummary}
                          <span className="font-normal text-slate-600">
                            {' '}
                            · {reqItem.requestedQuantity.toLocaleString()}{' '}
                            {reqItem.unit || 'units'}
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {formatInr(reqItem.approvedTotalAmount) && (
                            <span className="font-mono-tabular text-xs font-bold text-slate-900 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded">
                              Total Amount: {formatInr(reqItem.approvedTotalAmount)}
                            </span>
                          )}
                          <span className="font-mono-tabular text-xs font-semibold text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded">
                            Approved · {reqItem.quotationNumber}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {reqItem.inquiryReferenceCode
                          ? `Inquiry ${reqItem.inquiryReferenceCode} · `
                          : ''}
                        {reqItem.territory ? `${reqItem.territory} · ` : ''}
                        {formatInr(reqItem.approvedTotalAmount)
                          ? `Total: ${formatInr(reqItem.approvedTotalAmount)} · `
                          : 'Total Amount: Pending Verification · '}
                        Approved on {new Date(reqItem.approvedAt).toLocaleDateString()} · Terms:{' '}
                        {reqItem.proposedTerms}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {activeTab !== 'inquiries' && (
              <button
                type="button"
                onClick={() => setActiveTab('inquiries')}
                className="px-4 py-2 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start"
              >
                View My Inquiries
              </button>
            )}
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {successMsg && (
        <div className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {activeTab === 'assistant' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Guided Chatbot Interface */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col h-[640px]">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Guided Inquiry Chatbot
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Structured intake workflow · NLP AI extraction pending future connection
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                      msg.sender === 'user'
                        ? 'bg-blue-700 text-white'
                        : 'bg-white border border-slate-200 text-slate-800'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))}
            </div>

            {currentChatStep?.quickOptions && (
              <div className="px-4 py-2.5 border-t border-slate-200 bg-white flex flex-wrap gap-1.5">
                {currentChatStep.quickOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => handleChatAnswer(opt)}
                    className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}

            {!currentChatStep && (
              <div className="px-4 py-3 border-t border-slate-200 bg-blue-50/60 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitInquiryRecord(false)}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {submitting ? 'Submitting & Routing...' : 'Submit & Route Inquiry'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChatStepIndex(0);
                    setChatMessages((prev) => [
                      ...prev,
                      {
                        id: `restart-${Date.now()}`,
                        sender: 'assistant',
                        text: CHAT_STEPS[0].prompt,
                      },
                    ]);
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Start New Chat
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleChatAnswer(chatInput);
              }}
              className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={!currentChatStep}
                placeholder={
                  currentChatStep
                    ? currentChatStep.placeholder
                    : 'All steps captured — click Submit & Route Inquiry above'
                }
                className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
              />
              <button
                type="submit"
                disabled={!currentChatStep || !chatInput.trim()}
                className="p-2.5 text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </section>

          {/* Companion Structured Inquiry Form */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <div className="pb-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Product Inquiry Submission Form
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review or edit all 8 inquiry fields directly before submitting to PostgreSQL.
                </p>
              </div>
              <span className="text-xs text-slate-500 whitespace-nowrap">
                Step {Math.min(chatStepIndex + 1, CHAT_STEPS.length)} of {CHAT_STEPS.length}
              </span>
            </div>

            <form onSubmit={handleSubmitInquiry} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="catalog-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Select from Pharmaceutical Catalog (Optional)
                  </label>
                  <select
                    id="catalog-select"
                    value={formState.productId}
                    onChange={(e) => handleProductSelect(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="">Custom / Manual Product Entry</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name} ({p.formulation})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="inq-sku"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Product SKU (Optional)
                  </label>
                  <input
                    id="inq-sku"
                    type="text"
                    value={formState.requestedSku}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, requestedSku: e.target.value }))
                    }
                    placeholder="e.g. ONC-MAB-400"
                    className="w-full px-3.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="inq-category"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Product Category
                  </label>
                  <input
                    id="inq-category"
                    type="text"
                    required
                    value={formState.productCategory}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, productCategory: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-interest"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Product Interest (Name / Formulation)
                  </label>
                  <input
                    id="inq-interest"
                    type="text"
                    required
                    value={formState.productInterest}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, productInterest: e.target.value }))
                    }
                    placeholder="e.g. OncoShield Mab-400 Concentrate"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-therapy"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Therapeutic Area
                  </label>
                  <input
                    id="inq-therapy"
                    type="text"
                    required
                    value={formState.therapeuticArea}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, therapeuticArea: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-territory"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Territory
                  </label>
                  <input
                    id="inq-territory"
                    type="text"
                    required
                    value={formState.territory}
                    onChange={(e) => setFormState((s) => ({ ...s, territory: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-quantity"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Quantity
                  </label>
                  <input
                    id="inq-quantity"
                    type="number"
                    min={1}
                    required
                    value={formState.quantity}
                    onChange={(e) => setFormState((s) => ({ ...s, quantity: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-unit"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Unit of Measure
                  </label>
                  <input
                    id="inq-unit"
                    type="text"
                    required
                    value={formState.unit}
                    onChange={(e) => setFormState((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="inq-intent"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Purchase Intent
                  </label>
                  <select
                    id="inq-intent"
                    value={formState.purchaseIntent}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, purchaseIntent: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="exploratory">Exploratory Evaluation</option>
                    <option value="budget_approved">Budget Approved</option>
                    <option value="urgent_procurement">Urgent Procurement</option>
                    <option value="annual_contract">Annual Formulary Contract</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="inq-timeline"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Expected Purchase Timeline
                  </label>
                  <input
                    id="inq-timeline"
                    type="text"
                    required
                    value={formState.expectedTimeline}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, expectedTimeline: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="inq-requirements"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Business &amp; Regulatory Requirements
                </label>
                <textarea
                  id="inq-requirements"
                  rows={3}
                  required
                  value={formState.businessRequirements}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, businessRequirements: e.target.value }))
                  }
                  placeholder="Specify cold-chain handling, batch CoA, regulatory dossier, or delivery schedule requirements..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Your submitted inquiry is routed directly to our commercial review team.
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {submitting ? 'Submitting Inquiry...' : 'Submit Inquiry'}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : (
        /* My Inquiries Page */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                My Organisation Inquiries
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Showing only inquiries submitted by {user.organisation?.name || user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
            >
              Submit New Inquiry
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-sm text-slate-500">Loading your inquiries...</div>
          ) : inquiries.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-slate-800">No inquiries submitted yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Use the Inquiry Assistant to submit your first pharmaceutical product inquiry.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('assistant')}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg"
              >
                Open Inquiry Assistant
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Reference</th>
                    <th className="py-3 px-4">Product &amp; Therapy Area</th>
                    <th className="py-3 px-4">Territory</th>
                    <th className="py-3 px-4 text-right">Quantity</th>
                    <th className="py-3 px-4">Timeline &amp; Intent</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {inquiries.map((inq) => (
                    <tr key={inq.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-mono-tabular font-medium text-slate-900">
                          {inq.referenceCode}
                        </p>
                        <p className="font-mono-tabular text-xs text-slate-500 mt-0.5">
                          {new Date(inq.createdAt).toLocaleDateString()}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-medium text-slate-900">{inq.productInterest}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {inq.productCategory} · {inq.therapeuticArea}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-slate-700">{inq.territory}</td>
                      <td className="py-3.5 px-4 align-top text-right font-mono-tabular text-slate-900">
                        {inq.quantity.toLocaleString()} {inq.unit}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="text-slate-800">{inq.expectedTimeline}</p>
                        <p className="text-xs text-slate-500 capitalize mt-0.5">
                          {inq.purchaseIntent.replace(/_/g, ' ')}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        {inq.approvalStatus === 'approved' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded text-xs">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                              Request Approved
                            </span>
                            {inq.approvedQuotationNumber && (
                              <p className="font-mono-tabular text-xs text-slate-600 mt-1">
                                Ref: {inq.approvedQuotationNumber}
                              </p>
                            )}
                            {formatInr(inq.approvedTotalAmount) && (
                              <p className="font-mono-tabular text-xs font-semibold text-slate-900 mt-0.5">
                                Total: {formatInr(inq.approvedTotalAmount)}
                              </p>
                            )}
                            {inq.approvedAt && (
                              <p className="font-mono-tabular text-xs text-slate-500 mt-0.5">
                                Approved {new Date(inq.approvedAt).toLocaleDateString()}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <span className="font-medium text-blue-700 capitalize">
                              {inq.status.replace(/_/g, ' ')}
                            </span>
                            <p className="text-xs text-slate-500 capitalize mt-0.5">
                              Stage: {inq.leadStage.replace(/_/g, ' ')}
                            </p>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </PortalShell>
  );
}
