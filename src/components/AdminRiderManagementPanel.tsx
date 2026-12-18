import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgePercent,
  Banknote,
  BarChart3,
  Bell,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  History,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import { formatDateTime, formatPHP, ORDER_STATUS_META } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  adminReconcileCodCollection,
  adminReviewRiderApplication,
  adminUpdateRiderStatusInFirestore,
  generateUniqueRiderId,
  provisionOrUpdateRiderAccount,
  sendRiderInstructionBroadcast,
  sendRiderPasswordReset,
  subscribeToAllRiderApplicationsAdmin,
} from '../lib/riderService';
import { isSafeImageUrl } from '../lib/messaging';
import { useAuth } from '../context/AuthContext';
import {
  subscribeToAllDeliveryFeeTransactions,
  subscribeToRiderCommissionSettings,
} from '../lib/riderCommissionService';
import { AdminRiderDeliveryFeePanel } from './AdminRiderDeliveryFeePanel';
import {
  FIELD_LIMITS,
  type Order,
  type Rider,
  type RiderApplication,
  type RiderCodCollection,
  type RiderCommissionSetting,
  type RiderDeliveryFeeTransaction,
} from '../types';

interface AdminRiderManagementPanelProps {
  riders: Rider[];
  orders: Order[];
  codCollections: RiderCodCollection[];
  adminUid: string;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onRefreshAdmin: () => Promise<void>;
}

function generateStrongTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const pick = (s: string) => s[Math.floor(Math.random() * s.length)];
  return `BH-${pick(upper)}${pick(upper)}${pick(digits)}${pick(digits)}${pick(lower)}${pick(lower)}${pick(digits)}!`;
}

