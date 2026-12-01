import React, { useState } from 'react';
import { ArrowLeft, Building2, Info, KeyRound, Mail, ShieldCheck, UserCheck } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  ORGANISATION_TYPE_OPTIONS,
  type OrganisationType,
  type SessionUser,
} from '../types';

interface LoginPageProps {
  onBackHome: () => void;
  onAuthenticated: (user: SessionUser) => void;
}

type IdentifyState =
  | { step: 'email' }
  | {
      step: 'staff';
      email: string;
      fullName: string;
      isDemo: boolean;
      requiresPasswordSetup: boolean;
    }
  | {
      step: 'lead';
      email: string;
      isExisting: boolean;
      organisationName: string;
      organisationType: OrganisationType;
      otpRequested: boolean;
      demoPreviewCode: string | null;
    };

const DEMO_ACCOUNTS = [
  {
    label: 'Commercial Manager (Demo)',
    email: 'manager@pharmalead.demo',
    role: 'Manager',
    detail: 'Dr. Priya Nair · All leads, workload, duplicates & approvals',
  },
  {
    label: 'Sales Rep — Oncology (Demo)',
    email: 'elena.vance@pharmalead.demo',
    role: 'Sales Representative',
    detail: 'Elena Vance · Shimoga, India assigned leads & quotes',
  },
  {
    label: 'Sales Rep — Diagnostics (Demo)',
    email: 'marcus.chen@pharmalead.demo',
    role: 'Sales Representative',
    detail: 'Marcus Chen · Bangalore, India assigned leads',
  },
  {
    label: 'Sales Rep — Mumbai (Demo)',
    email: 'aarav.mehta@pharmalead.demo',
    role: 'Sales Representative',
    detail: 'Aarav Mehta · Mumbai, India assigned leads',
  },
  {
    label: 'Sales Rep — Shimoga (Demo)',
    email: 'vani@pharmalead.demo',
    role: 'Sales Representative',
    detail: 'Vani · Shimoga, India assigned leads',
  },
  {
    label: 'Sales Rep — Bangalore (Demo)',
    email: 'rohan.kulkarni@pharmalead.demo',
    role: 'Sales Representative',
    detail: 'Rohan Kulkarni · Bangalore, India assigned leads',
  },
  {
    label: 'Lead Organisation (Demo)',
    email: 'procurement@meridianhospital.demo',
    role: 'Lead (Hospital)',
    detail: 'Meridian General Hospital · Buyer chatbot & inquiries',
  },
];

