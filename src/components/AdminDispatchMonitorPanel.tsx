import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  MapPin,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Store,
  UserCheck,
} from 'lucide-react';
import { formatDateTime, formatPHP, getTimestampMs } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  adminApproveReleaseAndReopen,
  adminReassignDispatchRider,
  adminUpdateDispatchSettings,
  isRiderEligibleForOpenDispatch,
  publishDispatchForReadyOrder,
} from '../lib/dispatchService';
import type {
  DeliveryDispatch,
  DispatchEvent,
  DispatchSettings,
  Order,
  Rider,
} from '../types';

interface AdminDispatchMonitorPanelProps {
  adminUid: string;
  orders: Order[];
  riders: Rider[];
  dispatches: DeliveryDispatch[];
  dispatchEvents: DispatchEvent[];
  dispatchSettings: DispatchSettings;
  isPreLaunchMode: boolean;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onOpenOrder: (orderId: string) => void;
}

type DispatchFilterTab =
  | 'all_active'
  | 'waiting'
  | 'release_requested'
  | 'accepted'
  | 'closed';

function formatWaitDuration(readyAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - (readyAtMs || nowMs)) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

function getDispatchStatusMeta(status: DeliveryDispatch['status']): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'available':
      return {
        label: 'Waiting for Rider',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'reopened':
      return {
        label: 'Reopened to Queue',
        badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
      };
    case 'release_requested':
      return {
        label: 'Release Requested',
        badgeClass: 'bg-red-50 text-[#991B1B] border-red-200',
      };
    case 'accepted':
      return {
        label: 'Accepted by Rider',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'completed':
      return {
        label: 'Completed',
        badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        badgeClass: 'bg-zinc-100 text-zinc-500 border-zinc-200',
      };
    default:
      return {
        label: status,
        badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
      };
  }
}

