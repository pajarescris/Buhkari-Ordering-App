import React from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { BRAND_LOGO_URL } from '../lib/catalog';
import {
  CURRENT_CUSTOMER_PRIVACY_EFFECTIVE_DATE,
  CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  CUSTOMER_PRIVACY_INTRO,
  CUSTOMER_PRIVACY_SECTIONS,
  CUSTOMER_TERMS_TAGLINE_SUBTITLE,
  CUSTOMER_TERMS_TAGLINE_TITLE,
} from '../lib/customerLegal';

export interface CustomerPrivacyPolicyModalProps {
  open: boolean;
  onClose: () => void;
  closeLabel?: string;
}

export function CustomerPrivacyPolicyModal({
  open,
  onClose,
  closeLabel = 'Close',
}: CustomerPrivacyPolicyModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-privacy-policy-title"
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-2xl bg-white rounded-t-3xl md:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-zinc-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#141416] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0 border-b border-zinc-800">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Bailen Food Hub logo"
              className="w-10 h-10 rounded-full object-cover border border-amber-400/60 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Republic Act No. 10173 Compliant</span>
              </p>
              <h2
                id="customer-privacy-policy-title"
                className="font-display text-lg font-bold text-white leading-tight truncate"
              >
                Bailen Food Hub Privacy Policy
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Privacy Policy"
            className="w-10 h-10 rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Version Banner */}
        <div className="px-5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 shrink-0">
          <span>
            Version <strong className="text-zinc-900">{CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION}</strong>
          </span>
          <span>
            Effective Date:{' '}
            <strong className="text-zinc-900">{CURRENT_CUSTOMER_PRIVACY_EFFECTIVE_DATE}</strong>
          </span>
        </div>

        {/* Scrollable Privacy Policy Document */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-sm text-zinc-700 leading-relaxed">
          <div className="space-y-3 bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-4 text-xs sm:text-sm text-emerald-950">
            {CUSTOMER_PRIVACY_INTRO.map((para, idx) => (
              <p key={idx}>{para}</p>
            ))}
          </div>

          {CUSTOMER_PRIVACY_SECTIONS.map((section) => (
            <section key={section.number} className="space-y-2">
              <h3 className="text-sm font-bold text-zinc-900 tracking-tight">
                {section.heading}
              </h3>
              <div className="space-y-2">
                {section.blocks.map((block, bIdx) =>
                  block.type === 'paragraph' ? (
                    <p key={bIdx} className="text-xs sm:text-sm text-zinc-700 leading-relaxed">
                      {block.text}
                    </p>
                  ) : (
                    <ul
                      key={bIdx}
                      className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-zinc-700"
                    >
                      {block.items.map((item, iIdx) => (
                        <li key={iIdx} className="leading-relaxed">
                          {item}
                        </li>
                      ))}
                    </ul>
                  )
                )}
              </div>
            </section>
          ))}

          <div className="border-t border-zinc-200 pt-4 text-center space-y-1">
            <p className="text-xs font-extrabold tracking-widest text-zinc-900">
              {CUSTOMER_TERMS_TAGLINE_TITLE}
            </p>
            <p className="text-xs font-medium text-[#991B1B]">
              {CUSTOMER_TERMS_TAGLINE_SUBTITLE}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-200 bg-zinc-50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#141416] text-white text-sm font-bold hover:bg-zinc-800 transition-colors"
          >
            {closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
