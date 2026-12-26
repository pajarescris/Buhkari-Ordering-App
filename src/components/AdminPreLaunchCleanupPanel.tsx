import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileText,
  GitBranch,
  Loader2,
  Lock,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  buildPreLaunchBackupPayload,
  buildPreLaunchMarkdownReport,
  computeSellerWalletReconciliation,
  DEFAULT_CLEANUP_SELECTION,
  executePreLaunchCleanup,
  isDocSelectedForCleanup,
  runPreLaunchDatabaseAudit,
  triggerTextFileDownload,
  verifyPreLaunchCleanupState,
  type AuditedDocumentSummary,
  type CleanupScopeKey,
  type CleanupSelectionConfig,
  type PreLaunchAuditReport,
  type PreLaunchCleanupExecutionResult,
  type PreLaunchVerificationResult,
} from '../lib/preLaunchCleanup';
import type { PlatformLaunchMode } from '../types';

interface AdminPreLaunchCleanupPanelProps {
  adminEmail: string;
  launchMode: PlatformLaunchMode;
  onRequestSwitchToPreLaunch: () => void;
  onRequestSwitchToOfficialLaunch: () => void;
  onNotify: (message: string) => void;
}

const SCOPE_META: Array<{
  key: CleanupScopeKey;
  title: string;
  description: string;
  borderline?: boolean;
}> = [
  {
    key: 'orders_dispatch',
    title: 'Test Orders, Dispatch Queue, Live Tracking & Receipts',
    description:
      'Orders, deliveryDispatches, dispatchEvents, receipts, rider COD collections, rider fee ledger, Firestore/RTDB liveTracking, and stale rider dispatch locks.',
  },
  {
    key: 'notifications',
    title: 'Test Notifications & Dispatch Alerts',
    description:
      'Customer NOTIFICATIONS, Seller/Store notifications, Rider rider_notifications, and Admin admin_notifications.',
  },
  {
    key: 'messages_chats',
    title: 'Test Conversations & Support Messages',
    description:
      'Customer support chats (CONVERSATIONS, CUSTOMER_MESSAGES), customer–seller chats (conversations, messages, messageParticipants, storeMessages), and seller–admin chats.',
  },
  {
    key: 'financial_order_linked',
    title: 'Test-Order Financial Ledger, Commissions & Promo Redemptions',
    description:
      'Order-linked walletTransactions (earnings/commissions/shipping promos), commissionTransactions, promoRedemptions, promoCustomerUsage, and wallet audit reports. Preserves standalone manual cash-ins.',
  },
  {
    key: 'financial_wallet_requests',
    title: 'Borderline: Cash-In Requests, Withdrawals & Paid Featured Menu Records',
    description:
      'Manual cashInRequests, withdrawalRequests, paid featuredDishSubscriptions, featuredMenuPayments, and standalone top-up/cash-in walletTransactions. Keep unchecked if any represent real money.',
    borderline: true,
  },
  {
    key: 'reviews_ratings',
    title: 'Borderline: Store Reviews & Star Ratings',
    description:
      'Customer storeReviews documents. Keep unchecked if existing store reviews should remain visible at launch.',
    borderline: true,
  },
];

