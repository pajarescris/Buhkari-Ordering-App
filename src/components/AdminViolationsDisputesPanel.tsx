import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Package,
  PlayCircle,
  Scale,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  adminCreateRefundDispute,
  adminLogSellerViolation,
  adminProcessRefundDispute,
  adminReinstateSuspendedStore,
  adminResolveSellerAppeal,
  adminReviewPackagingReport,
  PACKAGING_REPORT_REASON_LABELS,
  subscribeToAllPackagingReportsAdmin,
  subscribeToAllRefundDisputesAdmin,
  subscribeToAllSellerAppealsAdmin,
  subscribeToAllSellerViolationsAdmin,
  VIOLATION_EXCLUSION_RULES,
  VIOLATION_TYPE_LABELS,
} from '../lib/sellerGovernance';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import { formatPesoAmount } from '../lib/sellerWallet';
import type {
  MarketplaceStore,
  Order,
  PackagingReport,
  RefundDispute,
  RefundDisputeStatus,
  SellerAppeal,
  SellerViolation,
  SellerViolationType,
} from '../types';

export type AdminGovernanceSubTab = 'violations' | 'packaging' | 'appeals' | 'disputes';

interface AdminViolationsDisputesPanelProps {
  adminUid: string;
  orders: Order[];
  initialSubTab?: AdminGovernanceSubTab;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onPendingGovernanceCountChange?: (count: number) => void;
}

