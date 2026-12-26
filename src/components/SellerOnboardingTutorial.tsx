import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  CheckCircle2,
  Loader2,
  MessageSquare,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Tag,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import {
  SELLER_TUTORIAL_COMPLETION,
  SELLER_TUTORIAL_STEPS,
  SELLER_TUTORIAL_WELCOME,
  clampTutorialStepIndex,
  getTutorialTargetSelector,
  type SellerTutorialPhase,
  type SellerTutorialTabKey,
} from '../lib/sellerTutorial';
import type { MarketplaceStore } from '../types';

interface SellerOnboardingTutorialProps {
  open: boolean;
  store: MarketplaceStore;
  phase: SellerTutorialPhase;
  stepIndex: number;
  savingCompletion: boolean;
  onStartTutorial: () => void;
  onSelectStep: (nextIndex: number, tab: SellerTutorialTabKey) => void;
  onFinishSteps: () => void;
  onSkip: () => void;
  onComplete: () => Promise<void>;
}

interface SpotlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const STEP_ICONS: Record<SellerTutorialTabKey, typeof ShoppingBag> = {
  orders: ShoppingBag,
  menu: UtensilsCrossed,
  featured: Sparkles,
  promotions: Tag,
  messages: MessageSquare,
  wallet: Wallet,
  sales: BarChart3,
  store: Store,
  inbox: Bell,
};

function findVisibleTutorialTarget(tab: SellerTutorialTabKey): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const selector = getTutorialTargetSelector(tab);
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

