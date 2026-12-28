import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Gavel,
  Loader2,
  MessageSquarePlus,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getTimestampMs } from '../lib/catalog';
import {
  DEFAULT_SELLER_TERMS_DOC,
  subscribeToPublishedSellerTerms,
  subscribeToSellerTermsAcceptances,
} from '../lib/sellerLegal';
import {
  VIOLATION_EXCLUSION_RULES,
  VIOLATION_TYPE_LABELS,
  sellerSubmitRefundDisputeResponse,
  submitSellerAppeal,
  subscribeToSellerAppeals,
  subscribeToSellerRefundDisputes,
  subscribeToSellerViolations,
} from '../lib/sellerGovernance';
import { formatPesoAmount } from '../lib/sellerWallet';
import type {
  MarketplaceStore,
  RefundDispute,
  SellerAppeal,
  SellerTermsAcceptance,
  SellerTermsVersion,
  SellerViolation,
  TimestampLike,
} from '../types';

interface SellerGovernancePanelProps {
  store: MarketplaceStore;
  onNotify: (text: string, kind?: 'ok' | 'err') => void;
  onOpenWallet: () => void;
}

function formatShortDate(val: TimestampLike | null | undefined): string {
  const ms = getTimestampMs(val);
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function SellerGovernancePanel({
  store,
  onNotify,
  onOpenWallet,
}: SellerGovernancePanelProps) {
  const [violations, setViolations] = useState<SellerViolation[]>([]);
  const [appeals, setAppeals] = useState<SellerAppeal[]>([]);
  const [disputes, setDisputes] = useState<RefundDispute[]>([]);
  const [acceptances, setAcceptances] = useState<SellerTermsAcceptance[]>([]);
  const [publishedTerms, setPublishedTerms] = useState<SellerTermsVersion>(DEFAULT_SELLER_TERMS_DOC);

  // Appeal form state
  const [appealViolationId, setAppealViolationId] = useState('');
  const [appealSubject, setAppealSubject] = useState('');
  const [appealExplanation, setAppealExplanation] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);

  // Dispute response state
  const [replyDisputeTarget, setReplyDisputeTarget] = useState<RefundDispute | null>(null);
  const [disputeReplyText, setDisputeReplyText] = useState('');
  const [submittingDisputeReply, setSubmittingDisputeReply] = useState(false);

  // Terms viewer modal
  const [termsViewerOpen, setTermsViewerOpen] = useState(false);

  useEffect(() => {
    const unsub1 = subscribeToSellerViolations(store.ownerUid, setViolations);
    const unsub2 = subscribeToSellerAppeals(store.ownerUid, setAppeals);
    const unsub3 = subscribeToSellerRefundDisputes(store.ownerUid, setDisputes);
    const unsub4 = subscribeToSellerTermsAcceptances(store.ownerUid, setAcceptances);
    const unsub5 = subscribeToPublishedSellerTerms(setPublishedTerms);
    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
      unsub5();
    };
  }, [store.ownerUid]);

  const strikeCount = Math.max(0, Number(store.strikeCount ?? 0));
  const isSuspended = store.approvalStatus === 'SUSPENDED';

  const latestAcceptance = useMemo(() => acceptances[0] || null, [acceptances]);

  const handleSubmitAppeal = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingAppeal) return;
    setSubmittingAppeal(true);
    try {
      await submitSellerAppeal({
        store,
        violationId: appealViolationId,
        subject: appealSubject,
        explanation: appealExplanation,
      });
      setAppealViolationId('');
      setAppealSubject('');
      setAppealExplanation('');
      onNotify('Your appeal and explanation have been submitted to Bailen Food Hub Admin.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit appeal.', 'err');
    } finally {
      setSubmittingAppeal(false);
    }
  };

  const handleSubmitDisputeReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyDisputeTarget || submittingDisputeReply) return;
    setSubmittingDisputeReply(true);
    try {
      await sellerSubmitRefundDisputeResponse({
        dispute: replyDisputeTarget,
        sellerEvidenceNote: disputeReplyText,
      });
      setReplyDisputeTarget(null);
      setDisputeReplyText('');
      onNotify('Your explanation for the refund dispute has been recorded for Admin review.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit response.', 'err');
    } finally {
      setSubmittingDisputeReply(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <Gavel className="w-5 h-5 text-amber-400" />
            <span>Seller Compliance, Strikes &amp; Appeals</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Review your Three-Strike fulfillment standing, submit violation appeals, respond to refund
            disputes, and view your accepted Seller Terms agreement.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTermsViewerOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-amber-300 transition-colors"
        >
          <FileText className="w-4 h-4" />
          Read Full Seller Terms ({publishedTerms.version})
        </button>
      </div>

      {/* Strike Standing + Balance Protection Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div
          className={`rounded-2xl border p-5 space-y-3 ${
            isSuspended || strikeCount >= 3
              ? 'border-red-500/45 bg-red-950/25'
              : strikeCount === 2
              ? 'border-amber-500/45 bg-amber-950/20'
              : strikeCount === 1
              ? 'border-amber-500/30 bg-[#141416]'
              : 'border-emerald-500/35 bg-emerald-950/15'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Three-Strike Standing
            </span>
            {strikeCount === 0 && !isSuspended ? (
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            ) : (
              <ShieldAlert
                className={`w-5 h-5 ${
                  isSuspended || strikeCount >= 3 ? 'text-red-400' : 'text-amber-400'
                }`}
              />
            )}
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-white tabular-nums">{strikeCount}</span>
            <span className="text-sm text-zinc-400 font-semibold">/ 3 Active Strikes</span>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            {isSuspended
              ? `Store temporarily suspended from new orders.${store.suspensionReason ? ` ${store.suspensionReason}` : ''}`
              : strikeCount === 2
              ? '2nd Strike — Final Warning. A 3rd strike results in temporary suspension from receiving new orders.'
              : strikeCount === 1
              ? '1st Strike — Formal Warning issued. Please review order fulfillment & packaging guidelines.'
              : 'Excellent standing. Maintain accurate stock, prompt preparation, and clean sealed packaging.'}
          </p>
          {isSuspended && store.activeSuspensionUntilMs && (
            <p className="text-[11px] font-semibold text-amber-300 tabular-nums">
              Scheduled suspension review: {formatShortDate(store.activeSuspensionUntilMs)}
            </p>
          )}
        </div>

        {/* Account Protection Notice */}
        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Seller Balance Protection
            </span>
            <Receipt className="w-5 h-5 text-amber-400" />
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            Even if a store is suspended under the Three-Strike policy, your legitimate Earning
            Balance, Top-Up records, and verified order history remain protected. Subject to KYC
            verification, you may still withdraw legitimate earnings.
          </p>
          <button
            type="button"
            onClick={onOpenWallet}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold transition-colors"
          >
            Open Seller Wallet &amp; Withdrawals
          </button>
        </div>

        {/* Accepted Seller Terms Record */}
        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Accepted Terms Record
            </span>
            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          </div>
          <p className="text-sm font-bold text-white">
            Version {store.acceptedTermsVersion || latestAcceptance?.termsVersion || '1.0'}
          </p>
          <p className="text-xs text-zinc-400">
            Accepted on:{' '}
            <span className="text-zinc-200">
              {formatShortDate(store.acceptedTermsAt || latestAcceptance?.acceptedAt || store.createdAt)}
            </span>
          </p>
          <p className="text-[11px] text-zinc-400">
            Latest Platform Terms:{' '}
            <span className="font-mono text-amber-300">{publishedTerms.version}</span> (Effective{' '}
            {publishedTerms.effectiveDate})
          </p>
        </div>
      </div>

      {/* Automatic Exclusions */}
      <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
          Incidents That Never Count as a Seller Strike
        </h3>
        <ul className="grid sm:grid-cols-2 gap-2 text-xs text-zinc-300">
          {VIOLATION_EXCLUSION_RULES.map((rule) => (
            <li key={rule} className="flex items-start gap-2 rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Violations & Appeal Submission Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Violation Notices */}
        <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">Violations &amp; Warnings Log</h3>
            <span className="text-xs text-zinc-400 font-mono-num">{violations.length} record(s)</span>
          </div>
          {violations.length === 0 ? (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-6 text-center text-xs text-zinc-500">
              No violation records logged for {store.name}.
            </div>
          ) : (
            <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {violations.map((v) => (
                <div
                  key={v.violationId}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      {v.actionTaken === 'exempted'
                        ? 'Exempted (0 Strikes)'
                        : `Strike ${v.strikeNumber}/3 · ${v.actionTaken.replace(/_/g, ' ').toUpperCase()}`}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md ${
                        v.status === 'dismissed'
                          ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-500/30'
                          : v.status === 'exempted'
                          ? 'bg-sky-950/70 text-sky-300 border border-sky-500/30'
                          : 'bg-red-950/70 text-red-300 border border-red-500/30'
                      }`}
                    >
                      {v.status}
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold text-amber-300">
                    {VIOLATION_TYPE_LABELS[v.violationType]}
                    {v.orderNumber ? ` · Order #${v.orderNumber}` : ''}
                  </p>
                  <p className="text-zinc-300 leading-relaxed">{v.reason}</p>
                  {v.exemptionNotes && (
                    <p className="text-[11px] text-sky-300">Exemption note: {v.exemptionNotes}</p>
                  )}
                  {v.resolutionNote && (
                    <p className="text-[11px] text-emerald-300">Resolution: {v.resolutionNote}</p>
                  )}
                  <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-500">
                    <span>{formatShortDate(v.createdAt || v.createdAtMs)}</span>
                    {v.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAppealViolationId(v.violationId);
                          setAppealSubject(
                            `Appeal for Strike ${v.strikeNumber} (${VIOLATION_TYPE_LABELS[v.violationType]})`
                          );
                        }}
                        className="text-amber-300 hover:text-amber-200 font-semibold"
                      >
                        Appeal This Record
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right: Appeal Form & History */}
        <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Submit Appeal or Explanation</h3>
          </div>

          <form onSubmit={handleSubmitAppeal} className="space-y-3">
            {violations.filter((v) => v.status === 'active').length > 0 && (
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Related Violation (Optional)
                </label>
                <select
                  value={appealViolationId}
                  onChange={(e) => setAppealViolationId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                >
                  <option value="">General Store Appeal / Suspension Review</option>
                  {violations
                    .filter((v) => v.status === 'active')
                    .map((v) => (
                      <option key={v.violationId} value={v.violationId}>
                        Strike {v.strikeNumber} — {VIOLATION_TYPE_LABELS[v.violationType]} (
                        {formatShortDate(v.createdAt || v.createdAtMs)})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">Subject *</label>
              <input
                type="text"
                required
                maxLength={140}
                value={appealSubject}
                onChange={(e) => setAppealSubject(e.target.value)}
                placeholder="e.g., Power outage / Customer asked to cancel"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Detailed Explanation *
              </label>
              <textarea
                rows={3}
                required
                maxLength={800}
                value={appealExplanation}
                onChange={(e) => setAppealExplanation(e.target.value)}
                placeholder="Provide clear context, timestamps, or valid emergency details for Admin review..."
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={submittingAppeal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-bold"
            >
              {submittingAppeal && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Submit Appeal to Admin
            </button>
          </form>

          <div className="pt-3 border-t border-zinc-800 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Submitted Appeals ({appeals.length})
            </h4>
            {appeals.length === 0 ? (
              <p className="text-xs text-zinc-500">No appeals submitted yet.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {appeals.map((a) => (
                  <div
                    key={a.appealId}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white truncate">{a.subject}</span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md shrink-0 ${
                          a.status === 'approved_reinstated'
                            ? 'bg-emerald-950/70 text-emerald-300'
                            : a.status === 'rejected'
                            ? 'bg-red-950/70 text-red-300'
                            : 'bg-amber-950/70 text-amber-300'
                        }`}
                      >
                        {a.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-zinc-300">{a.explanation}</p>
                    {a.adminDecisionNote && (
                      <p className="text-[11px] text-amber-200 pt-1">
                        Admin Note: {a.adminDecisionNote}
                      </p>
                    )}
                    <p className="text-[10px] text-zinc-500">
                      Submitted {formatShortDate(a.createdAt || a.createdAtMs)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Refund & Payment Disputes */}
      <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Refund &amp; Payment Disputes</h3>
          <span className="text-xs text-zinc-400 font-mono-num">{disputes.length} case(s)</span>
        </div>
        {disputes.length === 0 ? (
          <p className="text-xs text-zinc-500">No refund or payment disputes on record.</p>
        ) : (
          <div className="grid gap-3">
            {disputes.map((d) => (
              <div
                key={d.disputeId}
                className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-white">#{d.orderNumber}</span>
                    <span className="font-bold text-amber-300 tabular-nums">
                      {formatPesoAmount(d.refundAmount)}
                    </span>
                    <span className="uppercase text-[10px] font-bold px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200">
                      {d.status}
                    </span>
                    {d.deductedFromSellerWallet && (
                      <span className="text-[10px] font-semibold text-red-300">
                        · Deducted from Earnings
                      </span>
                    )}
                  </div>
                  <p className="text-zinc-300">{d.reason}</p>
                  {d.sellerEvidenceNote && (
                    <p className="text-[11px] text-sky-300">
                      Your Response: {d.sellerEvidenceNote}
                    </p>
                  )}
                  {d.adminResolutionNote && (
                    <p className="text-[11px] text-emerald-300">
                      Admin Resolution: {d.adminResolutionNote}
                    </p>
                  )}
                </div>
                {d.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      setReplyDisputeTarget(d);
                      setDisputeReplyText(d.sellerEvidenceNote || '');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold shrink-0"
                  >
                    {d.sellerEvidenceNote ? 'Update Response' : 'Submit Explanation'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Dispute Reply Modal */}
      {replyDisputeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <form
            onSubmit={handleSubmitDisputeReply}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                Dispute Explanation (#{replyDisputeTarget.orderNumber})
              </h4>
              <button
                type="button"
                onClick={() => setReplyDisputeTarget(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={4}
              required
              maxLength={500}
              value={disputeReplyText}
              onChange={(e) => setDisputeReplyText(e.target.value)}
              placeholder="Share order packing details, kitchen verification, or valid explanation..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReplyDisputeTarget(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDisputeReply}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold"
              >
                {submittingDisputeReply ? 'Saving...' : 'Submit Explanation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Read-Only Full Published Terms Modal */}
      {termsViewerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-700 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-800 bg-zinc-950">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-amber-300">
                  {publishedTerms.title}
                </h3>
                <p className="text-xs text-zinc-400">
                  Effective Date: {publishedTerms.effectiveDate} · Version {publishedTerms.version}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTermsViewerOpen(false)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs sm:text-sm text-zinc-300 leading-relaxed">
              {publishedTerms.sections.map((sec) => (
                <section key={sec.heading} className="space-y-1.5">
                  <h4 className="font-bold text-amber-300 text-sm sm:text-base">{sec.heading}</h4>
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
            <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950 flex justify-end">
              <button
                type="button"
                onClick={() => setTermsViewerOpen(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
