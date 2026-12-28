import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileText,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BRAND_LOGO_URL } from '../lib/catalog';
import {
  CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE,
  CURRENT_CUSTOMER_TERMS_VERSION,
  CUSTOMER_TERMS_ACKNOWLEDGMENT,
  CUSTOMER_TERMS_AGREE_BUTTON_LABEL,
  CUSTOMER_TERMS_CHECKBOX_LABEL,
  CUSTOMER_TERMS_DECLINE_BUTTON_LABEL,
  CUSTOMER_TERMS_INTRO,
  CUSTOMER_TERMS_SECTIONS,
  CUSTOMER_TERMS_TAGLINE_SUBTITLE,
  CUSTOMER_TERMS_TAGLINE_TITLE,
  CUSTOMER_TERMS_TITLE,
  isScrollAtLegalBottom,
} from '../lib/customerLegal';

export interface CustomerTermsDocumentPanelProps {
  /** 'accept' enforces scroll-to-bottom + checkbox before continuing; 'readonly' allows anytime review from Account */
  mode?: 'accept' | 'readonly';
  subtitle?: string;
  busy?: boolean;
  errorMessage?: string | null;
  onAgreeAndContinue?: () => Promise<void> | void;
  onDecline?: () => Promise<void> | void;
  onOpenPrivacyPolicy: () => void;
  onCloseReadOnly?: () => void;
  closeLabel?: string;
  secondaryEscapeLabel?: string;
  onSecondaryEscape?: () => void;
}

