import React, { useState } from 'react';
import { ArrowRight, Building2, ClipboardCheck, Menu, Users, X } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';

interface LandingPageProps {
  onNavigateLogin: () => void;
}


export function LandingPage({ onNavigateLogin }: LandingPageProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark + mark */}
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-8 h-8 shrink-0" />
            <span>PharmaLead AI</span>
          </a>

          {/* Zone 2: 4 concise single-line text nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#portals"
              className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
          </nav>

          {/* Zone 3: Single Login button */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onNavigateLogin}
              className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="md:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label="Toggle navigation"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 flex flex-col gap-2 text-sm font-medium text-slate-700">
            <a
              href="#portals"
              onClick={() => setMobileNavOpen(false)}
              className="py-2 hover:text-blue-700"
            >
              How It Works
            </a>
          </div>
        )}
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="border-b border-slate-200 bg-gradient-to-b from-blue-50/55 via-white to-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
            <div className="max-w-3xl">
              <p className="text-xs font-medium text-blue-700 tracking-wide mb-3">
                Pharmaceutical &amp; Life Sciences Commercial Operations
              </p>
              <h1
                className="font-display font-bold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)' }}
              >
                Intelligent Lead Qualification &amp; Commercial Routing for Pharma
              </h1>
              <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                PharmaLead AI connects hospitals, diagnostic laboratories, pharmacies, and research
                institutions with regional pharmaceutical sales specialists—unifying inquiry
                capture, opportunity tracking, territory routing, and manager-approved quotations
                in a single governed workspace.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  href="#portals"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap"
                >
                  <span>See How It Works</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              </div>

              <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
                <span>Hospitals &amp; Clinics</span>
                <span aria-hidden="true">·</span>
                <span>Diagnostic Laboratories &amp; Pharmacies</span>
                <span aria-hidden="true">·</span>
                <span>Distributors &amp; Research Institutions</span>
              </div>
            </div>
          </div>
        </section>

        {/* Three Dedicated Portals */}
        <section id="portals" className="py-16 lg:py-20 border-b border-slate-200 bg-slate-50/70">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-blue-700 mb-2">Role-Scoped Workspaces</p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900">
                One unified login, three isolated operational portals
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <Building2 className="w-6 h-6 text-blue-700" />
                <h3 className="mt-4 font-display font-semibold text-lg text-slate-900">
                  Lead Organisation Portal
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  For hospitals, clinics, diagnostic labs, pharmacies, distributors, healthcare
                  professionals, and research institutions. Submit inquiries and track status
                  scoped strictly to your organisation.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <Users className="w-6 h-6 text-blue-700" />
                <h3 className="mt-4 font-display font-semibold text-lg text-slate-900">
                  Sales Representative Portal
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  View only your assigned leads, qualification scores, follow-up tasks, stock and
                  pricing enquiry forms, and submit quotation requests for manager sign-off.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <ClipboardCheck className="w-6 h-6 text-blue-700" />
                <h3 className="mt-4 font-display font-semibold text-lg text-slate-900">
                  Commercial Manager Dashboard
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Monitor all leads, balance representative workload, resolve duplicate alerts,
                  track opportunity stages, and approve or reject quotation requests.
                </p>
              </div>
            </div>
          </div>
        </section>

      </main>

      {/* Quiet Footer */}
      <footer className="bg-white py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <BrandMark className="w-5 h-5" />
            <span className="font-semibold text-slate-800">PharmaLead AI</span>
            <span aria-hidden="true">·</span>
            <span>Pharmaceutical Lead Qualification &amp; Opportunity Platform</span>
          </div>
          <p>© {new Date().getFullYear()} PharmaLead AI. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