export function LoginPage({ onBackHome, onAuthenticated }: LoginPageProps) {
  const { setSession, signInWithGoogle } = useAuth();
  const [flow, setFlow] = useState<IdentifyState>({ step: 'email' });
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [contactName, setContactName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleIdentify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusNote(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/identify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not check email.');
      }

      if (data.accountKind === 'staff') {
        setFlow({
          step: 'staff',
          email: data.email,
          fullName: data.fullName,
          isDemo: Boolean(data.isDemo),
          requiresPasswordSetup: Boolean(data.requiresPasswordSetup),
        });
        setPassword('');
        setConfirmPassword('');
      } else {
        setFlow({
          step: 'lead',
          email: data.email,
          isExisting: data.accountKind === 'lead_existing',
          organisationName: data.organisationName || '',
          organisationType: (data.organisationType as OrganisationType) || 'hospital',
          otpRequested: false,
          demoPreviewCode: null,
        });
        setOtpCode('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to identify email.');
    } finally {
      setLoading(false);
    }
  };

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (flow.step !== 'staff') return;
    setError(null);
    setLoading(true);
    try {
      if (flow.requiresPasswordSetup) {
        if (password.length < 8) {
          throw new Error('Please choose a password of at least 8 characters.');
        }
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        const res = await fetch('/api/auth/claim-staff-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: flow.email, password }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to set staff password.');
        setSession(data.token, data.user);
        onAuthenticated(data.user);
        return;
      }

      const res = await fetch('/api/auth/login-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: flow.email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid credentials.');
      setSession(data.token, data.user);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (flow.step !== 'lead') return;
    setError(null);
    setStatusNote(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: flow.email,
          organisationName: flow.organisationName,
          organisationType: flow.organisationType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate OTP.');

      setFlow({
        ...flow,
        otpRequested: true,
        demoPreviewCode: data.demoPreviewCode || null,
      });
      setStatusNote(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (flow.step !== 'lead') return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: flow.email,
          code: otpCode,
          contactName: contactName || flow.organisationName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid or expired OTP.');
      setSession(data.token, data.user);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoSandbox = async (demoEmail: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/demo-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: demoEmail }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Demo sign-in unavailable.');
      setSession(data.token, data.user);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const { user } = await signInWithGoogle();
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-slate-900"
          >
            <BrandMark className="w-8 h-8" />
            <span>PharmaLead AI</span>
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Common Login Card */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            <div className="pb-6 border-b border-slate-200">
              <p className="text-xs font-medium text-blue-700">Unified Access Portal</p>
              <h1 className="mt-1 font-display font-bold text-2xl text-slate-900">
                Sign in to PharmaLead AI
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                Enter your business email. Internal sales representatives and managers authenticate
                with password; healthcare buyer organisations sign in or register via OTP.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {statusNote && (
              <div className="mt-5 p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-900">
                {statusNote}
              </div>
            )}

            {/* Step 1: Business Email */}
            {flow.step === 'email' && (
              <form onSubmit={handleIdentify} className="mt-6 space-y-5">
                <div>
                  <label
                    htmlFor="business-email"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Business Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="business-email"
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@hospital-or-company.com"
                      className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {loading ? 'Checking account...' : 'Continue'}
                </button>

                <div className="pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    Sign in with Google Workspace
                  </button>
                  <p className="mt-2 text-xs text-slate-500 text-center">
                    New Google sign-ins are provisioned strictly as external buyer organisation
                    accounts.
                  </p>
                </div>
              </form>
            )}

            {/* Step 2A: Staff Password Flow */}
            {flow.step === 'staff' && (
              <form onSubmit={handleStaffLogin} className="mt-6 space-y-5">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500">Staff Account Identified</p>
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {flow.fullName} · {flow.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFlow({ step: 'email' });
                      setError(null);
                    }}
                    className="text-xs font-medium text-blue-700 hover:underline shrink-0"
                  >
                    Change email
                  </button>
                </div>

                {flow.requiresPasswordSetup ? (
                  <>
                    <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900 leading-relaxed">
                      First-time activation: This staff account does not have a password configured
                      yet. Choose a password below—it will be hashed with salted scrypt in
                      PostgreSQL and permanently locked to this account.
                    </div>
                    <div>
                      <label
                        htmlFor="staff-new-password"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Create Staff Password (min 8 characters)
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="staff-new-password"
                          type="password"
                          required
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="staff-confirm-password"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Confirm Password
                      </label>
                      <input
                        id="staff-confirm-password"
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label
                      htmlFor="staff-password"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="staff-password"
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your staff password"
                        className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {loading
                    ? 'Verifying...'
                    : flow.requiresPasswordSetup
                      ? 'Set Password & Sign In'
                      : 'Sign In to Staff Portal'}
                </button>
              </form>
            )}

            {/* Step 2B: External Lead Registration / OTP Login */}
            {flow.step === 'lead' && (
              <div className="mt-6 space-y-5">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500">
                      {flow.isExisting
                        ? 'Existing Buyer Organisation'
                        : 'New Organisation Registration (Lead Role)'}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 truncate">{flow.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFlow({ step: 'email' });
                      setError(null);
                      setStatusNote(null);
                    }}
                    className="text-xs font-medium text-blue-700 hover:underline shrink-0"
                  >
                    Change email
                  </button>
                </div>

                {!flow.otpRequested ? (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div>
                      <label
                        htmlFor="org-name"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Organisation Name
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="org-name"
                          type="text"
                          required
                          value={flow.organisationName}
                          onChange={(e) =>
                            setFlow({ ...flow, organisationName: e.target.value })
                          }
                          placeholder="e.g. City General Hospital"
                          className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="org-type"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Organisation Type
                      </label>
                      <select
                        id="org-type"
                        value={flow.organisationType}
                        onChange={(e) =>
                          setFlow({
                            ...flow,
                            organisationType: e.target.value as OrganisationType,
                          })
                        }
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {ORGANISATION_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="lead-email-readonly"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Business Email
                      </label>
                      <input
                        id="lead-email-readonly"
                        type="email"
                        readOnly
                        value={flow.email}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 bg-slate-50 text-slate-600 rounded-lg"
                      />
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                      <span>
                        Public registration grants access exclusively to the Buyer Lead Portal.
                        Internal sales and manager accounts are provisioned by administrators only.
                      </span>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {loading ? 'Generating OTP...' : 'Generate OTP Verification Code'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    {flow.demoPreviewCode && (
                      <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        <p className="font-semibold">
                          Demo OTP Mode (Email Delivery Pending SMTP Configuration)
                        </p>
                        <p className="mt-1">
                          No external email was sent. Enter verification code:{' '}
                          <span className="font-mono-tabular font-bold text-sm text-slate-900">
                            {flow.demoPreviewCode}
                          </span>
                        </p>
                      </div>
                    )}

                    {!flow.isExisting && (
                      <div>
                        <label
                          htmlFor="contact-name"
                          className="block text-sm font-medium text-slate-800 mb-1.5"
                        >
                          Primary Contact Full Name
                        </label>
                        <input
                          id="contact-name"
                          type="text"
                          value={contactName}
                          onChange={(e) => setContactName(e.target.value)}
                          placeholder="Dr. Jordan Patel"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="otp-code"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        6-Digit OTP Verification Code
                      </label>
                      <input
                        id="otp-code"
                        type="text"
                        required
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="000000"
                        className="w-full px-3.5 py-2.5 text-sm font-mono-tabular tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="submit"
                        disabled={loading}
                        className="flex-1 py-2.5 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
                      >
                        {loading ? 'Verifying...' : 'Verify & Enter Lead Portal'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlow({ ...flow, otpRequested: false })}
                        className="py-2.5 px-4 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        Back
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>

          {/* Right: Clearly Labelled Demo Accounts */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-start gap-2.5 pb-4 border-b border-slate-200">
              <Info className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Demo Preview Accounts
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Fictional sample accounts backed by Cloud SQL PostgreSQL for testing role-based
                  dashboards. You can test the full email-first login flow or launch a labelled
                  demo session directly.
                </p>
              </div>
            </div>

            <div className="mt-4 divide-y divide-slate-200">
              {DEMO_ACCOUNTS.map((acct) => (
                <div key={acct.email} className="py-3.5 first:pt-1 last:pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">{acct.label}</p>
                    <span className="text-xs text-slate-500">{acct.role}</span>
                  </div>
                  <p className="font-mono-tabular text-xs text-blue-700 mt-0.5">{acct.email}</p>
                  <p className="text-xs text-slate-600 mt-1">{acct.detail}</p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFlow({ step: 'email' });
                        setEmailInput(acct.email);
                        setError(null);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                    >
                      Prefill Email
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleDemoSandbox(acct.email)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Demo Sandbox Login</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