export function CustomerTermsDocumentPanel({
  mode = 'accept',
  subtitle,
  busy = false,
  errorMessage = null,
  onAgreeAndContinue,
  onDecline,
  onOpenPrivacyPolicy,
  onCloseReadOnly,
  closeLabel = 'Close',
  secondaryEscapeLabel,
  onSecondaryEscape,
}: CustomerTermsDocumentPanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(mode === 'readonly');
  const [isChecked, setIsChecked] = useState(false);
  const [scrollReminder, setScrollReminder] = useState(false);

  const checkScrollPosition = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || mode === 'readonly') return;
    const atBottom = isScrollAtLegalBottom({
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      thresholdPx: 24,
    });
    if (atBottom) {
      setHasScrolledToBottom(true);
      setScrollReminder(false);
    }
  }, [mode]);

  useEffect(() => {
    if (mode === 'readonly') return;
    const raf = window.requestAnimationFrame(checkScrollPosition);
    window.addEventListener('resize', checkScrollPosition);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', checkScrollPosition);
    };
  }, [mode, checkScrollPosition]);

  const handleCheckboxToggle = (nextChecked: boolean) => {
    if (!hasScrolledToBottom) {
      setScrollReminder(true);
      return;
    }
    setIsChecked(nextChecked);
    setScrollReminder(false);
  };

  const handleAgreeClick = async () => {
    if (busy || !hasScrolledToBottom || !isChecked || !onAgreeAndContinue) return;
    await onAgreeAndContinue();
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Sub-header metadata */}
      <div className="px-4 sm:px-5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-zinc-600 shrink-0">
        <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-800">
          <FileText className="w-3.5 h-3.5 text-[#991B1B]" />
          <span>Version {CURRENT_CUSTOMER_TERMS_VERSION}</span>
        </span>
        <span>
          Effective Date:{' '}
          <strong className="text-zinc-900">{CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE}</strong>
        </span>
      </div>

      {subtitle && (
        <div className="px-4 sm:px-5 py-2.5 bg-amber-50/80 border-b border-amber-200/80 text-xs text-amber-950 leading-relaxed shrink-0">
          {subtitle}
        </div>
      )}

      {/* Scrollable Verbatim Terms & Conditions Area */}
      <div
        ref={scrollContainerRef}
        onScroll={checkScrollPosition}
        data-testid="customer-terms-scroll-container"
        className="flex-1 min-h-[220px] overflow-y-auto px-4 sm:px-5 py-4 space-y-5 bg-white text-zinc-700"
      >
        <div className="text-center space-y-1 pb-3 border-b border-zinc-200">
          <p className="text-xs font-extrabold tracking-widest text-[#991B1B]">
            {CUSTOMER_TERMS_TAGLINE_TITLE}
          </p>
          <h3 className="font-display text-base sm:text-lg font-bold text-zinc-900">
            {CUSTOMER_TERMS_TITLE}
          </h3>
          <p className="text-xs font-medium text-zinc-500">
            Effective Date: {CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE}
          </p>
        </div>

        <div className="space-y-2.5 text-xs sm:text-sm text-zinc-700 leading-relaxed">
          {CUSTOMER_TERMS_INTRO.map((line, idx) => (
            <p key={idx}>{line}</p>
          ))}
        </div>

        {CUSTOMER_TERMS_SECTIONS.map((section) => (
          <section key={section.number} className="space-y-2">
            <h4 className="text-xs sm:text-sm font-bold text-zinc-900 tracking-tight">
              {section.heading}
            </h4>
            <div className="space-y-2">
              {section.blocks.map((block, bIdx) =>
                block.type === 'paragraph' ? (
                  <p key={bIdx} className="text-xs sm:text-sm text-zinc-700 leading-relaxed">
                    {block.text}
                  </p>
                ) : (
                  <ul
                    key={bIdx}
                    className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-zinc-700"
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

        {/* Verbatim Closing Tagline & Acknowledgment */}
        <div className="border-t border-zinc-200 pt-4 pb-2 space-y-2 text-center">
          <p className="text-xs font-extrabold tracking-widest text-zinc-900">
            {CUSTOMER_TERMS_TAGLINE_TITLE}
          </p>
          <p className="text-xs sm:text-sm font-semibold text-[#991B1B]">
            {CUSTOMER_TERMS_TAGLINE_SUBTITLE}
          </p>
          <p className="text-xs text-zinc-600 leading-relaxed pt-1">
            {CUSTOMER_TERMS_ACKNOWLEDGMENT}
          </p>
        </div>
      </div>

      {/* Footer Acceptance Controls or Read-Only Close */}
      {mode === 'readonly' ? (
        <div className="px-4 sm:px-5 py-3.5 border-t border-zinc-200 bg-zinc-50 flex flex-col sm:flex-row gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenPrivacyPolicy}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-300 bg-white text-zinc-800 text-xs sm:text-sm font-semibold hover:bg-zinc-100 inline-flex items-center justify-center gap-1.5"
          >
            <ShieldCheck className="w-4 h-4 text-[#991B1B]" />
            <span>Read Privacy Policy (v{CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION})</span>
          </button>
          <button
            type="button"
            onClick={onCloseReadOnly}
            className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#141416] text-white text-sm font-bold hover:bg-zinc-800"
          >
            {closeLabel}
          </button>
        </div>
      ) : (
        <div className="px-4 sm:px-5 py-3.5 border-t border-zinc-200 bg-zinc-50 space-y-3 shrink-0">
          {/* Scroll completion status banner */}
          <div
            className={`rounded-xl px-3 py-2 text-[11px] sm:text-xs flex items-center gap-2 border ${
              hasScrolledToBottom
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : scrollReminder
                ? 'bg-red-50 border-red-200 text-[#991B1B] font-semibold'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            {hasScrolledToBottom ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  You have reached the end of the Terms and Conditions. Check the agreement box below to continue.
                </span>
              </>
            ) : (
              <>
                <ChevronDown className="w-4 h-4 text-amber-700 shrink-0 animate-bounce" />
                <span>
                  Please scroll to the bottom of the Customer Terms and Conditions to enable the agreement checkbox.
                </span>
              </>
            )}
          </div>

          {errorMessage && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-[#991B1B] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
          )}

          {/* Agreement Checkbox & Privacy Policy Link */}
          <div
            className={`rounded-xl border p-3 transition-colors ${
              hasScrolledToBottom
                ? 'bg-white border-zinc-300'
                : 'bg-zinc-100/80 border-zinc-200 opacity-85'
            }`}
          >
            <div
              onClick={() => {
                if (!hasScrolledToBottom) {
                  setScrollReminder(true);
                }
              }}
              className="flex items-start gap-2.5"
            >
              <input
                id="customer-legal-agree-checkbox"
                type="checkbox"
                checked={isChecked}
                disabled={!hasScrolledToBottom || busy}
                onChange={(e) => handleCheckboxToggle(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-zinc-300 accent-[#991B1B] shrink-0 disabled:cursor-not-allowed"
              />
              <div className="space-y-1.5 flex-1 min-w-0">
                <label
                  htmlFor="customer-legal-agree-checkbox"
                  className={`block text-xs text-zinc-800 leading-relaxed select-none ${
                    hasScrolledToBottom ? 'cursor-pointer' : 'cursor-not-allowed text-zinc-500'
                  }`}
                >
                  {CUSTOMER_TERMS_CHECKBOX_LABEL}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenPrivacyPolicy();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#991B1B] hover:text-[#7F1D1D] underline underline-offset-2 py-0.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Privacy Policy</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </button>
                  <span className="text-[11px] text-zinc-400">
                    (v{CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION} · RA 10173)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
            {onDecline && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDecline()}
                className="sm:w-1/3 min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-300 bg-white text-zinc-800 text-xs sm:text-sm font-bold tracking-wide hover:bg-zinc-100 disabled:opacity-50 transition-colors"
              >
                {CUSTOMER_TERMS_DECLINE_BUTTON_LABEL}
              </button>
            )}
            <button
              type="button"
              disabled={busy || !hasScrolledToBottom || !isChecked}
              onClick={() => void handleAgreeClick()}
              className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-xs sm:text-sm font-bold tracking-wide hover:bg-[#7F1D1D] disabled:bg-zinc-300 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Recording Agreement...</span>
                </>
              ) : (
                <span>{CUSTOMER_TERMS_AGREE_BUTTON_LABEL}</span>
              )}
            </button>
          </div>

          {secondaryEscapeLabel && onSecondaryEscape && (
            <div className="text-center pt-0.5">
              <button
                type="button"
                disabled={busy}
                onClick={onSecondaryEscape}
                className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 underline"
              >
                {secondaryEscapeLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface CustomerTermsAcceptanceModalProps {
  open: boolean;
  mode?: 'accept' | 'readonly';
  title?: string;
  subtitle?: string;
  busy?: boolean;
  errorMessage?: string | null;
  onAgreeAndContinue?: () => Promise<void> | void;
  onDecline?: () => Promise<void> | void;
  onCloseReadOnly?: () => void;
  closeLabel?: string;
  onOpenPrivacyPolicy: () => void;
  secondaryEscapeLabel?: string;
  onSecondaryEscape?: () => void;
}

export function CustomerTermsAcceptanceModal({
  open,
  mode = 'accept',
  title = 'Customer Terms and Conditions',
  subtitle,
  busy = false,
  errorMessage = null,
  onAgreeAndContinue,
  onDecline,
  onCloseReadOnly,
  closeLabel = 'Close',
  onOpenPrivacyPolicy,
  secondaryEscapeLabel,
  onSecondaryEscape,
}: CustomerTermsAcceptanceModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-terms-modal-title"
    >
      <div className="w-full md:max-w-2xl bg-white rounded-t-3xl md:rounded-2xl h-[92vh] md:h-auto md:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-zinc-200">
        {/* Branded Obsidian Header */}
        <div className="bg-[#141416] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0 border-b border-zinc-800">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Bailen Food Hub logo"
              className="w-10 h-10 rounded-full object-cover border border-amber-400/60 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                Bailen Food Hub
              </p>
              <h2
                id="customer-terms-modal-title"
                className="font-display text-lg font-bold text-white leading-tight truncate"
              >
                {title}
              </h2>
            </div>
          </div>

          {mode === 'readonly' && onCloseReadOnly && (
            <button
              type="button"
              onClick={onCloseReadOnly}
              aria-label="Close Terms and Conditions"
              className="w-10 h-10 rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <CustomerTermsDocumentPanel
          mode={mode}
          subtitle={subtitle}
          busy={busy}
          errorMessage={errorMessage}
          onAgreeAndContinue={onAgreeAndContinue}
          onDecline={onDecline}
          onOpenPrivacyPolicy={onOpenPrivacyPolicy}
          onCloseReadOnly={onCloseReadOnly}
          closeLabel={closeLabel}
          secondaryEscapeLabel={secondaryEscapeLabel}
          onSecondaryEscape={onSecondaryEscape}
        />
      </div>
    </div>
  );
}