function formatMs(ms?: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AdminViolationsDisputesPanel({
  adminUid,
  orders,
  initialSubTab = 'violations',
  onNotify,
  onPendingGovernanceCountChange,
}: AdminViolationsDisputesPanelProps) {
  const [subTab, setSubTab] = useState<AdminGovernanceSubTab>(initialSubTab);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [violations, setViolations] = useState<SellerViolation[]>([]);
  const [packagingReports, setPackagingReports] = useState<PackagingReport[]>([]);
  const [appeals, setAppeals] = useState<SellerAppeal[]>([]);
  const [disputes, setDisputes] = useState<RefundDispute[]>([]);
  const [loading, setLoading] = useState(true);

  // Log Violation Form
  const [violStoreId, setViolStoreId] = useState('');
  const [violType, setViolType] = useState<SellerViolationType>('confirmed_order_cancellation');
  const [violReason, setViolReason] = useState('');
  const [violOrderNumber, setViolOrderNumber] = useState('');
  const [violExempted, setViolExempted] = useState(false);
  const [violExemptionNotes, setViolExemptionNotes] = useState('');
  const [violSuspensionDays, setViolSuspensionDays] = useState('7');
  const [submittingViol, setSubmittingViol] = useState(false);

  // Packaging Review Modal / Inline State
  const [reviewingReportId, setReviewingReportId] = useState<string | null>(null);
  const [reportAdminNote, setReportAdminNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Appeal Decision Note Map
  const [appealNotes, setAppealNotes] = useState<Record<string, string>>({});
  const [resetStrikesOnReinstate, setResetStrikesOnReinstate] = useState(false);

  // Refund Dispute Create Form
  const [dispOrderId, setDispOrderId] = useState('');
  const [dispAmount, setDispAmount] = useState('');
  const [dispReason, setDispReason] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  // Refund Dispute Resolution Note Map
  const [dispNotes, setDispNotes] = useState<Record<string, string>>({});
  const [dispDeductMap, setDispDeductMap] = useState<Record<string, boolean>>({});
  const [dispReverseCommMap, setDispReverseCommMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    setLoading(true);
    const uStores = subscribeToAllStoresAdmin((s) => {
      setStores(s);
      setViolStoreId((prev) => prev || s[0]?.storeId || '');
      setLoading(false);
    });
    const uViol = subscribeToAllSellerViolationsAdmin((v) => setViolations(v));
    const uPkg = subscribeToAllPackagingReportsAdmin((p) => setPackagingReports(p));
    const uAppl = subscribeToAllSellerAppealsAdmin((a) => setAppeals(a));
    const uDisp = subscribeToAllRefundDisputesAdmin((d) => setDisputes(d));
    const t = setTimeout(() => setLoading(false), 1200);
    return () => {
      clearTimeout(t);
      uStores();
      uViol();
      uPkg();
      uAppl();
      uDisp();
    };
  }, []);

  const pendingPkgCount = useMemo(
    () => packagingReports.filter((r) => r.status === 'pending_review').length,
    [packagingReports]
  );
  const pendingAppealsCount = useMemo(
    () => appeals.filter((a) => a.status === 'pending').length,
    [appeals]
  );
  const pendingDisputesCount = useMemo(
    () => disputes.filter((d) => d.status === 'pending').length,
    [disputes]
  );

  useEffect(() => {
    onPendingGovernanceCountChange?.(pendingPkgCount + pendingAppealsCount + pendingDisputesCount);
  }, [pendingPkgCount, pendingAppealsCount, pendingDisputesCount, onPendingGovernanceCountChange]);

  const suspendedStores = useMemo(
    () => stores.filter((s) => s.approvalStatus === 'SUSPENDED'),
    [stores]
  );

  const selectedViolStore = useMemo(
    () => stores.find((s) => s.storeId === violStoreId) || null,
    [stores, violStoreId]
  );

  const sellerOrdersForDispute = useMemo(
    () => orders.filter((o) => Boolean(o.storeId && (o.sellerUid || o.storeOwnerUid))).slice(0, 80),
    [orders]
  );

  const handleLogViolation = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedViolStore) return;
    setSubmittingViol(true);
    try {
      const res = await adminLogSellerViolation({
        store: selectedViolStore,
        adminUid,
        violationType: violType,
        reason: violReason,
        exemptedByValidReason: violExempted,
        exemptionNotes: violExemptionNotes,
        suspensionDays: Number(violSuspensionDays) || 7,
        orderNumber: violOrderNumber.trim(),
      });
      onNotify(
        res.actionTaken === 'exempted'
          ? `Incident logged for "${selectedViolStore.name}" with Valid Reason Exemption (0 strikes added).`
          : res.suspended
          ? `"${selectedViolStore.name}" reached Strike ${res.nextStrikeCount}/3 and was temporarily suspended.`
          : `Strike ${res.nextStrikeCount}/3 logged for "${selectedViolStore.name}" (${res.actionTaken.replace(/_/g, ' ')}).`
      );
      setViolReason('');
      setViolOrderNumber('');
      setViolExempted(false);
      setViolExemptionNotes('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record violation.', 'error');
    } finally {
      setSubmittingViol(false);
    }
  };

  const handlePackagingDecision = async (
    report: PackagingReport,
    action: 'dismissed' | 'reviewed_valid' | 'convert_to_strike'
  ) => {
    setBusyId(report.reportId);
    try {
      if (action === 'convert_to_strike') {
        const store = stores.find((s) => s.storeId === report.storeId);
        if (!store) throw new Error('Partner store not found.');
        const res = await adminLogSellerViolation({
          store,
          adminUid,
          violationType: 'packaging_non_compliance',
          reason:
            reportAdminNote.trim() ||
            `Verified Rider Packaging Report (${PACKAGING_REPORT_REASON_LABELS[report.reason]}): ${report.notes}`,
          orderId: report.orderId,
          orderNumber: report.orderNumber,
          reportId: report.reportId,
        });
        onNotify(
          `Packaging report converted to Strike ${res.nextStrikeCount}/3 for "${store.name}".`
        );
      } else {
        await adminReviewPackagingReport({
          report,
          adminUid,
          decision: action,
          adminNotes:
            reportAdminNote.trim() ||
            (action === 'dismissed'
              ? 'Dismissed after Admin review — no seller fault.'
              : 'Verified valid report and logged note.'),
        });
        onNotify(
          action === 'dismissed'
            ? `Dismissed packaging report for #${report.orderNumber} (0 strikes).`
            : `Marked packaging report #${report.orderNumber} as reviewed valid.`
        );
      }
      setReviewingReportId(null);
      setReportAdminNote('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to process packaging report.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAppealDecision = async (
    appeal: SellerAppeal,
    decision: 'approved_reinstated' | 'rejected'
  ) => {
    const note =
      (appealNotes[appeal.appealId] || '').trim() ||
      (decision === 'approved_reinstated'
        ? 'Appeal approved — store reinstated and strike cleared.'
        : 'Appeal rejected after reviewing order & packaging records.');
    setBusyId(appeal.appealId);
    try {
      await adminResolveSellerAppeal({
        appeal,
        store: stores.find((s) => s.storeId === appeal.storeId) || null,
        adminUid,
        decision,
        adminDecisionNote: note,
        resetAllStrikesOnReinstate: resetStrikesOnReinstate,
      });
      onNotify(
        decision === 'approved_reinstated'
          ? `Appeal approved and "${appeal.storeName}" reinstated!`
          : `Appeal rejected for "${appeal.storeName}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resolve appeal.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReinstateDirect = async (store: MarketplaceStore, resetStrikes: boolean) => {
    setBusyId(store.storeId);
    try {
      await adminReinstateSuspendedStore({
        store,
        adminUid,
        reason: resetStrikes
          ? 'Admin reinstated store and reset strike count to 0.'
          : 'Admin reinstated store after compliance review.',
        resetStrikeCount: resetStrikes,
      });
      onNotify(`"${store.name}" reinstated and restored to APPROVED.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reinstate store.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateDispute = async (e: FormEvent) => {
    e.preventDefault();
    const order = orders.find((o) => o.id === dispOrderId);
    if (!order) {
      onNotify('Select a partner store order first.', 'error');
      return;
    }
    const store = order.storeId ? stores.find((s) => s.storeId === order.storeId) : null;
    const sellerUid = order.sellerUid || order.storeOwnerUid || store?.ownerUid || '';
    if (!sellerUid || !order.storeId) {
      onNotify('Selected order does not map to a partner seller store.', 'error');
      return;
    }
    setSubmittingDispute(true);
    try {
      await adminCreateRefundDispute({
        orderId: order.id,
        orderNumber: order.orderNumber || order.id,
        customerId: order.customerId,
        customerName: order.customerName || order.deliveryAddress.fullName || 'Customer',
        sellerUid,
        storeId: order.storeId,
        storeName: order.storeName || store?.name || 'Partner Store',
        refundAmount: Number(dispAmount),
        reason: dispReason,
        adminUid,
      });
      onNotify(`Refund dispute opened for Order #${order.orderNumber}. Seller notified.`);
      setDispAmount('');
      setDispReason('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create refund dispute.', 'error');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleResolveDispute = async (
    dispute: RefundDispute,
    nextStatus: Exclude<RefundDisputeStatus, 'pending'>
  ) => {
    const note =
      (dispNotes[dispute.disputeId] || '').trim() ||
      (nextStatus === 'rejected'
        ? 'Claim rejected after verification.'
        : 'Verified refund claim processed by Admin.');
    setBusyId(dispute.disputeId);
    try {
      await adminProcessRefundDispute({
        dispute,
        adminUid,
        nextStatus,
        adminResolutionNote: note,
        deductFromSellerEarnings: Boolean(dispDeductMap[dispute.disputeId]),
        reverseCommissionIfEligible: Boolean(dispReverseCommMap[dispute.disputeId]),
      });
      onNotify(`Refund dispute #${dispute.orderNumber} marked ${nextStatus.toUpperCase()}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resolve refund dispute.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        Loading Seller Governance, Packaging Reports &amp; Disputes...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <Scale className="w-5 h-5 text-amber-400" />
            <span>Strikes, Packaging Reports, Appeals &amp; Refund Disputes</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Fair Three-Strike enforcement with mandatory valid-reason exemptions, Rider packaging
            report investigation, Seller appeals, and verified refund dispute resolution.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300">
            Suspended Stores:{' '}
            <strong className="text-red-400">{suspendedStores.length}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300">
            Pending Appeals:{' '}
            <strong className="text-amber-300">{pendingAppealsCount}</strong>
          </span>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-zinc-800">
        {(
          [
            ['violations', `3-Strike Violations (${violations.length})`, ShieldAlert],
            ['packaging', `Rider Packaging Reports (${packagingReports.length})`, Package],
            ['appeals', `Appeals & Reinstatement (${appeals.length})`, ShieldCheck],
            ['disputes', `Refund Disputes (${disputes.length})`, ClipboardCheck],
          ] as const
        ).map(([key, label, Icon]) => {
          const badge =
            key === 'packaging'
              ? pendingPkgCount
              : key === 'appeals'
              ? pendingAppealsCount
              : key === 'disputes'
              ? pendingDisputesCount
              : 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                subTab === key
                  ? 'bg-[#991B1B] text-white'
                  : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-zinc-950 text-[10px] font-bold">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: VIOLATIONS & THREE-STRIKE ENFORCEMENT */}
      {subTab === 'violations' && (
        <div className="grid lg:grid-cols-3 gap-5">
          <form
            onSubmit={(e) => void handleLogViolation(e)}
            className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              Log Seller Violation / Exemption
            </h3>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Partner Store *
              </label>
              <select
                value={violStoreId}
                onChange={(e) => setViolStoreId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              >
                {stores.map((s) => (
                  <option key={s.storeId} value={s.storeId}>
                    {s.name} ({s.strikeCount || 0}/3 Strikes · {s.approvalStatus})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Violation Type *
              </label>
              <select
                value={violType}
                onChange={(e) => setViolType(e.target.value as SellerViolationType)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              >
                {(Object.entries(VIOLATION_TYPE_LABELS) as [SellerViolationType, string][]).map(
                  ([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Related Order # (Optional)
              </label>
              <input
                type="text"
                value={violOrderNumber}
                onChange={(e) => setViolOrderNumber(e.target.value)}
                placeholder="e.g. BFH-1042"
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Verified Incident Details *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                value={violReason}
                onChange={(e) => setViolReason(e.target.value)}
                placeholder="Describe verified seller-caused fulfillment or packaging breach..."
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={violExempted}
                onChange={(e) => setViolExempted(e.target.checked)}
                className="mt-0.5 accent-emerald-500"
              />
              <span className="text-[11px] text-emerald-200 leading-relaxed">
                <strong>Grant Valid Reason Exemption (0 Strikes)</strong> — Check if customer
                cancelled, rider delayed, outage, calamity, or emergency caused the issue.
              </span>
            </label>

            {violExempted ? (
              <div>
                <label className="block text-[11px] font-semibold text-emerald-300 mb-1">
                  Exemption Reason *
                </label>
                <input
                  type="text"
                  required
                  value={violExemptionNotes}
                  onChange={(e) => setViolExemptionNotes(e.target.value)}
                  placeholder="e.g. Verified Bailen power outage or customer no-show"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-emerald-500/40 text-xs text-white"
                />
              </div>
            ) : (
              (selectedViolStore?.strikeCount || 0) >= 2 && (
                <div>
                  <label className="block text-[11px] font-semibold text-red-300 mb-1">
                    3rd Strike Suspension Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={violSuspensionDays}
                    onChange={(e) => setViolSuspensionDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-red-500/40 text-xs text-white"
                  />
                </div>
              )
            )}

            <button
              type="submit"
              disabled={submittingViol || !selectedViolStore}
              className="w-full py-2.5 px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold disabled:opacity-50"
            >
              {submittingViol
                ? 'Recording...'
                : violExempted
                ? 'Log Exempted Incident (0 Strikes)'
                : `Issue Strike ${(selectedViolStore?.strikeCount || 0) + 1}/3`}
            </button>

            <div className="pt-2 border-t border-zinc-800 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Mandatory Exclusion Policy
              </p>
              {VIOLATION_EXCLUSION_RULES.map((rule, i) => (
                <p key={i} className="text-[11px] text-zinc-400">
                  • {rule}
                </p>
              ))}
            </div>
          </form>

          <div className="lg:col-span-2 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Recorded Violations &amp; Warnings Ledger ({violations.length})
            </h3>
            {violations.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
                No seller violations have been recorded yet.
              </div>
            ) : (
              violations.map((v) => (
                <div
                  key={v.violationId}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{v.storeName}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          v.actionTaken === 'exempted'
                            ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-300'
                            : v.actionTaken === 'temporary_suspension'
                            ? 'bg-red-950/70 border border-red-500/40 text-red-300'
                            : 'bg-amber-950/70 border border-amber-500/40 text-amber-300'
                        }`}
                      >
                        {v.actionTaken === 'exempted'
                          ? 'Exempted (0 Strikes)'
                          : `Strike ${v.strikeNumber}/3 · ${v.actionTaken.replace(/_/g, ' ')}`}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[10px] text-zinc-300 uppercase">
                        {v.status}
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500">{formatMs(v.createdAtMs)}</span>
                  </div>
                  <p className="text-xs font-semibold text-amber-300">
                    {VIOLATION_TYPE_LABELS[v.violationType]}
                    {v.orderNumber ? ` · Order #${v.orderNumber}` : ''}
                  </p>
                  <p className="text-xs text-zinc-300">{v.reason}</p>
                  {v.exemptionNotes && (
                    <p className="text-[11px] text-emerald-300">
                      Exemption Note: {v.exemptionNotes}
                    </p>
                  )}
                  {v.resolutionNote && (
                    <p className="text-[11px] text-zinc-400 italic">
                      Resolution: {v.resolutionNote}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RIDER PACKAGING REPORTS */}
      {subTab === 'packaging' && (
        <div className="space-y-3">
          {packagingReports.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
              No rider packaging reports have been submitted yet.
            </div>
          ) : (
            packagingReports.map((r) => {
              const isOpen = reviewingReportId === r.reportId;
              return (
                <div
                  key={r.reportId}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-white">
                          Order #{r.orderNumber} · {r.storeName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            r.status === 'pending_review'
                              ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                              : r.status === 'strike_issued'
                              ? 'bg-red-950/70 border border-red-500/40 text-red-300'
                              : 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-300'
                          }`}
                        >
                          {r.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-xs text-red-300 font-semibold mt-1">
                        {PACKAGING_REPORT_REASON_LABELS[r.reason]} · Reported by {r.riderName}
                      </p>
                    </div>
                    <span className="text-[11px] text-zinc-500">{formatMs(r.createdAtMs)}</span>
                  </div>

                  <p className="text-xs text-zinc-300">{r.notes}</p>
                  {r.adminNotes && (
                    <p className="text-[11px] text-zinc-400">Admin Note: {r.adminNotes}</p>
                  )}

                  {r.status === 'pending_review' && (
                    <div className="pt-2 border-t border-zinc-800 space-y-2.5">
                      {!isOpen ? (
                        <button
                          type="button"
                          onClick={() => {
                            setReviewingReportId(r.reportId);
                            setReportAdminNote('');
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold"
                        >
                          Investigate &amp; Resolve Report
                        </button>
                      ) : (
                        <div className="space-y-2.5">
                          <input
                            type="text"
                            value={reportAdminNote}
                            onChange={(e) => setReportAdminNote(e.target.value)}
                            placeholder="Admin investigation note..."
                            className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busyId === r.reportId}
                              onClick={() => void handlePackagingDecision(r, 'dismissed')}
                              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
                            >
                              Dismiss (0 Strikes)
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.reportId}
                              onClick={() => void handlePackagingDecision(r, 'reviewed_valid')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-semibold text-white"
                            >
                              Mark Valid (No Strike)
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.reportId}
                              onClick={() => void handlePackagingDecision(r, 'convert_to_strike')}
                              className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-600 text-xs font-bold text-white"
                            >
                              Verify &amp; Issue Seller Strike
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: APPEALS & REINSTATEMENT */}
      {subTab === 'appeals' && (
        <div className="space-y-5">
          {suspendedStores.length > 0 && (
            <div className="rounded-2xl border border-red-500/35 bg-red-950/15 p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-red-300 flex items-center gap-1.5">
                <Ban className="w-3.5 h-3.5" />
                Currently Suspended Stores ({suspendedStores.length}) — Protected Wallet &amp; Records
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {suspendedStores.map((s) => (
                  <div
                    key={s.storeId}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-white">{s.name}</p>
                      <span className="text-[11px] font-bold text-red-300">
                        {s.strikeCount || 0}/3 Strikes
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {s.suspensionReason || 'Suspended under platform review.'}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === s.storeId}
                        onClick={() => void handleReinstateDirect(s, false)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1"
                      >
                        <PlayCircle className="w-3.5 h-3.5" />
                        Reinstate Store
                      </button>
                      <button
                        type="button"
                        disabled={busyId === s.storeId}
                        onClick={() => void handleReinstateDirect(s, true)}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-300 text-xs font-semibold"
                      >
                        Reinstate &amp; Reset Strikes
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Seller Appeals Queue ({appeals.length})
              </h3>
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetStrikesOnReinstate}
                  onChange={(e) => setResetStrikesOnReinstate(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Reset store strikes to 0 when approving reinstatement</span>
              </label>
            </div>

            {appeals.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
                No seller appeals submitted yet.
              </div>
            ) : (
              appeals.map((a) => (
                <div
                  key={a.appealId}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-bold text-white">{a.storeName}</span>
                      <span className="text-xs text-zinc-400 ml-2">({a.sellerName})</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        a.status === 'pending'
                          ? 'bg-amber-500/20 text-amber-300'
                          : a.status === 'approved_reinstated'
                          ? 'bg-emerald-950/70 text-emerald-300'
                          : 'bg-red-950/70 text-red-300'
                      }`}
                    >
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-amber-300">{a.subject}</p>
                  <p className="text-xs text-zinc-300 leading-relaxed">{a.explanation}</p>
                  {a.adminDecisionNote && (
                    <p className="text-[11px] text-zinc-400 italic">
                      Admin Decision: {a.adminDecisionNote}
                    </p>
                  )}

                  {a.status === 'pending' && (
                    <div className="pt-2 border-t border-zinc-800 space-y-2">
                      <input
                        type="text"
                        value={appealNotes[a.appealId] || ''}
                        onChange={(e) =>
                          setAppealNotes((prev) => ({ ...prev, [a.appealId]: e.target.value }))
                        }
                        placeholder="Decision note sent to seller..."
                        className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === a.appealId}
                          onClick={() => void handleAppealDecision(a, 'approved_reinstated')}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve &amp; Reinstate
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.appealId}
                          onClick={() => void handleAppealDecision(a, 'rejected')}
                          className="px-3.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-600 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject Appeal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: REFUND & PAYMENT DISPUTES */}
      {subTab === 'disputes' && (
        <div className="grid lg:grid-cols-3 gap-5">
          <form
            onSubmit={(e) => void handleCreateDispute(e)}
            className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-white">Open Verified Refund Dispute</h3>
            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Select Order *
              </label>
              <select
                required
                value={dispOrderId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setDispOrderId(nextId);
                  const found = orders.find((o) => o.id === nextId);
                  if (found && !dispAmount) {
                    setDispAmount(String(found.subtotal || found.totalAmount || ''));
                  }
                }}
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              >
                <option value="">Choose order...</option>
                {sellerOrdersForDispute.map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.orderNumber} · {o.storeName || 'Store'} ({formatPesoAmount(o.totalAmount)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Refund Claim Amount (PHP) *
              </label>
              <input
                type="number"
                min={1}
                step="0.01"
                required
                value={dispAmount}
                onChange={(e) => setDispAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Dispute Reason *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                value={dispReason}
                onChange={(e) => setDispReason(e.target.value)}
                placeholder="e.g., Missing item or spoiled product verified by customer photo..."
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>

            <button
              type="submit"
              disabled={submittingDispute}
              className="w-full py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold disabled:opacity-50"
            >
              {submittingDispute ? 'Creating Dispute...' : 'Log Refund Dispute'}
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            {disputes.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
                No refund or payment disputes recorded yet.
              </div>
            ) : (
              disputes.map((d) => (
                <div
                  key={d.disputeId}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-bold text-white">
                        Order #{d.orderNumber} · {d.storeName}
                      </span>
                      <span className="text-xs font-bold text-amber-300 ml-2">
                        {formatPesoAmount(d.refundAmount)}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        d.status === 'pending'
                          ? 'bg-amber-500/20 text-amber-300'
                          : d.status === 'rejected'
                          ? 'bg-zinc-800 text-zinc-300'
                          : 'bg-emerald-950/70 text-emerald-300'
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300">{d.reason}</p>
                  {d.sellerEvidenceNote && (
                    <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-2.5 text-xs text-amber-200">
                      <strong>Seller Explanation:</strong> {d.sellerEvidenceNote}
                    </div>
                  )}
                  {d.adminResolutionNote && (
                    <p className="text-[11px] text-zinc-400 italic">
                      Admin Resolution: {d.adminResolutionNote}
                    </p>
                  )}

                  {d.status === 'pending' && (
                    <div className="pt-2 border-t border-zinc-800 space-y-2">
                      <input
                        type="text"
                        value={dispNotes[d.disputeId] || ''}
                        onChange={(e) =>
                          setDispNotes((prev) => ({ ...prev, [d.disputeId]: e.target.value }))
                        }
                        placeholder="Admin resolution note..."
                        className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
                      />
                      <div className="flex flex-wrap gap-4 text-[11px] text-zinc-300">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(dispDeductMap[d.disputeId])}
                            onChange={(e) =>
                              setDispDeductMap((prev) => ({
                                ...prev,
                                [d.disputeId]: e.target.checked,
                              }))
                            }
                            className="accent-red-500"
                          />
                          <span>Deduct Refund from Seller Earning Balance</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(dispReverseCommMap[d.disputeId])}
                            onChange={(e) =>
                              setDispReverseCommMap((prev) => ({
                                ...prev,
                                [d.disputeId]: e.target.checked,
                              }))
                            }
                            className="accent-emerald-500"
                          />
                          <span>Reverse Deducted Platform Commission</span>
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyId === d.disputeId}
                          onClick={() => void handleResolveDispute(d, 'approved')}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
                        >
                          Approve Refund
                        </button>
                        <button
                          type="button"
                          disabled={busyId === d.disputeId}
                          onClick={() => void handleResolveDispute(d, 'completed')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                        >
                          Mark Completed
                        </button>
                        <button
                          type="button"
                          disabled={busyId === d.disputeId}
                          onClick={() => void handleResolveDispute(d, 'rejected')}
                          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
                        >
                          Reject Claim
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