export function SellerOnboardingTutorial({
  open,
  store,
  phase,
  stepIndex,
  savingCompletion,
  onStartTutorial,
  onSelectStep,
  onFinishSteps,
  onSkip,
  onComplete,
}: SellerOnboardingTutorialProps) {
  const safeIndex = clampTutorialStepIndex(stepIndex);
  const currentStep = SELLER_TUTORIAL_STEPS[safeIndex];
  const totalSteps = SELLER_TUTORIAL_STEPS.length;

  const [acknowledged, setAcknowledged] = useState(false);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));

  // Reset confirmation checkbox whenever completion screen opens fresh
  useEffect(() => {
    if (!open || phase !== 'completed') {
      setAcknowledged(false);
    }
  }, [open, phase]);

  const measureTarget = useCallback(() => {
    if (typeof window === 'undefined') return;
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    if (!open || phase !== 'tour') {
      setTargetRect(null);
      return;
    }
    const el = findVisibleTutorialTarget(currentStep.id);
    if (!el) {
      setTargetRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setTargetRect({
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
  }, [open, phase, currentStep.id]);

  // Scroll the highlighted tab into view smoothly (especially on mobile horizontal nav) & track geometry
  useLayoutEffect(() => {
    if (!open || phase !== 'tour') {
      setTargetRect(null);
      return;
    }

    const el = findVisibleTutorialTarget(currentStep.id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }

    measureTarget();
    const rafId = window.requestAnimationFrame(measureTarget);
    const settleTimer = window.setTimeout(measureTarget, 240);

    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measureTarget);
      observer.observe(el);
    }

    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      observer?.disconnect();
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [open, phase, currentStep.id, measureTarget]);

  // Keyboard navigation during open tutorial
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const tagName = (event.target as HTMLElement | null)?.tagName;
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
        if (event.key !== 'Escape') return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (!savingCompletion) onSkip();
        return;
      }

      if (phase === 'tour') {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          if (safeIndex < totalSteps - 1) {
            const nextIdx = safeIndex + 1;
            onSelectStep(nextIdx, SELLER_TUTORIAL_STEPS[nextIdx].id);
          } else {
            onFinishSteps();
          }
        } else if (event.key === 'ArrowLeft' && safeIndex > 0) {
          event.preventDefault();
          const prevIdx = safeIndex - 1;
          onSelectStep(prevIdx, SELLER_TUTORIAL_STEPS[prevIdx].id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, phase, safeIndex, totalSteps, savingCompletion, onSelectStep, onFinishSteps, onSkip]);

  // Compute safe viewport-clamped popover card position near the highlighted dashboard button
  const popoverLayout = useMemo(() => {
    const horizontalMargin = 12;
    const cardWidth = Math.min(430, Math.max(280, viewport.width - horizontalMargin * 2));

    if (!targetRect) {
      return {
        cardStyle: {
          width: `${cardWidth}px`,
          left: `${Math.max(horizontalMargin, Math.round((viewport.width - cardWidth) / 2))}px`,
          top: `${Math.max(72, Math.round(viewport.height * 0.2))}px`,
        },
        arrowLeftPx: null as number | null,
        spotlightPad: null as SpotlightRect | null,
      };
    }

    const pad = 6;
    const spotlightPad: SpotlightRect = {
      left: Math.max(2, targetRect.left - pad),
      top: Math.max(2, targetRect.top - pad),
      width: targetRect.width + pad * 2,
      height: targetRect.height + pad * 2,
    };

    const targetCenterX = targetRect.left + targetRect.width / 2;
    const rawLeft = targetCenterX - cardWidth / 2;
    const clampedLeft = Math.max(
      horizontalMargin,
      Math.min(viewport.width - cardWidth - horizontalMargin, Math.round(rawLeft))
    );

    const preferredTop = spotlightPad.top + spotlightPad.height + 16;
    const maxTop = Math.max(72, viewport.height - 340);
    const clampedTop = Math.min(preferredTop, maxTop);
    const arrowLeftPx = Math.max(22, Math.min(cardWidth - 22, Math.round(targetCenterX - clampedLeft)));

    return {
      cardStyle: {
        width: `${cardWidth}px`,
        left: `${clampedLeft}px`,
        top: `${clampedTop}px`,
      },
      arrowLeftPx,
      spotlightPad,
    };
  }, [targetRect, viewport.width, viewport.height]);

  if (!open) return null;

  const StepIcon = STEP_ICONS[currentStep.id];

  // ==================== 1. WELCOME SCREEN ====================
  if (phase === 'welcome') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="seller-tutorial-welcome-title"
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      >
        <div className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
          <div className="relative px-6 pt-6 pb-5 border-b border-zinc-800 bg-gradient-to-br from-[#991B1B]/30 via-[#141416] to-amber-500/10">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                    Store Approved · {store.name}
                  </span>
                  <h2
                    id="seller-tutorial-welcome-title"
                    className="font-serif text-xl sm:text-2xl font-bold text-white leading-snug mt-0.5"
                  >
                    {SELLER_TUTORIAL_WELCOME.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={onSkip}
                aria-label="Skip Tutorial"
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-6 space-y-5">
            <p className="text-sm sm:text-[15px] text-zinc-200 leading-relaxed">
              {SELLER_TUTORIAL_WELCOME.message}
            </p>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Quick 9-Step Dashboard Tour Covers:</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px] text-zinc-300">
                {SELLER_TUTORIAL_STEPS.map((step) => (
                  <div
                    key={step.id}
                    className="px-2 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800/90 truncate"
                  >
                    <span className="text-amber-400 font-mono-num font-bold mr-1">
                      {step.stepNumber}.
                    </span>
                    <span>{step.title}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={onSkip}
                className="px-4 py-2.5 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs font-semibold text-zinc-400 hover:text-zinc-200 transition-colors"
              >
                SKIP TUTORIAL
              </button>

              <button
                type="button"
                onClick={onStartTutorial}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-bold tracking-wide shadow-lg shadow-[#991B1B]/30 transition-all"
              >
                <span>{SELLER_TUTORIAL_WELCOME.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 2. COMPLETION SCREEN ====================
  if (phase === 'completed') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="seller-tutorial-complete-title"
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      >
        <div className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
          <div className="px-6 pt-6 pb-5 border-b border-zinc-800 bg-gradient-to-br from-emerald-950/50 via-[#141416] to-amber-500/10">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                    Tour Complete · 9 of 9 Steps
                  </span>
                  <h2
                    id="seller-tutorial-complete-title"
                    className="font-serif text-xl sm:text-2xl font-bold text-white leading-snug mt-0.5"
                  >
                    {SELLER_TUTORIAL_COMPLETION.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                disabled={savingCompletion}
                onClick={onSkip}
                aria-label="Close tutorial"
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800/80 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-6 space-y-5">
            <p className="text-sm sm:text-[15px] text-zinc-200 leading-relaxed">
              {SELLER_TUTORIAL_COMPLETION.message}
            </p>

            <label className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 cursor-pointer hover:border-amber-500/40 transition-colors">
              <input
                type="checkbox"
                checked={acknowledged}
                disabled={savingCompletion}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-[#991B1B] shrink-0 cursor-pointer"
              />
              <span className="text-xs sm:text-sm font-medium text-zinc-100 leading-snug select-none">
                {SELLER_TUTORIAL_COMPLETION.checkboxLabel}
              </span>
            </label>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
              <button
                type="button"
                disabled={savingCompletion}
                onClick={() =>
                  onSelectStep(totalSteps - 1, SELLER_TUTORIAL_STEPS[totalSteps - 1].id)
                }
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs font-semibold text-zinc-300 disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>BACK</span>
              </button>

              <button
                type="button"
                disabled={!acknowledged || savingCompletion}
                onClick={() => void onComplete()}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white text-xs sm:text-sm font-bold tracking-wide transition-colors"
              >
                {savingCompletion ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>{SELLER_TUTORIAL_COMPLETION.ctaLabel}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 3. INTERACTIVE 9-STEP SPOTLIGHT TOUR ====================
  const spotlight = popoverLayout.spotlightPad;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="seller-tutorial-step-title"
      className="fixed inset-0 z-[70] pointer-events-auto"
    >
      {/* Dark dimmed overlay with live SVG spotlight cutout around the actual dashboard tab */}
      <svg
        aria-hidden="true"
        className="fixed inset-0 w-full h-full pointer-events-none transition-opacity duration-200"
      >
        <defs>
          <mask id="seller-tutorial-spotlight-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlight && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx="14"
                ry="14"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(9, 9, 11, 0.76)"
          mask="url(#seller-tutorial-spotlight-mask)"
        />
      </svg>

      {/* Animated Glowing Spotlight Ring directly highlighting the real button */}
      {spotlight && (
        <div
          aria-hidden="true"
          style={{
            left: `${spotlight.left}px`,
            top: `${spotlight.top}px`,
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
          }}
          className="fixed rounded-2xl border-2 border-amber-400 shadow-[0_0_0_4px_rgba(153,27,27,0.45),0_0_24px_rgba(251,191,36,0.45)] pointer-events-none transition-all duration-200 ease-out"
        />
      )}

      {/* Floating Coachmark Popover anchored neatly to the highlighted button */}
      <div
        style={popoverLayout.cardStyle}
        className="fixed z-10 rounded-2xl border border-zinc-700/90 bg-[#141416] text-zinc-100 shadow-2xl transition-all duration-200 ease-out"
      >
        {popoverLayout.arrowLeftPx !== null && (
          <div
            aria-hidden="true"
            style={{ left: `${popoverLayout.arrowLeftPx}px` }}
            className="hidden sm:block absolute -top-2 -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-[#1b1b1f] border-l border-t border-zinc-700/90"
          />
        )}

        {/* Header Row: Step counter + Skip button */}
        <div className="px-5 pt-4 pb-3 border-b border-zinc-800 bg-[#1b1b1f] rounded-t-2xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-amber-300 font-mono-num text-[11px] font-bold">
              Step {currentStep.stepNumber} of {totalSteps}
            </span>
          </div>

          <button
            type="button"
            onClick={onSkip}
            className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 hover:text-white px-2.5 py-1 rounded-lg hover:bg-zinc-800 transition-colors"
          >
            SKIP TUTORIAL
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="px-5 pt-3 flex items-center gap-1" aria-hidden="true">
          {SELLER_TUTORIAL_STEPS.map((s, idx) => (
            <div
              key={s.id}
              className={`h-1 flex-1 rounded-full transition-colors ${
                idx < safeIndex
                  ? 'bg-emerald-500'
                  : idx === safeIndex
                  ? 'bg-amber-400'
                  : 'bg-zinc-800'
              }`}
            />
          ))}
        </div>

        {/* Step Body */}
        <div className="px-5 py-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#991B1B]/25 border border-[#991B1B]/60 text-amber-300 flex items-center justify-center shrink-0">
              <StepIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Highlighted Dashboard Section
              </p>
              <h3
                id="seller-tutorial-step-title"
                className="font-serif text-lg font-bold text-white leading-tight"
              >
                STEP {currentStep.stepNumber} – {currentStep.title}
              </h3>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
            {currentStep.description}
          </p>

          <p className="text-[11px] text-amber-200/85 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2 leading-relaxed">
            {currentStep.tagalogTip}
          </p>
        </div>

        {/* Navigation Footer */}
        <div className="px-5 pb-4 pt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={safeIndex === 0}
            onClick={() => {
              if (safeIndex > 0) {
                const prevIdx = safeIndex - 1;
                onSelectStep(prevIdx, SELLER_TUTORIAL_STEPS[prevIdx].id);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-zinc-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>BACK</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (safeIndex < totalSteps - 1) {
                const nextIdx = safeIndex + 1;
                onSelectStep(nextIdx, SELLER_TUTORIAL_STEPS[nextIdx].id);
              } else {
                onFinishSteps();
              }
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold tracking-wide shadow-md shadow-[#991B1B]/30 transition-colors"
          >
            <span>NEXT</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