export function AdminRiderManagementPanel({
  riders,
  orders,
  codCollections,
  adminUid,
  onNotify,
  onRefreshAdmin,
}: AdminRiderManagementPanelProps) {
  const [editingRider, setEditingRider] = useState<Rider | null>(null);
  const [riderForm, setRiderForm] = useState({
    riderId: '',
    fullName: '',
    email: '',
    phone: '',
    temporaryPassword: '',
    vehicleType: 'Motorcycle',
    plateNumber: '',
    profileImage: '',
    isActive: true,
    isAvailable: true,
  });
  const [showTempPass, setShowTempPass] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastProvisionedNotice, setLastProvisionedNotice] = useState<{
    riderId: string;
    fullName: string;
    email: string;
    authCreated: boolean;
    authAlreadyExisted: boolean;
  } | null>(null);

  // Rider delivery history & stats modal
  const [inspectRider, setInspectRider] = useState<Rider | null>(null);

  // Rider instruction/announcement composer
  const [msgTarget, setMsgTarget] = useState<string>('all_active');
  const [msgTitle, setMsgTitle] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  // COD reconciliation filter & note modal
  const [codFilter, setCodFilter] = useState<'all' | 'pending_verification' | 'verified' | 'discrepancy'>('all');
  const [reconcileTarget, setReconcileTarget] = useState<RiderCodCollection | null>(null);
  const [reconcileStatus, setReconcileStatus] = useState<'verified' | 'discrepancy'>('verified');
  const [reconcileNote, setReconcileNote] = useState('');

  const { isPreLaunchMode } = useAuth();

  // Sub-section navigation inside the Riders section
  const [activeSubTab, setActiveSubTab] = useState<
    'fleet' | 'applications' | 'fee_reports' | 'commission_settings'
  >('fleet');
  const [riderApplications, setRiderApplications] = useState<RiderApplication[]>([]);
  const [riderAppFilter, setRiderAppFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [approveIdByApp, setApproveIdByApp] = useState<Record<string, string>>({});
  const [rejectAppTarget, setRejectAppTarget] = useState<RiderApplication | null>(null);
  const [rejectAppReason, setRejectAppReason] = useState('');
  const [commissionSettings, setCommissionSettings] = useState<
    Record<string, RiderCommissionSetting>
  >({});
  const [deliveryFeeTransactions, setDeliveryFeeTransactions] = useState<
    RiderDeliveryFeeTransaction[]
  >([]);

  useEffect(() => {
    const unsubApps = subscribeToAllRiderApplicationsAdmin((list) => {
      setRiderApplications(list);
    });
    const unsubSettings = subscribeToRiderCommissionSettings((map) => {
      setCommissionSettings(map);
    });
    const unsubTransactions = subscribeToAllDeliveryFeeTransactions((list) => {
      setDeliveryFeeTransactions(list);
    });
    return () => {
      unsubApps();
      unsubSettings();
      unsubTransactions();
    };
  }, []);

  const pendingRiderAppsCount = useMemo(
    () => riderApplications.filter((a) => a.status === 'PENDING').length,
    [riderApplications]
  );

  const filteredRiderApps = useMemo(() => {
    if (riderAppFilter === 'ALL') return riderApplications;
    return riderApplications.filter((a) => a.status === riderAppFilter);
  }, [riderApplications, riderAppFilter]);

  const suggestedRiderId = useMemo(() => generateUniqueRiderId(riders), [riders]);
  const activeRiders = useMemo(() => riders.filter((r) => r.isActive), [riders]);
  const onlineActiveRiders = useMemo(
    () => activeRiders.filter((r) => r.isAvailable),
    [activeRiders]
  );

  const riderStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        activeCount: number;
        completedCount: number;
        cancelledCount: number;
        openIssuesCount: number;
        totalCodCollected: number;
        uncollectedCod: number;
      }
    >();
    for (const r of riders) {
      const rOrders = orders.filter(
        (o) => (o.assignedRiderId || o.riderId) === r.id
      );
      const activeCount = rOrders.filter(
        (o) =>
          o.status === 'ready_for_delivery' ||
          o.status === 'rider_assigned' ||
          o.status === 'out_for_delivery'
      ).length;
      const completedCount = rOrders.filter((o) => o.status === 'delivered').length;
      const cancelledCount = rOrders.filter((o) => o.status === 'cancelled').length;
      const openIssuesCount = rOrders.filter(
        (o) => Boolean(o.deliveryIssueReason) && o.deliveryIssueResolved === false
      ).length;
      const totalCodCollected = rOrders
        .filter((o) => o.paymentStatus === 'collected')
        .reduce((s, o) => s + Number(o.codCollectedAmount ?? o.totalAmount ?? 0), 0);
      const uncollectedCod = rOrders
        .filter((o) => o.status === 'delivered' && o.paymentStatus === 'pending_collection')
        .reduce((s, o) => s + Number(o.totalAmount || 0), 0);
      map.set(r.id, {
        activeCount,
        completedCount,
        cancelledCount,
        openIssuesCount,
        totalCodCollected,
        uncollectedCod,
      });
    }
    return map;
  }, [riders, orders]);

  const filteredCodCollections = useMemo(() => {
    if (codFilter === 'all') return codCollections;
    return codCollections.filter((c) => c.reconciliationStatus === codFilter);
  }, [codCollections, codFilter]);

  const codSummary = useMemo(() => {
    const pending = codCollections.filter((c) => c.reconciliationStatus === 'pending_verification');
    const verified = codCollections.filter((c) => c.reconciliationStatus === 'verified');
    const discrepancy = codCollections.filter((c) => c.reconciliationStatus === 'discrepancy');
    return {
      pendingCount: pending.length,
      pendingAmount: pending.reduce((s, c) => s + Number(c.collectedAmount || 0), 0),
      verifiedAmount: verified.reduce((s, c) => s + Number(c.collectedAmount || 0), 0),
      discrepancyCount: discrepancy.length,
    };
  }, [codCollections]);

  const resetForm = () => {
    setEditingRider(null);
    setRiderForm({
      riderId: '',
      fullName: '',
      email: '',
      phone: '',
      temporaryPassword: '',
      vehicleType: 'Motorcycle',
      plateNumber: '',
      profileImage: '',
      isActive: true,
      isAvailable: true,
    });
  };

  const handleSaveRider = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedRiderId = (riderForm.riderId || suggestedRiderId).trim().toUpperCase();
    const duplicateCode = riders.find(
      (r) =>
        (r.riderId || '').toUpperCase() === resolvedRiderId &&
        r.id !== editingRider?.id
    );
    if (duplicateCode) {
      onNotify(`Rider ID ${resolvedRiderId} is already assigned to ${duplicateCode.fullName}.`, 'error');
      return;
    }

    if (!editingRider && riderForm.temporaryPassword.length < 8) {
      onNotify('Temporary password must be at least 8 characters for a new rider account.', 'error');
      return;
    }

    setBusyId(editingRider ? editingRider.id : 'new_rider');
    try {
      const result = await provisionOrUpdateRiderAccount({
        riderId: resolvedRiderId,
        fullName: riderForm.fullName,
        email: riderForm.email,
        phone: riderForm.phone,
        vehicleType: riderForm.vehicleType,
        plateNumber: riderForm.plateNumber,
        profileImage: riderForm.profileImage,
        temporaryPassword: editingRider ? undefined : riderForm.temporaryPassword,
        isActive: riderForm.isActive,
        isAvailable: riderForm.isAvailable,
        isEditing: Boolean(editingRider),
        existingDocId: editingRider?.id,
        existingUid: editingRider?.uid || editingRider?.authUid,
      });

      if (editingRider) {
        onNotify(`Updated rider profile for ${result.rider.fullName} (${result.rider.riderId}).`);
      } else {
        setLastProvisionedNotice({
          riderId: result.rider.riderId || resolvedRiderId,
          fullName: result.rider.fullName,
          email: result.rider.email,
          authCreated: result.authCreated,
          authAlreadyExisted: result.authAlreadyExisted,
        });
        onNotify(
          result.authCreated
            ? `Created individual rider account ${result.rider.fullName} (${result.rider.riderId}).`
            : `Linked rider profile ${result.rider.fullName} (${result.rider.riderId}). Existing Firebase Auth login retained.`
        );
      }

      resetForm();
      void onRefreshAdmin();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (rider: Rider) => {
    setBusyId(rider.id);
    try {
      const nextActive = !rider.isActive;
      await adminUpdateRiderStatusInFirestore(rider, {
        isActive: nextActive,
        isAvailable: nextActive ? rider.isAvailable : false,
      });
      onNotify(
        nextActive
          ? `Activated rider ${rider.fullName} (${rider.riderId || rider.id}).`
          : `Deactivated rider ${rider.fullName}. Portal access and new assignments are immediately blocked.`
      );
      void onRefreshAdmin();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetRiderPassword = async (rider: Rider) => {
    setBusyId(`reset_${rider.id}`);
    try {
      await sendRiderPasswordReset(rider.email);
      onNotify(`Password reset email sent securely to ${rider.email}.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendRiderInstruction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgTitle.trim() || !msgBody.trim()) {
      onNotify('Enter both a subject and message for riders.', 'error');
      return;
    }
    const targetList =
      msgTarget === 'all_active'
        ? activeRiders
        : riders.filter((r) => r.id === msgTarget);
    if (targetList.length === 0) {
      onNotify('No target active riders found.', 'error');
      return;
    }

    setSendingMsg(true);
    try {
      const count = await sendRiderInstructionBroadcast({
        riders: targetList,
        title: msgTitle.trim(),
        message: msgBody.trim(),
      });
      onNotify(`Dispatch instruction delivered to ${count} rider${count > 1 ? 's' : ''}.`);
      setMsgTitle('');
      setMsgBody('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleConfirmReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileTarget) return;
    if (isPreLaunchMode) {
      onNotify(
        'COD reconciliation is disabled during Pre-Launch Mode. Switch to Official Launch Mode to process COD transactions.',
        'error'
      );
      return;
    }
    setBusyId(`cod_${reconcileTarget.collectionId}`);
    try {
      await adminReconcileCodCollection({
        collection: reconcileTarget,
        reconciliationStatus: reconcileStatus,
        reconciliationNote: reconcileNote,
        adminUid,
      });
      onNotify(
        `COD record for ${reconcileTarget.orderNumber} marked as ${reconcileStatus.toUpperCase()}.`
      );
      setReconcileTarget(null);
      setReconcileNote('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveRiderApplication = async (app: RiderApplication) => {
    setBusyId(`app_${app.applicationId}`);
    try {
      const customCode = (approveIdByApp[app.applicationId] || suggestedRiderId)
        .trim()
        .toUpperCase();
      const { rider } = await adminReviewRiderApplication({
        application: app,
        decision: 'APPROVED',
        adminUid,
        assignedRiderId: customCode,
        existingRiders: riders,
      });
      onNotify(
        `Approved rider ${app.fullName} (${rider?.riderId || customCode}). They can now access the Rider Portal.`
      );
      void onRefreshAdmin();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRejectRiderApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectAppTarget) return;
    setBusyId(`app_${rejectAppTarget.applicationId}`);
    try {
      await adminReviewRiderApplication({
        application: rejectAppTarget,
        decision: 'REJECTED',
        adminUid,
        rejectionReason: rejectAppReason,
      });
      onNotify(`Rejected rider application for ${rejectAppTarget.fullName}.`);
      setRejectAppTarget(null);
      setRejectAppReason('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const riderPortalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/rider/login` : '/rider/login';

  return (
    <div className="space-y-6">
      {/* Rider Portal Quick Link & Fleet KPIs */}
      <div className="bg-[#141416] text-white rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-zinc-800">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-400">
            Dedicated Rider Portal Operations
          </p>
          <h1 className="font-display text-xl font-bold text-white">
            Individual Rider Accounts &amp; COD Reconciliation
          </h1>
          <p className="text-xs text-zinc-400">
            Share the Rider Portal sign-in link with authorized delivery riders:{' '}
            <code className="text-amber-300 font-semibold">{riderPortalUrl}</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(riderPortalUrl);
              onNotify('Copied Rider Portal login link to clipboard.');
            }}
            className="min-h-[42px] px-3.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-amber-300 flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy /rider/login Link</span>
          </button>
          <div className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs">
            <span className="text-zinc-400">Online Now: </span>
            <strong className="text-emerald-400 tabular-nums">
              {onlineActiveRiders.length} / {activeRiders.length}
            </strong>
          </div>
        </div>
      </div>

      {/* Sub-Navigation Switcher inside Riders Section */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('fleet')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors ${
            activeSubTab === 'fleet'
              ? 'bg-[#141416] text-white'
              : 'bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50'
          }`}
        >
          <Truck className="w-4 h-4" />
          <span>Fleet &amp; COD Reconciliation</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('applications')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors ${
            activeSubTab === 'applications'
              ? 'bg-[#991B1B] text-white'
              : 'bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50'
          }`}
        >
          <UserPlus className="w-4 h-4" />
          <span>Rider Applications</span>
          {pendingRiderAppsCount > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                activeSubTab === 'applications'
                  ? 'bg-white text-[#991B1B]'
                  : 'bg-[#991B1B] text-white'
              }`}
            >
              {pendingRiderAppsCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('fee_reports')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors ${
            activeSubTab === 'fee_reports'
              ? 'bg-[#991B1B] text-white'
              : 'bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>Delivery Fee Reports &amp; History</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('commission_settings')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors ${
            activeSubTab === 'commission_settings'
              ? 'bg-[#991B1B] text-white'
              : 'bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50'
          }`}
        >
          <BadgePercent className="w-4 h-4" />
          <span>Commission Settings</span>
        </button>
      </div>

      {activeSubTab === 'applications' && (
        <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-zinc-900">
                Rider Onboarding Applications
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Review rider registrations from Bailen applicants. Approving an application provisions their Rider Portal account automatically (allowed in Pre-Launch Mode).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setRiderAppFilter(statusKey)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold border ${
                    riderAppFilter === statusKey
                      ? 'bg-[#141416] text-white border-[#141416]'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  {statusKey === 'ALL'
                    ? `All (${riderApplications.length})`
                    : statusKey === 'PENDING'
                    ? `Pending (${pendingRiderAppsCount})`
                    : statusKey}
                </button>
              ))}
            </div>
          </div>

          {filteredRiderApps.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500 border border-dashed border-zinc-200 rounded-xl">
              No rider applications match this filter yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredRiderApps.map((app) => {
                const isBusy = busyId === `app_${app.applicationId}`;
                const assignedInput =
                  approveIdByApp[app.applicationId] ?? (app.assignedRiderId || suggestedRiderId);
                return (
                  <div
                    key={app.applicationId}
                    className="border border-zinc-200 rounded-2xl p-4 sm:p-5 space-y-3.5 bg-zinc-50/40"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-sm text-zinc-900 truncate">
                            {app.fullName}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                              app.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : app.status === 'REJECTED'
                                ? 'bg-red-100 text-red-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {app.status}
                          </span>
                          {app.assignedRiderId && (
                            <span className="text-[11px] font-mono font-bold text-[#991B1B]">
                              {app.assignedRiderId}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-600 mt-0.5 break-all">
                          {app.email} · {app.phone}
                        </p>
                      </div>
                      <span className="text-[11px] text-zinc-400 shrink-0">
                        {formatDateTime(app.createdAt)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-white border border-zinc-200/80 rounded-xl p-3">
                      <div>
                        <p className="text-[10px] text-zinc-400 uppercase font-semibold">Barangay</p>
                        <p className="font-semibold text-zinc-800">Brgy. {app.barangay}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-zinc-400 uppercase font-semibold">Vehicle</p>
                        <p className="font-semibold text-zinc-800">
                          {app.vehicleType} ({app.plateNumber})
                        </p>
                      </div>
                      <div className="col-span-2">
                        <p className="text-[10px] text-zinc-400 uppercase font-semibold">Address</p>
                        <p className="text-zinc-700">{app.completeAddress}</p>
                      </div>
                      {app.notes && (
                        <div className="col-span-2">
                          <p className="text-[10px] text-zinc-400 uppercase font-semibold">Notes</p>
                          <p className="text-zinc-600">{app.notes}</p>
                        </div>
                      )}
                    </div>

                    {app.driversLicenseUrl && isSafeImageUrl(app.driversLicenseUrl) && (
                      <div className="flex items-center gap-3 bg-white border border-zinc-200/80 rounded-xl p-2.5">
                        <img
                          src={app.driversLicenseUrl}
                          alt={`${app.fullName} ID or License`}
                          className="w-16 h-12 rounded-lg object-cover border border-zinc-200 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-zinc-800">
                            License / Valid ID Uploaded
                          </p>
                          <a
                            href={app.driversLicenseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-semibold text-[#991B1B] hover:underline"
                          >
                            View Full Photo
                          </a>
                        </div>
                      </div>
                    )}

                    {app.status === 'REJECTED' && app.rejectionReason && (
                      <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-900">
                        <strong>Rejection Reason:</strong> {app.rejectionReason}
                      </div>
                    )}

                    {app.status === 'PENDING' && (
                      <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={assignedInput}
                          onChange={(e) =>
                            setApproveIdByApp((prev) => ({
                              ...prev,
                              [app.applicationId]: e.target.value.toUpperCase(),
                            }))
                          }
                          maxLength={24}
                          placeholder="RDR-0001"
                          aria-label={`Assign Rider ID for ${app.fullName}`}
                          className="sm:w-32 min-h-[38px] px-3 rounded-xl border border-zinc-200 bg-white text-xs font-mono font-bold text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveRiderApplication(app)}
                          className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'Approving...' : 'Approve & Provision'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectAppTarget(app);
                            setRejectAppReason('');
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-[#991B1B] text-xs font-bold"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeSubTab === 'fee_reports' && (
        <AdminRiderDeliveryFeePanel
          mode="reports"
          riders={riders}
          orders={orders}
          codCollections={codCollections}
          commissionSettings={commissionSettings}
          transactions={deliveryFeeTransactions}
          adminUid={adminUid}
          onNotify={onNotify}
          onOpenSettingsTab={() => setActiveSubTab('commission_settings')}
        />
      )}

      {activeSubTab === 'commission_settings' && (
        <AdminRiderDeliveryFeePanel
          mode="settings"
          riders={riders}
          orders={orders}
          codCollections={codCollections}
          commissionSettings={commissionSettings}
          transactions={deliveryFeeTransactions}
          adminUid={adminUid}
          onNotify={onNotify}
        />
      )}

      {activeSubTab === 'fleet' && (
      <>
      {/* Main Grid: Account Creation Form + Registered Riders List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create / Edit Individual Rider Account */}
        <section className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-xl font-bold text-zinc-900">
              {editingRider ? `Edit Rider (${editingRider.riderId || editingRider.id})` : 'Create Individual Rider Account'}
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Creates a secure Firebase Auth login and unique Rider ID. Passwords are never stored in Firestore.
            </p>
          </div>

          {lastProvisionedNotice && !editingRider && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 space-y-1">
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>Rider Ready: {lastProvisionedNotice.riderId}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setLastProvisionedNotice(null)}
                  className="text-emerald-700 hover:text-emerald-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p>
                <strong>{lastProvisionedNotice.fullName}</strong> ({lastProvisionedNotice.email}) can now log in at{' '}
                <strong>/rider/login</strong>.
                {lastProvisionedNotice.authAlreadyExisted
                  ? ' This email already had a Firebase Auth account — use Reset Password if they need a new password.'
                  : ''}
              </p>
            </div>
          )}

          <form onSubmit={handleSaveRider} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Unique Rider ID *</span>
                <input
                  required
                  minLength={2}
                  maxLength={40}
                  placeholder={suggestedRiderId}
                  value={riderForm.riderId || (editingRider ? '' : suggestedRiderId)}
                  onChange={(e) =>
                    setRiderForm((f) => ({ ...f, riderId: e.target.value.toUpperCase() }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono uppercase focus:outline-none focus:border-[#991B1B]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Mobile Number *</span>
                <input
                  required
                  type="tel"
                  minLength={7}
                  maxLength={FIELD_LIMITS.mobileNumber}
                  placeholder="0917 555 0199"
                  value={riderForm.phone}
                  onChange={(e) => setRiderForm((f) => ({ ...f, phone: e.target.value }))}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Rider Full Name *</span>
              <input
                required
                minLength={2}
                maxLength={FIELD_LIMITS.displayName}
                placeholder="Mark Santos"
                value={riderForm.fullName}
                onChange={(e) => setRiderForm((f) => ({ ...f, fullName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Rider Login Email *</span>
              <input
                required
                type="email"
                disabled={Boolean(editingRider)}
                maxLength={FIELD_LIMITS.email}
                placeholder="rider@bailenfoodhub.com"
                value={riderForm.email}
                onChange={(e) => setRiderForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm disabled:bg-zinc-100 focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            {!editingRider && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-700">
                    Temporary Password * (min 8 chars)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRiderForm((f) => ({
                        ...f,
                        temporaryPassword: generateStrongTempPassword(),
                      }));
                      setShowTempPass(true);
                    }}
                    className="text-[11px] font-semibold text-[#991B1B] hover:underline flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Generate</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    required
                    minLength={8}
                    type={showTempPass ? 'text' : 'password'}
                    placeholder="Enter temporary password"
                    value={riderForm.temporaryPassword}
                    onChange={(e) =>
                      setRiderForm((f) => ({ ...f, temporaryPassword: e.target.value }))
                    }
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                  <button
                    type="button"
                    aria-label={showTempPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowTempPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-zinc-500 hover:text-zinc-800"
                  >
                    {showTempPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Registered directly with Firebase Authentication. Share privately with the rider; they can change it anytime via password reset.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Vehicle Type *</span>
                <input
                  required
                  minLength={2}
                  maxLength={FIELD_LIMITS.vehicleType}
                  placeholder="Motorcycle"
                  value={riderForm.vehicleType}
                  onChange={(e) => setRiderForm((f) => ({ ...f, vehicleType: e.target.value }))}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Plate Number *</span>
                <input
                  required
                  minLength={2}
                  maxLength={FIELD_LIMITS.plateNumber}
                  placeholder="ABC 1234"
                  value={riderForm.plateNumber}
                  onChange={(e) => setRiderForm((f) => ({ ...f, plateNumber: e.target.value }))}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Profile Photo URL (Optional)</span>
              <input
                type="url"
                maxLength={500}
                placeholder="https://..."
                value={riderForm.profileImage}
                onChange={(e) => setRiderForm((f) => ({ ...f, profileImage: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <div className="flex items-center gap-5 py-1">
              <label className="flex items-center gap-2 cursor-pointer text-sm text-zinc-700">
                <input
                  type="checkbox"
                  checked={riderForm.isActive}
                  onChange={(e) => setRiderForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="w-4 h-4 accent-[#991B1B]"
                />
                <span>Active Account</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-sm text-zinc-700">
                <input
                  type="checkbox"
                  checked={riderForm.isAvailable}
                  onChange={(e) => setRiderForm((f) => ({ ...f, isAvailable: e.target.checked }))}
                  className="w-4 h-4 accent-[#991B1B]"
                />
                <span>Online / Available</span>
              </label>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={Boolean(busyId)}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {busyId === 'new_rider' || busyId === editingRider?.id
                    ? 'Saving Account...'
                    : editingRider
                    ? 'Save Rider Changes'
                    : 'Create Rider Account'}
                </span>
              </button>
              {editingRider && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold text-zinc-700"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Registered Riders Roster + Dispatch Broadcast */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-zinc-900">
                Registered Riders ({riders.length})
              </h2>
              <span className="text-xs text-zinc-500">
                {onlineActiveRiders.length} online &amp; eligible for assignment
              </span>
            </div>

            {riders.length === 0 ? (
              <div className="py-10 text-center space-y-2 border border-dashed border-zinc-200 rounded-xl">
                <Truck className="w-8 h-8 text-zinc-400 mx-auto" />
                <p className="text-sm font-semibold text-zinc-900">No rider accounts created yet</p>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  Create individual rider accounts on the left so each rider gets a unique Rider ID and private login to /rider/login.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {riders.map((rider) => {
                  const st = riderStatsMap.get(rider.id) || {
                    activeCount: 0,
                    completedCount: 0,
                    cancelledCount: 0,
                    openIssuesCount: 0,
                    totalCodCollected: 0,
                    uncollectedCod: 0,
                  };
                  return (
                    <div
                      key={rider.id}
                      className="py-4 flex flex-col gap-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-800">
                              {rider.riderId || rider.id}
                            </span>
                            <p className="text-sm font-bold text-zinc-900">{rider.fullName}</p>
                            <span
                              className={`text-xs font-bold ${
                                !rider.isActive
                                  ? 'text-red-700'
                                  : rider.isAvailable
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {!rider.isActive
                                ? 'INACTIVE'
                                : rider.isAvailable
                                ? 'ONLINE'
                                : 'OFFLINE'}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-600">
                            {rider.email} · <span className="font-mono-num">{rider.mobileNumber || rider.phone}</span>
                          </p>
                          <p className="text-xs text-zinc-500">
                            {rider.vehicleType} ({rider.plateNumber}) · Active:{' '}
                            <strong className="font-mono-num text-zinc-900">{st.activeCount}</strong> ·
                            Delivered:{' '}
                            <strong className="font-mono-num text-zinc-900">{st.completedCount}</strong> ·
                            COD Collected:{' '}
                            <strong className="font-mono-num text-emerald-700">
                              {formatPHP(st.totalCodCollected)}
                            </strong>
                            {st.uncollectedCod > 0 && (
                              <span className="text-[#991B1B] font-semibold">
                                {' '}
                                · Pending COD {formatPHP(st.uncollectedCod)}
                              </span>
                            )}
                            {st.openIssuesCount > 0 && (
                              <span className="text-amber-700 font-semibold">
                                {' '}
                                · {st.openIssuesCount} open issue{st.openIssuesCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setInspectRider(rider)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span>Stats &amp; History</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `reset_${rider.id}`}
                            onClick={() => void handleResetRiderPassword(rider)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Reset Password</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === rider.id}
                            onClick={() => void handleToggleActive(rider)}
                            className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold ${
                              rider.isActive
                                ? 'border-red-200 text-red-700 hover:bg-red-50'
                                : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {rider.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            aria-label="Edit rider"
                            onClick={() => {
                              setEditingRider(rider);
                              setRiderForm({
                                riderId: rider.riderId || suggestedRiderId,
                                fullName: rider.fullName,
                                email: rider.email,
                                phone: rider.mobileNumber || rider.phone,
                                temporaryPassword: '',
                                vehicleType: rider.vehicleType,
                                plateNumber: rider.plateNumber,
                                profileImage: rider.profileImage || '',
                                isActive: rider.isActive,
                                isAvailable: rider.isAvailable,
                              });
                            }}
                            className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-50"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Send Dispatch Instruction / Announcement to Riders */}
          <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#991B1B]" />
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Send Rider Dispatch Notice / Instruction
              </h2>
            </div>
            <form onSubmit={handleSendRiderInstruction} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  aria-label="Select target riders"
                  value={msgTarget}
                  onChange={(e) => setMsgTarget(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#991B1B]"
                >
                  <option value="all_active">All Active Riders ({activeRiders.length})</option>
                  {riders.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fullName} ({r.riderId || r.id})
                    </option>
                  ))}
                </select>
                <input
                  required
                  maxLength={140}
                  placeholder="Subject (e.g., Heavy rain advisory in Brgy. Lumipa)"
                  value={msgTitle}
                  onChange={(e) => setMsgTitle(e.target.value)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
                />
              </div>
              <textarea
                required
                rows={2}
                maxLength={600}
                placeholder="Write dispatch instructions for riders..."
                value={msgBody}
                onChange={(e) => setMsgBody(e.target.value)}
                className="w-full p-3 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
              />
              <button
                type="submit"
                disabled={sendingMsg || activeRiders.length === 0}
                className="min-h-[42px] px-4 rounded-xl bg-[#141416] hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingMsg ? 'Sending...' : 'Send to Rider Portal'}</span>
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* ================= COD COLLECTION & RECONCILIATION LEDGER ================= */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-zinc-900 flex items-center gap-2">
              <Banknote className="w-5 h-5 text-emerald-700" />
              <span>Rider COD Collection &amp; Reconciliation</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Verify rider cash remittances against expected COD totals and flag any discrepancies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold tabular-nums">
              Pending: {codSummary.pendingCount} ({formatPHP(codSummary.pendingAmount)})
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold tabular-nums">
              Verified: {formatPHP(codSummary.verifiedAmount)}
            </span>
            {codSummary.discrepancyCount > 0 && (
              <span className="px-3 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-900 font-semibold tabular-nums">
                Discrepancies: {codSummary.discrepancyCount}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { key: 'all', label: `All (${codCollections.length})` },
            { key: 'pending_verification', label: `Pending Verification (${codSummary.pendingCount})` },
            { key: 'verified', label: 'Verified' },
            { key: 'discrepancy', label: `Discrepancy (${codSummary.discrepancyCount})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setCodFilter(tab.key as typeof codFilter)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold border ${
                codFilter === tab.key
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredCodCollections.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-zinc-200 rounded-xl">
            No COD collection records match this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="py-2.5 pr-3 font-semibold">Order</th>
                  <th className="py-2.5 px-3 font-semibold">Rider</th>
                  <th className="py-2.5 px-3 font-semibold">Barangay</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Expected</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Collected</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filteredCodCollections.map((rec) => {
                  const diff = Number(rec.collectedAmount) - Number(rec.expectedAmount);
                  const hasMismatch = Math.abs(diff) > 0.009;
                  return (
                    <tr key={rec.collectionId} className="hover:bg-zinc-50/70">
                      <td className="py-3 pr-3">
                        <p className="font-bold text-zinc-900">{rec.orderNumber}</p>
                        <p className="text-[11px] text-zinc-500">
                          {formatDateTime(rec.collectedAtMs || rec.collectedAt)}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-semibold text-zinc-800">{rec.riderName}</p>
                        <p className="text-[11px] text-zinc-500 font-mono">{rec.riderId}</p>
                      </td>
                      <td className="py-3 px-3 text-zinc-700">{rec.barangay}</td>
                      <td className="py-3 px-3 text-right font-mono-num text-zinc-700">
                        {formatPHP(rec.expectedAmount)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num">
                        <span className={`font-bold ${hasMismatch ? 'text-red-700' : 'text-emerald-700'}`}>
                          {formatPHP(rec.collectedAmount)}
                        </span>
                        {hasMismatch && (
                          <p className="text-[10px] text-red-600 font-semibold">
                            Diff: {diff > 0 ? '+' : ''}
                            {formatPHP(diff)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-bold uppercase text-[11px] ${
                            rec.reconciliationStatus === 'verified'
                              ? 'text-emerald-700'
                              : rec.reconciliationStatus === 'discrepancy'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {rec.reconciliationStatus.replace(/_/g, ' ')}
                        </span>
                        {rec.reconciliationNote && (
                          <p className="text-[11px] text-zinc-500 max-w-[180px] truncate">
                            {rec.reconciliationNote}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          disabled={isPreLaunchMode}
                          onClick={() => {
                            if (isPreLaunchMode) {
                              onNotify(
                                'COD reconciliation is disabled during Pre-Launch Mode.',
                                'error'
                              );
                              return;
                            }
                            setReconcileTarget(rec);
                            setReconcileStatus(hasMismatch ? 'discrepancy' : 'verified');
                            setReconcileNote(rec.reconciliationNote || '');
                          }}
                          title={
                            isPreLaunchMode
                              ? 'Disabled during Pre-Launch Mode'
                              : 'Review or update COD reconciliation'
                          }
                          className="min-h-[34px] px-3 rounded-lg border border-zinc-200 hover:bg-zinc-100 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-bold text-zinc-800"
                        >
                          {rec.reconciliationStatus === 'pending_verification' ? 'Review' : 'Update'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>
      )}

      {/* ================= RIDER STATS & HISTORY MODAL ================= */}
      {inspectRider && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-white rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-zinc-200">
              <div>
                <p className="text-xs font-mono font-bold text-[#991B1B]">
                  {inspectRider.riderId || inspectRider.id}
                </p>
                <h3 className="font-display text-xl font-bold text-zinc-900">
                  {inspectRider.fullName} — Delivery History &amp; Performance
                </h3>
                <p className="text-xs text-zinc-500">
                  {inspectRider.email} · {inspectRider.mobileNumber || inspectRider.phone} ·{' '}
                  {inspectRider.vehicleType} ({inspectRider.plateNumber})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRider(null)}
                className="p-1.5 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const rOrders = orders.filter(
                (o) => (o.assignedRiderId || o.riderId) === inspectRider.id
              );
              const delivered = rOrders.filter((o) => o.status === 'delivered');
              const codTotal = rOrders
                .filter((o) => o.paymentStatus === 'collected')
                .reduce((s, o) => s + Number(o.codCollectedAmount ?? o.totalAmount ?? 0), 0);
              const rFeeTxs = deliveryFeeTransactions.filter(
                (tx) => tx.riderDocId === inspectRider.id
              );
              const riderFeeEarnings = rFeeTxs.reduce((s, tx) => s + Number(tx.riderEarnings || 0), 0);
              const platformFeeComm = rFeeTxs.reduce(
                (s, tx) => s + Number(tx.platformCommission || 0),
                0
              );

              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
                    <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3">
                      <p className="text-[11px] text-zinc-500">Assigned</p>
                      <p className="text-lg font-bold text-zinc-900 tabular-nums">{rOrders.length}</p>
                    </div>
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                      <p className="text-[11px] text-emerald-700">Delivered</p>
                      <p className="text-lg font-bold text-emerald-800 tabular-nums">{delivered.length}</p>
                    </div>
                    <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3">
                      <p className="text-[11px] text-zinc-500">COD Collected</p>
                      <p className="text-base font-bold text-zinc-900 tabular-nums">{formatPHP(codTotal)}</p>
                    </div>
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                      <p className="text-[11px] text-emerald-700">Rider Earnings</p>
                      <p className="text-base font-bold text-emerald-800 tabular-nums">
                        {formatPHP(riderFeeEarnings)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3">
                      <p className="text-[11px] text-amber-800">Platform Comm.</p>
                      <p className="text-base font-bold text-amber-900 tabular-nums">
                        {formatPHP(platformFeeComm)}
                      </p>
                    </div>
                  </div>

                  {rOrders.length === 0 ? (
                    <p className="text-xs text-zinc-500 text-center py-6">
                      No orders have been assigned to this rider yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {rOrders.slice(0, 30).map((ord) => (
                        <div key={ord.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <p className="font-bold text-zinc-900">
                              {ord.orderNumber} ·{' '}
                              <span className="text-zinc-600 font-semibold">
                                {(ORDER_STATUS_META[ord.status] || ORDER_STATUS_META.placed).label}
                              </span>
                            </p>
                            <p className="text-zinc-500">
                              {ord.deliveryAddress?.fullName} · Brgy. {ord.deliveryAddress?.barangay} ·{' '}
                              {formatDateTime(ord.createdAt)}
                            </p>
                            {ord.deliveryIssueReason && (
                              <p className="text-amber-700 font-semibold mt-0.5 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Issue: {ord.deliveryIssueReason.replace(/_/g, ' ')}</span>
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-bold text-zinc-900 tabular-nums">
                              {formatPHP(ord.totalAmount)}
                            </p>
                            <p
                              className={`text-[11px] font-semibold ${
                                ord.paymentStatus === 'collected'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {ord.paymentStatus === 'collected' ? 'COD Collected' : 'COD Pending'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ================= COD RECONCILIATION MODAL ================= */}
      {reconcileTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReconciliation}
            className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  COD Reconciliation
                </p>
                <h3 className="font-display text-lg font-bold text-zinc-900">
                  {reconcileTarget.orderNumber} · {reconcileTarget.riderName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3">
                <p className="text-zinc-500">Expected COD</p>
                <p className="text-base font-bold text-zinc-900 tabular-nums">
                  {formatPHP(reconcileTarget.expectedAmount)}
                </p>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <p className="text-emerald-700">Rider Reported</p>
                <p className="text-base font-bold text-emerald-900 tabular-nums">
                  {formatPHP(reconcileTarget.collectedAmount)}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-700">Reconciliation Decision</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setReconcileStatus('verified')}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    reconcileStatus === 'verified'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'border-zinc-200 text-zinc-700'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Mark Verified</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReconcileStatus('discrepancy')}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    reconcileStatus === 'discrepancy'
                      ? 'bg-red-700 text-white border-red-700'
                      : 'border-zinc-200 text-zinc-700'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4" />
                  <span>Flag Discrepancy</span>
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-zinc-700">Admin Note (Optional)</span>
              <textarea
                rows={2}
                maxLength={240}
                value={reconcileNote}
                onChange={(e) => setReconcileNote(e.target.value)}
                placeholder="e.g., Cash handed over and counted by cashier..."
                className="w-full p-3 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(busyId) || isPreLaunchMode}
                className="flex-1 min-h-[44px] rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50"
              >
                {isPreLaunchMode ? 'Pre-Launch Locked' : 'Save Reconciliation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= RIDER APPLICATION REJECTION MODAL ================= */}
      {rejectAppTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmRejectRiderApplication}
            className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#991B1B]">
                  Reject Rider Application
                </p>
                <h3 className="font-display text-lg font-bold text-zinc-900">
                  {rejectAppTarget.fullName}
                </h3>
                <p className="text-xs text-zinc-500">{rejectAppTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setRejectAppTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-zinc-700">
                Rejection Reason (visible to applicant) *
              </span>
              <textarea
                required
                minLength={4}
                maxLength={240}
                rows={3}
                value={rejectAppReason}
                onChange={(e) => setRejectAppReason(e.target.value)}
                placeholder="e.g., Please upload a clearer photo of your valid driver's license."
                className="w-full p-3 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRejectAppTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(busyId)}
                className="flex-1 min-h-[44px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold disabled:opacity-50"
              >
                {busyId === `app_${rejectAppTarget.applicationId}`
                  ? 'Rejecting...'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
