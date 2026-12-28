import { useState } from 'react';
import { AlertTriangle, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { SELLER_TERMS_CHECKBOX_LABEL, recordSellerTermsReacceptance } from '../lib/sellerLegal';
import type { MarketplaceStore, SellerTermsVersion } from '../types';

interface SellerTermsReacceptanceModalProps {
  open: boolean;
  store: MarketplaceStore;
  latestTerms: SellerTermsVersion;
  onAccepted: () => void;
}

export function SellerTermsReacceptanceModal({
  open,
  store,
  latestTerms,
  onAccepted,
}: SellerTermsReacceptanceModalProps) {
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleConfirm = async () => {
    if (!checked || saving) return;
    setError('');
    setSaving(true);
    try {
      await recordSellerTermsReacceptance({
        store,
        terms: latestTerms,
        platform: typeof window !== 'undefined' && /Android/i.test(navigator.userAgent) ? 'Android' : 'Web',
      });
      onAccepted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save terms acceptance.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-amber-500/40 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 bg-zinc-950 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5 text-amber-400" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-white">
              Updated Seller Terms and Conditions Required
            </h3>
            <p className="text-xs text-zinc-400">
              {latestTerms.title} · Effective {latestTerms.effectiveDate} · Version{' '}
              <span className="font-mono text-amber-300">{latestTerms.version}</span>
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {(latestTerms.updateSummary || latestTerms.summaryOfChanges) && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 p-3.5 text-xs text-amber-200 leading-relaxed">
              <strong className="block text-amber-300 uppercase tracking-wider text-[10px] mb-1">
                Summary of Updates
              </strong>
              {latestTerms.updateSummary || latestTerms.summaryOfChanges}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto rounded-xl border border-zinc-800 bg-[#0D0D0F] p-4 space-y-4 text-xs text-zinc-300 leading-relaxed">
            {latestTerms.sections.map((sec) => (
              <section key={sec.heading} className="space-y-1.5">
                <h4 className="font-bold text-amber-300 text-xs sm:text-sm">{sec.heading}</h4>
                {sec.blocks && sec.blocks.length > 0 ? (
                  <div className="space-y-1.5">
                    {sec.blocks.map((block, bIdx) =>
                      block.type === 'paragraph' ? (
                        <p key={bIdx}>{block.text}</p>
                      ) : (
                        <ul key={bIdx} className="list-disc pl-5 space-y-1">
                          {block.items.map((item, iIdx) => (
                            <li key={iIdx}>{item}</li>
                          ))}
                        </ul>
                      )
                    )}
                  </div>
                ) : (
                  sec.body && <div className="whitespace-pre-line">{sec.body}</div>
                )}
              </section>
            ))}
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/15 p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              disabled={saving}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-amber-500 focus:ring-amber-500 shrink-0"
            />
            <span className="text-xs sm:text-sm font-medium text-zinc-100 leading-snug">
              {SELLER_TERMS_CHECKBOX_LABEL}
            </span>
          </label>
        </div>

        <div className="px-5 py-4 border-t border-zinc-800 bg-zinc-950 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-zinc-400">
            Previously accepted: {store.acceptedTermsVersion || 'Legacy Record'}
          </span>
          <button
            type="button"
            disabled={!checked || saving}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-colors"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>Accept &amp; Continue Managing Store</span>
          </button>
        </div>
      </div>
    </div>
  );
}