export function AdminDispatchMonitorPanel({
  adminUid,
  orders,
  riders,
  dispatches,
  dispatchEvents,
  dispatchSettings,
  isPreLaunchMode,
  onNotify,
  onOpenOrder,
}: AdminDispatchMonitorPanelProps) {
  const [filterTab, setFilterTab] = useState<DispatchFilterTab>('all_active');
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [busyDispatchId, setBusyDispatchId] = useState<string | null>(null);
  const [selectedRiderByOrder, setSelectedRiderByOrder] = useState<Record<string, string>>({});

  // Configurable timeout threshold settings
  const [thresholdMins, setThresholdMins] = useState(
    String(dispatchSettings.unassignedAlertThresholdMinutes || 5)
  );
  const [repeatMins, setRepeatMins] = useState(
    String(dispatchSettings.repeatAlertIntervalMinutes || 5)
  );
  const [enableAlerts, setEnableAlerts] = useState(dispatchSettings.enableOverdueAdminAlerts);
  const [autoPublish, setAutoPublish] = useState(dispatchSettings.autoPublishOnReady);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setThresholdMins(String(dispatchSettings.unassignedAlertThresholdMinutes || 5));
    setRepeatMins(String(dispatchSettings.repeatAlertIntervalMinutes || 5));
    setEnableAlerts(dispatchSettings.enableOverdueAdminAlerts);
    setAutoPublish(dispatchSettings.autoPublishOnReady);
  }, [dispatchSettings]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const thresholdMs = Math.max(1, dispatchSettings.unassignedAlertThresholdMinutes || 5) * 60_000;

  const dispatchByOrderId = useMemo(() => {
    const map = new Map<string, DeliveryDispatch>();
    for (const d of dispatches) {
      map.set(d.orderId, d);
    }
    return map;
  }, [dispatches]);

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const o of orders) {
      map.set(o.id, o);
    }
    return map;
  }, [orders]);

  // Legacy/unassigned ready orders missing a dispatch doc
  const unpublishedReadyOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'ready_for_delivery' &&
          !(o.riderId || o.assignedRiderId) &&
          !dispatchByOrderId.has(o.id)
      ),
    [orders, dispatchByOrderId]
  );

  const activeRiders = useMemo(() => riders.filter((r) => r.isActive), [riders]);
  const eligibleOnlineFreeRiders = useMemo(
    () => activeRiders.filter((r) => isRiderEligibleForOpenDispatch(r).eligible),
    [activeRiders]
  );

  const waitingDispatches = useMemo(
    () => dispatches.filter((d) => d.status === 'available' || d.status === 'reopened'),
    [dispatches]
  );
  const releaseRequests = useMemo(
    () => dispatches.filter((d) => d.status === 'release_requested'),
    [dispatches]
  );
  const acceptedDispatches = useMemo(
    () => dispatches.filter((d) => d.status === 'accepted'),
    [dispatches]
  );
  const overdueWaitingDispatches = useMemo(
    () => waitingDispatches.filter((d) => nowTickMs - (d.readyAtMs || nowTickMs) >= thresholdMs),
    [waitingDispatches, nowTickMs, thresholdMs]
  );

  const filteredDispatches = useMemo(() => {
    if (filterTab === 'waiting') return waitingDispatches;
    if (filterTab === 'release_requested') return releaseRequests;
    if (filterTab === 'accepted') return acceptedDispatches;
    if (filterTab === 'closed') {
      return dispatches.filter((d) => d.status === 'completed' || d.status === 'cancelled');
    }
    return dispatches.filter(
      (d) =>
        d.status === 'release_requested' ||
        d.status === 'available' ||
        d.status === 'reopened' ||
        d.status === 'accepted'
    );
  }, [filterTab, dispatches, waitingDispatches, releaseRequests, acceptedDispatches]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await adminUpdateDispatchSettings({
        unassignedAlertThresholdMinutes: Number(thresholdMins) || 5,
        repeatAlertIntervalMinutes: Number(repeatMins) || 5,
        enableOverdueAdminAlerts: enableAlerts,
        autoPublishOnReady: autoPublish,
        adminUid,
      });
      onNotify('Open Rider Dispatch settings updated.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePublishLegacyOrder = async (order: Order) => {
    if (isPreLaunchMode) {
      onNotify('Dispatch publishing is paused during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyDispatchId(order.id);
    try {
      await publishDispatchForReadyOrder({
        order,
        actorRole: 'admin',
        actorId: adminUid,
        actorName: 'Admin Dispatch',
      });
      onNotify(`Order #${order.orderNumber} published to Available Online Riders.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyDispatchId(null);
    }
  };

  const handleApproveReleaseAndReopen = async (dispatch: DeliveryDispatch) => {
    if (isPreLaunchMode) {
      onNotify('Dispatch management is paused during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyDispatchId(dispatch.orderId);
    try {
      await adminApproveReleaseAndReopen({
        orderId: dispatch.orderId,
        adminUid,
        adminName: 'Bailen Food Hub Admin',
        note: dispatch.releaseRequestReason
          ? `Approved rider release (${dispatch.releaseRequestReason}) and reopened to queue`
          : 'Reopened to open rider dispatch queue by Admin',
      });
      onNotify(
        `Order #${dispatch.orderNumber} reopened to Open Rider Dispatch. Eligible riders are notified.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyDispatchId(null);
    }
  };

  const handleReassignDispatch = async (dispatch: DeliveryDispatch) => {
    if (isPreLaunchMode) {
      onNotify('Dispatch reassignment is paused during Pre-Launch Mode.', 'error');
      return;
    }
    const targetRiderDocId = selectedRiderByOrder[dispatch.orderId];
    if (!targetRiderDocId) {
      onNotify('Please select an active rider to assign this delivery.', 'error');
      return;
    }
    const targetRider = riders.find((r) => r.id === targetRiderDocId);
    if (!targetRider) {
      onNotify('Selected rider could not be found.', 'error');
      return;
    }
    setBusyDispatchId(dispatch.orderId);
    try {
      await adminReassignDispatchRider({
        orderId: dispatch.orderId,
        targetRider,
        adminUid,
        adminName: 'Bailen Food Hub Admin',
      });
      onNotify(`Order #${dispatch.orderNumber} assigned to ${targetRider.fullName}.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyDispatchId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 flex items-center gap-2">
            <Radio className="w-6 h-6 text-[#991B1B]" />
            <span>Real-Time Open Rider Dispatch Monitor</span>
          </h1>
          <p className="text-sm text-zinc-600 mt-0.5">
            First-come, first-served dispatch queue for Ready-to-Pickup orders across Food,
            Grocery, Meat, and Fish partner stores.
          </p>
        </div>
      </div>

      {/* 4 KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-white border border-zinc-200 p-4">
          <p className="text-xs font-semibold text-zinc-500">Waiting in Open Queue</p>
          <p className="text-2xl font-extrabold text-amber-600 mt-1 tabular-nums">
            {waitingDispatches.length}
          </p>
          <p className="text-[11px] text-zinc-500 mt-0.5">Ready for Pickup · Unassigned</p>
        </div>

        <div className="rounded-2xl bg-white border border-zinc-200 p-4">
          <p className="text-xs font-semibold text-zinc-500">Pending Release Requests</p>
          <p className="text-2xl font-extrabold text-[#991B1B] mt-1 tabular-nums">
            {releaseRequests.length}
          </p>
          <p className="text-[11px] text-zinc-500 mt-0.5">Requires Admin reopen / reassign</p>
        </div>

        <div className="rounded-2xl bg-white border border-zinc-200 p-4">
          <p className="text-xs font-semibold text-zinc-500">Overdue Unaccepted (&ge; {dispatchSettings.unassignedAlertThresholdMinutes}m)</p>
          <p className="text-2xl font-extrabold text-red-700 mt-1 tabular-nums">
            {overdueWaitingDispatches.length}
          </p>
          <p className="text-[11px] text-zinc-500 mt-0.5">Kept open in queue (no auto-cancel)</p>
        </div>

        <div className="rounded-2xl bg-white border border-zinc-200 p-4">
          <p className="text-xs font-semibold text-zinc-500">Eligible Online Free Riders</p>
          <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {eligibleOnlineFreeRiders.length}
            <span className="text-sm font-semibold text-zinc-400"> / {activeRiders.length}</span>
          </p>
          <p className="text-[11px] text-zinc-500 mt-0.5">Active · Online · No active job</p>
        </div>
      </div>

      {/* Overdue Alert Banner if any waiting order crossed threshold */}
      {overdueWaitingDispatches.length > 0 && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-[#991B1B]">
                {overdueWaitingDispatches.length} Ready Order
                {overdueWaitingDispatches.length > 1 ? 's' : ''} Waiting Beyond{' '}
                {dispatchSettings.unassignedAlertThresholdMinutes} Minutes
              </p>
              <p className="text-xs text-red-800 mt-0.5">
                Orders stay queued for riders and will never be auto-cancelled. You may manually
                assign an online rider below if needed.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFilterTab('waiting')}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#991B1B] text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            Focus Waiting Queue
          </button>
        </div>
      )}

      {/* Unpublished Legacy Ready Orders (Fallback Publisher) */}
      {unpublishedReadyOrders.length > 0 && (
        <section className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Unassigned Ready Orders Not Yet in Open Queue ({unpublishedReadyOrders.length})
              </h2>
              <p className="text-xs text-amber-800">
                Publish these ready orders to broadcast them to all eligible online riders.
              </p>
            </div>
          </div>
          <div className="grid gap-2">
            {unpublishedReadyOrders.map((order) => (
              <div
                key={order.id}
                className="rounded-xl bg-white border border-amber-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono-num font-bold text-zinc-900 mr-2">
                    #{order.orderNumber}
                  </span>
                  <span className="font-semibold text-zinc-700">{order.storeName || 'Store'}</span>
                  <span className="text-zinc-500 ml-2">
                    → Brgy. {order.barangay || order.deliveryAddress?.barangay}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busyDispatchId === order.id || isPreLaunchMode}
                  onClick={() => void handlePublishLegacyOrder(order)}
                  className="min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {busyDispatchId === order.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Publish to Open Dispatch</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Configurable Dispatch Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl bg-white border border-zinc-200 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-zinc-600" />
            <h2 className="text-sm font-bold text-zinc-900">
              Unassigned Dispatch Timeout &amp; Alert Thresholds
            </h2>
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="min-h-[36px] px-4 rounded-xl bg-[#141416] hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            {savingSettings ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>Save Dispatch Rules</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-zinc-700">
              Unaccepted Alert Threshold (mins)
            </span>
            <input
              type="number"
              min={1}
              max={180}
              value={thresholdMins}
              onChange={(e) => setThresholdMins(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 font-mono-num"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-zinc-700">
              Repeat Alert Interval (mins)
            </span>
            <input
              type="number"
              min={1}
              max={180}
              value={repeatMins}
              onChange={(e) => setRepeatMins(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 font-mono-num"
            />
          </label>

          <label className="flex items-center gap-2.5 rounded-xl border border-zinc-200 px-3 py-2.5 cursor-pointer self-end min-h-[38px]">
            <input
              type="checkbox"
              checked={enableAlerts}
              onChange={(e) => setEnableAlerts(e.target.checked)}
              className="accent-[#991B1B]"
            />
            <span className="font-medium text-zinc-800">Notify Admin When Overdue</span>
          </label>

          <label className="flex items-center gap-2.5 rounded-xl border border-zinc-200 px-3 py-2.5 cursor-pointer self-end min-h-[38px]">
            <input
              type="checkbox"
              checked={autoPublish}
              onChange={(e) => setAutoPublish(e.target.checked)}
              className="accent-[#991B1B]"
            />
            <span className="font-medium text-zinc-800">Auto-Publish on Ready</span>
          </label>
        </div>
      </form>

      {/* Main Split: Live Dispatch Queue + Online Rider Roster */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <section className="xl:col-span-2 rounded-2xl bg-white border border-zinc-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-zinc-900">
              Dispatch Queue ({filteredDispatches.length})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all_active', 'All Active'],
                  ['waiting', `Waiting (${waitingDispatches.length})`],
                  ['release_requested', `Release Req (${releaseRequests.length})`],
                  ['accepted', `Accepted (${acceptedDispatches.length})`],
                  ['closed', 'Closed'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterTab(key)}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    filterTab === key
                      ? 'bg-[#141416] border-[#141416] text-amber-300'
                      : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredDispatches.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 py-10 px-4 text-center space-y-1">
              <Radio className="w-7 h-7 text-zinc-400 mx-auto" />
              <p className="text-sm font-semibold text-zinc-700">
                No dispatches in this filter
              </p>
              <p className="text-xs text-zinc-500">
                Orders marked Ready for Pickup by sellers automatically enter the Waiting queue.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDispatches.map((dispatch) => {
                const statusMeta = getDispatchStatusMeta(dispatch.status);
                const isWaiting =
                  dispatch.status === 'available' || dispatch.status === 'reopened';
                const waitMs = Math.max(0, nowTickMs - (dispatch.readyAtMs || nowTickMs));
                const isOverdue = isWaiting && waitMs >= thresholdMs;
                const isBusy = busyDispatchId === dispatch.orderId;
                const linkedOrder = orderById.get(dispatch.orderId);
                const isClosed =
                  dispatch.status === 'completed' || dispatch.status === 'cancelled';

                return (
                  <article
                    key={dispatch.dispatchId}
                    className={`rounded-xl border p-4 space-y-3 ${
                      dispatch.status === 'release_requested'
                        ? 'border-red-300 bg-red-50/40'
                        : isOverdue
                          ? 'border-red-200 bg-amber-50/40'
                          : 'border-zinc-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num text-sm font-extrabold text-zinc-900">
                            #{dispatch.orderNumber}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          {isOverdue && (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#991B1B] text-white tabular-nums">
                              Overdue · {formatWaitDuration(dispatch.readyAtMs, nowTickMs)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-700 flex flex-wrap items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-zinc-500" />
                          <span className="font-semibold text-zinc-900">
                            {dispatch.storeName}
                          </span>
                          <span className="text-zinc-400">·</span>
                          <span>{dispatch.storeCategory}</span>
                        </p>
                        <p className="text-xs text-zinc-600 flex flex-wrap items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#991B1B]" />
                          <span>
                            {dispatch.pickupArea} → Brgy. {dispatch.deliveryBarangay}
                            {typeof dispatch.deliveryDistanceKm === 'number'
                              ? ` (${dispatch.deliveryDistanceKm.toFixed(2)} km)`
                              : ''}
                          </span>
                        </p>
                      </div>

                      <div className="text-right space-y-0.5 tabular-nums">
                        <p className="text-xs font-bold text-zinc-900">
                          Fee {formatPHP(dispatch.deliveryFee)} · Est. Rider{' '}
                          <span className="text-emerald-700">
                            {formatPHP(dispatch.riderEarningsEstimate)}
                          </span>
                        </p>
                        <p className="text-[11px] text-zinc-500 flex items-center justify-end gap-1">
                          <Clock className="w-3 h-3" />
                          <span>
                            {isWaiting
                              ? `Waiting ${formatWaitDuration(dispatch.readyAtMs, nowTickMs)}`
                              : dispatch.acceptedAtMs
                                ? `Accepted ${formatDateTime(dispatch.acceptedAtMs)}`
                                : `Ready ${formatDateTime(dispatch.readyAtMs)}`}
                          </span>
                        </p>
                        {dispatch.reopenCount > 0 && (
                          <p className="text-[11px] font-semibold text-amber-700">
                            Reopened {dispatch.reopenCount}×
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 border-t border-zinc-100 pt-2.5">
                      <span>
                        {dispatch.itemCount} item{dispatch.itemCount !== 1 ? 's' : ''}:{' '}
                        <strong className="text-zinc-800">{dispatch.itemSummaryPreview}</strong>
                      </span>
                      {dispatch.assignedRiderName ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-zinc-900">
                          <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                          <span>
                            {dispatch.assignedRiderName} ({dispatch.assignedRiderId})
                          </span>
                          {linkedOrder?.riderDeliveryStage && (
                            <span className="text-zinc-500">
                              · {linkedOrder.riderDeliveryStage.replace(/_/g, ' ')}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-amber-700 font-semibold">Unassigned</span>
                      )}
                    </div>

                    {dispatch.status === 'release_requested' && dispatch.releaseRequestReason && (
                      <div className="rounded-lg bg-red-100/70 border border-red-200 px-3 py-2 text-xs text-[#991B1B]">
                        <strong>Rider Release Reason:</strong> {dispatch.releaseRequestReason}
                      </div>
                    )}

                    {/* Admin Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!isClosed && (dispatch.assignedRiderDocId || dispatch.status === 'release_requested') && (
                          <button
                            type="button"
                            disabled={isBusy || isPreLaunchMode}
                            onClick={() => void handleApproveReleaseAndReopen(dispatch)}
                            className="min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {dispatch.status === 'release_requested'
                                ? 'Approve Release & Reopen'
                                : 'Reopen to Queue'}
                            </span>
                          </button>
                        )}

                        {!isClosed && (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Select rider for ${dispatch.orderNumber}`}
                              disabled={isBusy || isPreLaunchMode}
                              value={
                                selectedRiderByOrder[dispatch.orderId] ??
                                dispatch.assignedRiderDocId ??
                                ''
                              }
                              onChange={(e) =>
                                setSelectedRiderByOrder((prev) => ({
                                  ...prev,
                                  [dispatch.orderId]: e.target.value,
                                }))
                              }
                              className="min-h-[36px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs text-zinc-800 max-w-[230px]"
                            >
                              <option value="">Assign / Reassign Rider...</option>
                              {activeRiders.map((r) => {
                                const elig = isRiderEligibleForOpenDispatch(r, dispatch.orderId);
                                const statusText = !r.isAvailable
                                  ? 'Offline'
                                  : r.activeDispatchId && r.activeDispatchId !== dispatch.orderId
                                    ? 'Busy'
                                    : 'Online · Free';
                                return (
                                  <option key={r.id} value={r.id} disabled={!elig.eligible}>
                                    {r.fullName} ({r.riderId}) · {statusText}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              disabled={
                                isBusy ||
                                isPreLaunchMode ||
                                !selectedRiderByOrder[dispatch.orderId]
                              }
                              onClick={() => void handleReassignDispatch(dispatch)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#141416] hover:bg-zinc-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                            >
                              Assign
                            </button>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenOrder(dispatch.orderId)}
                        className="min-h-[36px] px-3 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Order</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Online Rider Eligibility Roster */}
        <section className="rounded-2xl bg-white border border-zinc-200 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
              <Bike className="w-4 h-4 text-[#991B1B]" />
              <span>Rider Availability Roster</span>
            </h2>
            <span className="text-xs font-semibold text-emerald-700 tabular-nums">
              {eligibleOnlineFreeRiders.length} Free
            </span>
          </div>

          {activeRiders.length === 0 ? (
            <p className="text-xs text-zinc-500 py-4">No active rider accounts found.</p>
          ) : (
            <div className="divide-y divide-zinc-100">
              {activeRiders.map((rider) => {
                const elig = isRiderEligibleForOpenDispatch(rider);
                return (
                  <div
                    key={rider.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-zinc-900 truncate">{rider.fullName}</p>
                      <p className="text-[11px] text-zinc-500 font-mono-num">
                        {rider.riderId} · {rider.vehicleType}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                        elig.eligible
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : rider.isAvailable && rider.activeDispatchId
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-zinc-100 text-zinc-500 border-zinc-200'
                      }`}
                    >
                      {elig.eligible
                        ? 'Online · Ready'
                        : rider.isAvailable && rider.activeDispatchId
                          ? 'On Active Delivery'
                          : 'Offline'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Chronological Dispatch Event Audit Log */}
      <section className="rounded-2xl bg-white border border-zinc-200 p-5 space-y-3">
        <h2 className="text-base font-bold text-zinc-900">Recent Dispatch Activity Log</h2>
        {dispatchEvents.length === 0 ? (
          <p className="text-xs text-zinc-500 py-3">No dispatch events logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Time</th>
                  <th className="py-2 pr-3 font-semibold">Order #</th>
                  <th className="py-2 pr-3 font-semibold">Event</th>
                  <th className="py-2 pr-3 font-semibold">Actor</th>
                  <th className="py-2 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {dispatchEvents.slice(0, 40).map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="py-2 pr-3 font-mono-num text-zinc-500 whitespace-nowrap">
                      {formatDateTime(ev.createdAtMs || getTimestampMs(ev.createdAt))}
                    </td>
                    <td className="py-2 pr-3 font-mono-num font-bold text-zinc-900 whitespace-nowrap">
                      #{ev.orderNumber}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-zinc-800 whitespace-nowrap">
                      {ev.eventType.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2 pr-3 text-zinc-700 whitespace-nowrap">
                      {ev.actorName || ev.actorRole}
                    </td>
                    <td className="py-2 text-zinc-600">{ev.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