function formatPeso(value: number): string {
  return `₱${value.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AdminPreLaunchCleanupPanel({
  adminEmail,
  launchMode,
  onRequestSwitchToPreLaunch,
  onRequestSwitchToOfficialLaunch,
  onNotify,
}: AdminPreLaunchCleanupPanelProps) {
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditReport, setAuditReport] = useState<PreLaunchAuditReport | null>(null);

  const [selection, setSelection] = useState<CleanupSelectionConfig>(DEFAULT_CLEANUP_SELECTION);
  const [expandedCollections, setExpandedCollections] = useState<Record<string, boolean>>({});
  const [auditSubView, setAuditSubView] = useState<'matrix' | 'relationships' | 'wallets'>('matrix');

  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [backupExportedAt, setBackupExportedAt] = useState<string | null>(null);

  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [executing, setExecuting] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [executionResult, setExecutionResult] = useState<PreLaunchCleanupExecutionResult | null>(null);
  const [verificationResult, setVerificationResult] = useState<PreLaunchVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const normalizedEmail = adminEmail.trim().toLowerCase();
  const isBootstrappedAdminEmail = normalizedEmail === 'pajareschristopher@gmail.com';
  const isPreLaunch = launchMode === 'pre_launch';

  const walletPreviews = useMemo(() => {
    if (!auditReport) return [];
    const walletTxDocs =
      auditReport.cleanupCollections.find((c) => c.collectionName === 'walletTransactions')
        ?.documents || [];
    const withdrawalDocs =
      auditReport.cleanupCollections.find((c) => c.collectionName === 'withdrawalRequests')
        ?.documents || [];
    return computeSellerWalletReconciliation({
      sellerWallets: auditReport.preservedSnapshots.sellerWallets,
      walletTransactions: walletTxDocs,
      withdrawalRequests: withdrawalDocs,
      selection,
    });
  }, [auditReport, selection]);

  const planCounts = useMemo(() => {
    if (!auditReport) {
      return { willDeleteDocs: 0, willKeepCandidateDocs: 0, byCollection: {} as Record<string, number> };
    }
    let willDeleteDocs = 0;
    let willKeepCandidateDocs = 0;
    const byCollection: Record<string, number> = {};

    for (const col of auditReport.cleanupCollections) {
      let colDel = 0;
      for (const docItem of col.documents) {
        if (isDocSelectedForCleanup(docItem, selection)) {
          colDel += 1;
          willDeleteDocs += 1;
        } else {
          willKeepCandidateDocs += 1;
        }
      }
      byCollection[col.collectionName] = colDel;
    }
    if (selection.scopes.orders_dispatch && selection.resetReceiptCounter && auditReport.receiptCounterExists) {
      byCollection.receipt_counters = 1;
      willDeleteDocs += 1;
    }
    return { willDeleteDocs, willKeepCandidateDocs, byCollection };
  }, [auditReport, selection]);

  const standaloneWalletDocs = useMemo(() => {
    if (!auditReport) return [] as AuditedDocumentSummary[];
    const txCol = auditReport.cleanupCollections.find((c) => c.collectionName === 'walletTransactions');
    return (txCol?.documents || []).filter((d) => d.isStandaloneFinancial);
  }, [auditReport]);

  const handleRunAudit = async () => {
    if (auditLoading) return;
    setAuditLoading(true);
    setAuditError(null);
    setExecutionResult(null);
    setVerificationResult(null);
    setBackupDownloaded(false);
    setBackupExportedAt(null);
    setConfirmPhrase('');
    try {
      const report = await runPreLaunchDatabaseAudit(adminEmail);
      setAuditReport(report);
      onNotify('Pre-launch database audit completed (read-only).');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuditError(msg);
      onNotify('Audit failed. Check admin permissions and try again.');
    } finally {
      setAuditLoading(false);
    }
  };

  const handleToggleScope = (key: CleanupScopeKey) => {
    setBackupDownloaded(false);
    setSelection((prev) => {
      const nextVal = !prev.scopes[key];
      return {
        ...prev,
        scopes: { ...prev.scopes, [key]: nextVal },
        resetStoreRatings: key === 'reviews_ratings' ? nextVal : prev.resetStoreRatings,
      };
    });
  };

  const handleToggleExcludeDoc = (docKey: string) => {
    setBackupDownloaded(false);
    setSelection((prev) => {
      const exists = prev.excludedKeys.includes(docKey);
      return {
        ...prev,
        excludedKeys: exists
          ? prev.excludedKeys.filter((k) => k !== docKey)
          : [...prev.excludedKeys, docKey],
      };
    });
  };

  const handleDownloadBackup = () => {
    if (!auditReport) return;
    const payload = buildPreLaunchBackupPayload(auditReport, selection);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `bailen-prelaunch-backup-${stamp}.json`;
    triggerTextFileDownload(filename, JSON.stringify(payload, null, 2), 'application/json');
    setBackupDownloaded(true);
    setBackupExportedAt(new Date().toISOString());
    onNotify(`Downloaded full backup: ${filename}`);
  };

  const handleExecuteCleanup = async () => {
    if (!auditReport || executing) return;
    if (!backupDownloaded) {
      onNotify('Download the JSON backup first before executing cleanup.');
      return;
    }
    if (confirmPhrase.trim().toUpperCase() !== 'CLEAN TEST DATA') {
      onNotify('Type "CLEAN TEST DATA" exactly to approve cleanup execution.');
      return;
    }
    setExecuting(true);
    setAuditError(null);
    setProgressText('Starting approved pre-launch cleanup...');
    try {
      const execRes = await executePreLaunchCleanup({
        audit: auditReport,
        selection,
        adminEmail,
        backupDownloaded,
        onProgress: (label) => setProgressText(label),
      });
      setExecutionResult(execRes);
      setProgressText('Running 10-point post-cleanup verification...');
      setVerifying(true);
      const { afterAudit, verification } = await verifyPreLaunchCleanupState({
        beforeAudit: auditReport,
        selection,
        adminEmail,
      });
      setVerificationResult(verification);
      setAuditReport(afterAudit);
      onNotify(
        `Cleanup complete: ${execRes.totalDeletedFirestoreDocs} test documents removed. Verification ${verification.allPassed ? 'PASSED' : 'completed with warnings'}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuditError(msg);
      onNotify('Pre-launch cleanup stopped due to an error.');
    } finally {
      setExecuting(false);
      setVerifying(false);
      setProgressText('');
    }
  };

  const handleReVerifyOnly = async () => {
    if (!auditReport || verifying) return;
    setVerifying(true);
    setAuditError(null);
    try {
      const { afterAudit, verification } = await verifyPreLaunchCleanupState({
        beforeAudit: auditReport,
        selection,
        adminEmail,
      });
      setVerificationResult(verification);
      setAuditReport(afterAudit);
      onNotify('Post-cleanup verification refreshed.');
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleDownloadMarkdownReport = () => {
    if (!auditReport || !executionResult || !verificationResult) return;
    const md = buildPreLaunchMarkdownReport({
      beforeAudit: auditReport,
      selection,
      execution: executionResult,
      verification: verificationResult,
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    triggerTextFileDownload(`bailen-cleanup-report-${stamp}.md`, md, 'text/markdown');
    onNotify('Downloaded Pre-Launch Cleanup Report (.md).');
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-[#141416] text-white border border-zinc-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider">
              <Database className="w-4 h-4" />
              <span>Pre-Launch Safety-First Console</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              Pre-Launch Database Audit, Backup &amp; Cleanup
            </h1>
            <p className="text-xs sm:text-sm text-zinc-300 max-w-3xl">
              Safely removes verified testing orders, deliveries, GPS tracking points, notifications, chats, and test-order transactions while strictly preserving all accounts, stores, menus, areas, settings, and verified KYC data.
            </p>
          </div>

          <button
            type="button"
            disabled={auditLoading || executing}
            onClick={handleRunAudit}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
          >
            {auditLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>{auditLoading ? 'Scanning Database...' : auditReport ? 'Re-Scan Database' : '1. Run Read-Only Audit'}</span>
          </button>
        </div>

        {/* Security Gate Status Strip */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-zinc-800">
          <div
            className={`rounded-xl px-4 py-3 border text-xs flex items-start gap-2.5 ${
              isBootstrappedAdminEmail
                ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200'
                : 'bg-red-950/40 border-red-700/50 text-red-200'
            }`}
          >
            {isBootstrappedAdminEmail ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-bold">
                Admin Identity: {adminEmail || 'Not signed in'}
              </p>
              <p className="text-[11px] opacity-85 mt-0.5">
                {isBootstrappedAdminEmail
                  ? 'Verified bootstrapped super-admin authorized by Firestore cleanup rules.'
                  : 'Cleanup rules restrict destructive deletion strictly to pajareschristopher@gmail.com.'}
              </p>
            </div>
          </div>

          <div
            className={`rounded-xl px-4 py-3 border text-xs flex items-start justify-between gap-2.5 ${
              isPreLaunch
                ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200'
                : 'bg-amber-950/40 border-amber-600/60 text-amber-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isPreLaunch ? (
                <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-bold">
                  Launch Gate: {isPreLaunch ? 'Pre-Launch Mode (Cleanup Unlocked)' : 'Official Launch Mode (Cleanup Locked)'}
                </p>
                <p className="text-[11px] opacity-85 mt-0.5">
                  {isPreLaunch
                    ? 'Firestore delete rules are active only while Pre-Launch Mode is selected.'
                    : 'Switch to Pre-Launch Mode before running Step 4 Cleanup Execution.'}
                </p>
              </div>
            </div>
            {!isPreLaunch && (
              <button
                type="button"
                onClick={onRequestSwitchToPreLaunch}
                className="px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 font-bold text-[11px] whitespace-nowrap shrink-0 hover:bg-amber-400"
              >
                Switch to Pre-Launch
              </button>
            )}
          </div>
        </div>
      </section>

      {auditError && (
        <div className="bg-red-50 border border-red-200 text-red-900 rounded-2xl p-4 text-xs sm:text-sm flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Operation Error</p>
            <p className="font-mono text-xs break-all">{auditError}</p>
          </div>
        </div>
      )}

      {/* Initial Empty Call-to-Action */}
      {!auditReport && !auditLoading && (
        <section className="bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-3">
          <Database className="w-10 h-10 text-zinc-400 mx-auto" />
          <h2 className="font-display text-lg font-bold text-zinc-900">
            No Audit Loaded Yet
          </h2>
          <p className="text-xs sm:text-sm text-zinc-600 max-w-xl mx-auto">
            Click <strong>1. Run Read-Only Audit</strong> above to inspect every Firestore collection, map order-to-dispatch/wallet relationships, and generate a Delete vs Preserve preview without altering any data.
          </p>
        </section>
      )}

      {/* Audit Results & Cleanup Workflow */}
      {auditReport && (
        <>
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <SummaryTile
              label="Test Records Scanned"
              value={String(auditReport.totalCleanupCandidateDocs)}
              tone="amber"
            />
            <SummaryTile
              label="Selected To Delete"
              value={String(planCounts.willDeleteDocs)}
              tone="crimson"
            />
            <SummaryTile
              label="Strictly Preserved Docs"
              value={String(auditReport.totalPreservedDocs)}
              tone="emerald"
            />
            <SummaryTile
              label="RTDB Live Nodes"
              value={String(
                auditReport.rtdbTracking.liveTrackingKeys.length +
                  auditReport.rtdbTracking.trackingAccessKeys.length
              )}
              tone="default"
            />
            <SummaryTile
              label="Stale Rider Locks"
              value={String(auditReport.relationships.staleRidersWithActiveDispatch.length)}
              tone="default"
            />
          </div>

          {/* Step 1 & 2: Inspect Audit & Relationships */}
          <section className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-zinc-900">
                  Step 1 &amp; 2: Audit Report, Relationships &amp; Wallet Safety Preview
                </h2>
                <p className="text-xs text-zinc-500">
                  Scanned at {new Date(auditReport.auditedAtIso).toLocaleString()} • Receipt Counter Sequence: {auditReport.receiptCounterSequence}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAuditSubView('matrix')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    auditSubView === 'matrix'
                      ? 'bg-[#991B1B] text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  Delete vs Preserve ({auditReport.cleanupCollections.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAuditSubView('relationships')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    auditSubView === 'relationships'
                      ? 'bg-[#991B1B] text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Relationships ({auditReport.relationships.orderNodes.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAuditSubView('wallets')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    auditSubView === 'wallets'
                      ? 'bg-[#991B1B] text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Wallets ({walletPreviews.length})</span>
                </button>
              </div>
            </div>

            {auditSubView === 'matrix' && (
              <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left: Cleanup Candidates */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-red-800 flex items-center gap-2">
                      <Trash2 className="w-4 h-4" />
                      <span>Collections Evaluated For Cleanup</span>
                    </h3>
                    <span className="text-[11px] font-semibold text-zinc-500">
                      Click any collection to inspect or exclude records
                    </span>
                  </div>

                  <div className="border border-zinc-200 rounded-xl divide-y divide-zinc-100 max-h-[540px] overflow-y-auto">
                    {auditReport.cleanupCollections.map((col) => {
                      const delCount = planCounts.byCollection[col.collectionName] || 0;
                      const isExpanded = !!expandedCollections[col.collectionName];
                      return (
                        <div key={col.collectionName} className="text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCollections((prev) => ({
                                ...prev,
                                [col.collectionName]: !prev[col.collectionName],
                              }))
                            }
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-zinc-50 text-left"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <p className="font-semibold text-zinc-900 truncate">{col.label}</p>
                                <p className="text-[11px] font-mono text-zinc-500 truncate">
                                  {col.collectionName}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono-num">
                              <span className="text-zinc-600">Total: {col.totalCount}</span>
                              <span
                                className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${
                                  delCount > 0
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {delCount > 0 ? `Delete ${delCount}` : 'Keep All'}
                              </span>
                            </div>
                          </button>

                          {isExpanded && col.documents.length > 0 && (
                            <div className="bg-zinc-50 px-4 py-2 border-t border-zinc-100 space-y-1.5 max-h-64 overflow-y-auto">
                              {col.documents.slice(0, 100).map((docItem) => {
                                const selected = isDocSelectedForCleanup(docItem, selection);
                                const excluded = selection.excludedKeys.includes(docItem.key);
                                return (
                                  <div
                                    key={docItem.key}
                                    className="flex items-center justify-between gap-2 bg-white border border-zinc-200 rounded-lg px-3 py-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-semibold text-zinc-900 truncate">
                                        {docItem.title}
                                        {docItem.isStandaloneFinancial && (
                                          <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                                            Standalone Cash-In/Wallet
                                          </span>
                                        )}
                                      </p>
                                      <p className="text-[11px] text-zinc-500 truncate">
                                        {docItem.subtitle} • {docItem.docId}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleExcludeDoc(docItem.key)}
                                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold shrink-0 ${
                                        excluded || !selected
                                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                          : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                      }`}
                                    >
                                      {excluded
                                        ? 'Excluded (Preserved)'
                                        : selected
                                          ? 'Will Delete — Click to Keep'
                                          : 'Preserved'}
                                    </button>
                                  </div>
                                );
                              })}
                              {col.documents.length > 100 && (
                                <p className="text-[11px] text-zinc-500 text-center py-1">
                                  Showing first 100 of {col.documents.length} records (full dataset included in JSON backup).
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right: Strictly Preserved Collections */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-emerald-800 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Strictly Preserved Production Data</span>
                    </h3>
                    <span className="text-[11px] font-semibold text-emerald-700">
                      Read-Only • Never Deleted
                    </span>
                  </div>

                  <div className="border border-emerald-200 bg-emerald-50/30 rounded-xl divide-y divide-emerald-100 max-h-[540px] overflow-y-auto">
                    {auditReport.preservedCollections.map((col) => (
                      <div
                        key={col.collectionName}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-zinc-900 truncate">{col.label}</p>
                          <p className="text-[11px] text-zinc-500 truncate">
                            <span className="font-mono">{col.collectionName}</span> — {col.note}
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-900 font-mono-num font-bold shrink-0">
                          {col.totalCount} kept
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {auditSubView === 'relationships' && (
              <div className="p-6 space-y-5">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                    <p className="text-zinc-500">Orphaned Dispatches</p>
                    <p className="text-lg font-bold font-mono-num text-zinc-900">
                      {auditReport.relationships.orphanedCounts.dispatchesWithoutOrder}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                    <p className="text-zinc-500">Orphaned Receipts / COD</p>
                    <p className="text-lg font-bold font-mono-num text-zinc-900">
                      {auditReport.relationships.orphanedCounts.receiptsWithoutOrder} /{' '}
                      {auditReport.relationships.orphanedCounts.codCollectionsWithoutOrder}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                    <p className="text-zinc-500">Orphaned Wallet/Comm Tx</p>
                    <p className="text-lg font-bold font-mono-num text-zinc-900">
                      {auditReport.relationships.orphanedCounts.walletTxLinkedToMissingOrder} /{' '}
                      {auditReport.relationships.orphanedCounts.commissionTxWithoutOrder}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                    <p className="text-zinc-500">Stale Rider Active Locks</p>
                    <p className="text-lg font-bold font-mono-num text-amber-700">
                      {auditReport.relationships.staleRidersWithActiveDispatch.length}
                    </p>
                  </div>
                </div>

                {auditReport.relationships.staleRidersWithActiveDispatch.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                    <p className="font-bold text-amber-900">
                      Riders with activeDispatchId to clear (profiles preserved):
                    </p>
                    <ul className="list-disc pl-4 text-amber-800">
                      {auditReport.relationships.staleRidersWithActiveDispatch.map((r) => (
                        <li key={r.riderId}>
                          {r.fullName} ({r.riderId}) → activeDispatchId: {r.activeDispatchId}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="overflow-x-auto border border-zinc-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Order</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3 font-semibold">Store / Customer</th>
                        <th className="py-2.5 px-3 font-semibold">Linked Dispatch / COD / Fees</th>
                        <th className="py-2.5 px-3 font-semibold">Linked Wallet / Comm / Promo</th>
                        <th className="py-2.5 px-3 font-semibold">Notif / Chat / GPS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {auditReport.relationships.orderNodes.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-zinc-500">
                            No orders remaining in database.
                          </td>
                        </tr>
                      ) : (
                        auditReport.relationships.orderNodes.slice(0, 60).map((n) => (
                          <tr key={n.orderId}>
                            <td className="py-2.5 px-3 font-mono-num font-bold text-zinc-900">
                              {n.orderNumber}
                              <div className="text-[10px] font-normal text-zinc-500">{formatPeso(n.totalAmount)}</div>
                            </td>
                            <td className="py-2.5 px-3">{n.status}</td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-zinc-800">{n.storeName}</div>
                              <div className="text-[11px] text-zinc-500">{n.customerName}</div>
                            </td>
                            <td className="py-2.5 px-3 font-mono-num text-zinc-700">
                              D:{n.linkedDispatches.length} • Ev:{n.linkedDispatchEvents.length} • R:{n.linkedReceipts.length} • COD:{n.linkedCodCollections.length} • Fee:{n.linkedRiderFeeTx.length}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num text-zinc-700">
                              W:{n.linkedWalletTx.length} • C:{n.linkedCommissionTx.length} • P:{n.linkedPromoRedemptions.length}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num text-zinc-700">
                              N:{n.linkedNotifications.length} • M:{n.linkedMessages.length} • GPS:{n.linkedLiveTracking ? 'Yes' : 'No'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {auditSubView === 'wallets' && (
              <div className="p-6 space-y-4">
                {standaloneWalletDocs.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                    <p className="font-bold text-amber-900">
                      Detected {standaloneWalletDocs.length} Standalone Wallet Transactions (Cash-In / Top-Up / Withdrawal / Admin Adjustments)
                    </p>
                    <p className="text-amber-800">
                      By default, standalone cash-ins &amp; top-ups are PRESERVED unless you explicitly enable the borderline cash-in/withdrawal cleanup option below.
                    </p>
                  </div>
                )}

                <div className="overflow-x-auto border border-zinc-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Store / Seller</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Current Available</th>
                        <th className="py-2.5 px-3 font-semibold text-right">After (Recalc)</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Current Top-Up</th>
                        <th className="py-2.5 px-3 font-semibold text-right">After Top-Up</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Tx Kept / Deleted</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {walletPreviews.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-zinc-500">
                            No sellerWallets documents found.
                          </td>
                        </tr>
                      ) : (
                        walletPreviews.map((w) => (
                          <tr key={w.sellerUid}>
                            <td className="py-2.5 px-3">
                              <p className="font-semibold text-zinc-900">{w.storeName}</p>
                              <p className="text-[11px] text-zinc-500">{w.sellerName}</p>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num">
                              {formatPeso(w.before.availableBalance)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700">
                              {selection.walletStrategy === 'preserve_balances'
                                ? formatPeso(w.before.availableBalance)
                                : formatPeso(w.afterRecalculated.availableBalance)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num">
                              {formatPeso(w.before.topUpBalance)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700">
                              {selection.walletStrategy === 'preserve_balances'
                                ? formatPeso(w.before.topUpBalance)
                                : formatPeso(w.afterRecalculated.topUpBalance)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num">
                              <span className="text-emerald-700 font-bold">{w.preservedTxCount}</span> /{' '}
                              <span className="text-red-700 font-bold">{w.deletedTxCount}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Step 2B: Scope & Financial Strategy Configuration */}
          <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Configure Cleanup Plan &amp; Borderline Scopes
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Any changes require re-downloading the JSON backup before execution.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {SCOPE_META.map((item) => {
                const checked = selection.scopes[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${
                      item.borderline
                        ? checked
                          ? 'bg-amber-50 border-amber-400'
                          : 'bg-zinc-50 border-zinc-200'
                        : checked
                          ? 'bg-red-50/50 border-red-300'
                          : 'bg-zinc-50 border-zinc-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleScope(item.key)}
                      className="mt-0.5 w-4 h-4 accent-[#991B1B]"
                    />
                    <div className="space-y-1 text-xs">
                      <p className="font-bold text-zinc-900 flex items-center gap-2">
                        <span>{item.title}</span>
                      </p>
                      <p className="text-zinc-600 leading-relaxed">{item.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Seller Wallet Strategy & Reset Toggles */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-zinc-100">
              <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2.5 text-xs">
                <p className="font-bold text-zinc-900">Seller Wallet Balance Protection</p>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="walletStrategy"
                    checked={selection.walletStrategy === 'recalculate_from_preserved_transactions'}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({
                        ...p,
                        walletStrategy: 'recalculate_from_preserved_transactions',
                      }));
                    }}
                    className="mt-0.5 accent-[#991B1B]"
                  />
                  <span>
                    <strong>Recalculate strictly from preserved ledger (Recommended):</strong> Removes only earnings/commissions from deleted test orders while preserving standalone cash-ins/top-ups you chose to keep.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="walletStrategy"
                    checked={selection.walletStrategy === 'preserve_balances'}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({ ...p, walletStrategy: 'preserve_balances' }));
                    }}
                    className="mt-0.5 accent-[#991B1B]"
                  />
                  <span>
                    <strong>Leave all seller wallet balances untouched:</strong> Does not modify any field on existing <code className="font-mono">sellerWallets</code> documents.
                  </span>
                </label>
              </div>

              <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2 text-xs">
                <p className="font-bold text-zinc-900">Safe Counter &amp; Lock Resets</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selection.clearRiderActiveDispatch}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({
                        ...p,
                        clearRiderActiveDispatch: !p.clearRiderActiveDispatch,
                      }));
                    }}
                    className="accent-[#991B1B]"
                  />
                  <span>Clear stale rider <code className="font-mono">activeDispatchId</code> locks (keep rider accounts)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selection.resetReceiptCounter}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({ ...p, resetReceiptCounter: !p.resetReceiptCounter }));
                    }}
                    className="accent-[#991B1B]"
                  />
                  <span>Reset receipt sequence counter so first launch order is #000001</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selection.resetPromoCounters}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({ ...p, resetPromoCounters: !p.resetPromoCounters }));
                    }}
                    className="accent-[#991B1B]"
                  />
                  <span>Reset promo code usage counts to 0 (keep promo configs)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selection.clearRtdbTracking}
                    onChange={() => {
                      setBackupDownloaded(false);
                      setSelection((p) => ({ ...p, clearRtdbTracking: !p.clearRtdbTracking }));
                    }}
                    className="accent-[#991B1B]"
                  />
                  <span>Clear Realtime Database <code className="font-mono">liveTracking</code> &amp; <code className="font-mono">trackingAccess</code></span>
                </label>
                {selection.scopes.reviews_ratings && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selection.resetStoreRatings}
                      onChange={() => {
                        setBackupDownloaded(false);
                        setSelection((p) => ({ ...p, resetStoreRatings: !p.resetStoreRatings }));
                      }}
                      className="accent-[#991B1B]"
                    />
                    <span>Reset store rating averages &amp; counts to 0 (stores kept)</span>
                  </label>
                )}
              </div>
            </div>
          </section>

          {/* Step 3 & Step 4: Backup & Execute Cleanup */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Step 3 */}
            <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-zinc-900">
                  Step 3: Export Complete JSON Backup
                </h2>
                {backupDownloaded && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Saved</span>
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-zinc-600">
                Safety rule: Cleanup cannot run until you export a full timestamped JSON backup containing all scanned collections, relationship mappings, RTDB live tracking nodes, and wallet/rider/store snapshots.
              </p>
              <button
                type="button"
                disabled={executing}
                onClick={handleDownloadBackup}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#141416] hover:bg-zinc-800 text-amber-300 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download Full Pre-Launch JSON Backup</span>
              </button>
              {backupExportedAt && (
                <p className="text-[11px] text-emerald-700 font-medium">
                  Last exported at {new Date(backupExportedAt).toLocaleTimeString()}
                </p>
              )}
            </section>

            {/* Step 4 */}
            <section className="bg-white border border-red-200 rounded-2xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-red-900">
                Step 4: Approve &amp; Execute Cleanup
              </h2>
              <p className="text-xs sm:text-sm text-zinc-600">
                Ready to remove <strong>{planCounts.willDeleteDocs}</strong> verified test documents (keeping{' '}
                <strong>{auditReport.totalPreservedDocs + planCounts.willKeepCandidateDocs}</strong> preserved records). Type{' '}
                <code className="font-mono font-bold bg-zinc-100 px-1.5 py-0.5 rounded text-zinc-900">
                  CLEAN TEST DATA
                </code>{' '}
                below to authorize execution.
              </p>

              <input
                type="text"
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder="Type CLEAN TEST DATA"
                disabled={!backupDownloaded || executing || !isPreLaunch || !isBootstrappedAdminEmail}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#991B1B] disabled:bg-zinc-100"
              />

              <button
                type="button"
                disabled={
                  !backupDownloaded ||
                  executing ||
                  !isPreLaunch ||
                  !isBootstrappedAdminEmail ||
                  confirmPhrase.trim().toUpperCase() !== 'CLEAN TEST DATA' ||
                  planCounts.willDeleteDocs === 0
                }
                onClick={handleExecuteCleanup}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                {executing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>
                  {executing
                    ? progressText || 'Cleaning Database...'
                    : `Execute Approved Cleanup (${planCounts.willDeleteDocs} docs)`}
                </span>
              </button>
            </section>
          </div>

          {/* Step 5: 10-Point Verification & Final Cleanup Report */}
          {(executionResult || verificationResult) && (
            <section className="bg-white border border-emerald-300 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-zinc-900 flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <span>Step 5: 10-Point Post-Cleanup Verification &amp; Report</span>
                  </h2>
                  {executionResult && (
                    <p className="text-xs text-zinc-600 mt-0.5">
                      Deleted {executionResult.totalDeletedFirestoreDocs} Firestore test records • Cleared{' '}
                      {executionResult.ridersClearedCount} rider locks • Updated {executionResult.walletsUpdatedCount}{' '}
                      wallets
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={handleReVerifyOnly}
                    className="px-3.5 py-2 rounded-xl border border-zinc-300 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-1.5"
                  >
                    {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    <span>Re-Verify</span>
                  </button>
                  {executionResult && verificationResult && (
                    <button
                      type="button"
                      onClick={handleDownloadMarkdownReport}
                      className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Download Report (.md)</span>
                    </button>
                  )}
                </div>
              </div>

              {verificationResult && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  {verificationResult.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                        chk.passed
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-300 text-amber-950'
                      }`}
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="font-bold">{chk.label}</p>
                        <p className="text-[11px] opacity-80 font-mono-num">{chk.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {verificationResult?.allPassed && isPreLaunch && (
                <div className="p-4 rounded-xl bg-[#141416] text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="text-xs">
                    <p className="font-bold text-amber-300">
                      All 10 Launch Readiness Checks Passed!
                    </p>
                    <p className="text-zinc-300 mt-0.5">
                      When you are ready to open Bailen Food Hub to customers, switch back to Official Launch Mode to enable ordering and re-lock database deletions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onRequestSwitchToOfficialLaunch}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Switch to Official Launch Mode</span>
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function SummaryTile({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'emerald' | 'amber' | 'crimson';
}) {
  const colorClass =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
        ? 'text-amber-700'
        : tone === 'crimson'
          ? 'text-[#991B1B]'
          : 'text-zinc-900';
  return (
    <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-1">
      <p className="text-xs text-zinc-500 truncate">{label}</p>
      <p className={`text-xl font-bold font-mono-num tabular-nums ${colorClass}`}>{value}</p>
    </div>
  );
}
