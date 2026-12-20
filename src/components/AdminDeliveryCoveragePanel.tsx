/// <reference types="google.maps" />
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Plus,
  Route,
  Save,
  ShieldCheck,
  Store,
  Trash2,
} from 'lucide-react';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  formatBailenBarangayDisplay,
  OUTSIDE_SERVICE_AREA_MESSAGE,
} from '../lib/bailen';
import {
  BAILEN_MUNICIPAL_CENTER,
  BAILEN_MUNICIPAL_POLYGON,
  DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  calculateDistanceDeliveryFee,
  clearDeliveryQuoteCache,
  formatDistanceKm,
  isPointInBailenPolygon,
  saveDeliveryCoverageSettings,
  subscribeToDeliveryCoverageSettings,
} from '../lib/deliveryCoverage';
import { formatPHP } from '../lib/catalog';
import { GMP_ATTRIBUTION_IDS, GOOGLE_MAPS_API_KEY } from '../lib/maps';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import type {
  DeliveryCoverageSettings,
  DeliveryDistanceBracket,
  MarketplaceStore,
  Order,
} from '../types';

interface AdminDeliveryCoveragePanelProps {
  adminUid: string;
  orders: Order[];
  notify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const INPUT_CLS =
  'w-full min-h-[42px] px-3 py-2 rounded-xl border border-zinc-300 bg-white text-slate-900 placeholder:text-slate-400 [color-scheme:light] text-sm font-mono-num focus:outline-none focus:border-[#991B1B]';

function BailenPolygonOverlay({ mapId }: { mapId: string }) {
  const map = useMap(mapId);
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Polygon) return;
    const poly = new google.maps.Polygon({
      paths: BAILEN_MUNICIPAL_POLYGON.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: '#991B1B',
      strokeOpacity: 0.9,
      strokeWeight: 2.5,
      fillColor: '#F59E0B',
      fillOpacity: 0.08,
      clickable: false,
      zIndex: 1,
    });
    poly.setMap(map);
    return () => poly.setMap(null);
  }, [map]);
  return null;
}

export function AdminDeliveryCoveragePanel({
  adminUid,
  orders,
  notify,
}: AdminDeliveryCoveragePanelProps) {
  const [settings, setSettings] = useState<DeliveryCoverageSettings>({
    ...DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  });
  const [draft, setDraft] = useState<DeliveryCoverageSettings>({
    ...DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [selectedMapLabel, setSelectedMapLabel] = useState<string>('');

  useEffect(() => {
    const unsub = subscribeToDeliveryCoverageSettings((live) => {
      setSettings(live);
      setDraft((prev) => (dirty ? prev : live));
    });
    return () => unsub();
  }, [dirty]);

  useEffect(() => {
    const unsub = subscribeToAllStoresAdmin(
      (list) => setStores(list),
      () => setStores([])
    );
    return () => unsub();
  }, []);

  const updateDraft = <K extends keyof DeliveryCoverageSettings>(
    key: K,
    value: DeliveryCoverageSettings[K]
  ) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const updateBracket = (
    idx: number,
    field: keyof Omit<DeliveryDistanceBracket, 'id'>,
    value: number
  ) => {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      distanceBrackets: prev.distanceBrackets.map((b, i) =>
        i === idx ? { ...b, [field]: Number.isFinite(value) ? value : 0 } : b
      ),
    }));
  };

  const addBracket = () => {
    setDirty(true);
    setDraft((prev) => {
      const sorted = [...prev.distanceBrackets].sort((a, b) => a.minKm - b.minKm);
      const last = sorted[sorted.length - 1];
      const nextMin = last ? last.maxKm : 0;
      const nextMax = Number((nextMin + 2).toFixed(1));
      const nextFee = last ? last.fee + 15 : 30;
      return {
        ...prev,
        distanceBrackets: [
          ...prev.distanceBrackets,
          { id: `br_${Date.now()}`, minKm: nextMin, maxKm: nextMax, fee: nextFee },
        ],
      };
    });
  };

  const removeBracket = (idx: number) => {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      distanceBrackets: prev.distanceBrackets.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isPointInBailenPolygon(draft.flagshipStoreLat, draft.flagshipStoreLng)) {
      notify(OUTSIDE_SERVICE_AREA_MESSAGE, 'error');
      return;
    }
    if (draft.maxDeliveryFee < draft.minDeliveryFee) {
      notify('Maximum delivery fee cannot be lower than minimum delivery fee.', 'error');
      return;
    }
    setSaving(true);
    try {
      const saved = await saveDeliveryCoverageSettings(draft, adminUid);
      clearDeliveryQuoteCache();
      setSettings(saved);
      setDraft(saved);
      setDirty(false);
      notify('Road-distance delivery pricing settings saved.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to save delivery coverage settings.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const hubInside = isPointInBailenPolygon(draft.flagshipStoreLat, draft.flagshipStoreLng);

  const previewDistances = [1, 2.5, 4.5, 7, 10];

  const mappedStores = useMemo(
    () =>
      stores
        .filter((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number')
        .map((s) => ({
          ...s,
          insideBailen: isPointInBailenPolygon(s.latitude!, s.longitude!),
        })),
    [stores]
  );

  const outsideStoresCount = mappedStores.filter((s) => !s.insideBailen).length;

  const recentCustomerPins = useMemo(
    () =>
      orders
        .filter((o) => {
          const lat = o.deliveryAddress?.latitude ?? o.latitude;
          const lng = o.deliveryAddress?.longitude ?? o.longitude;
          return typeof lat === 'number' && typeof lng === 'number';
        })
        .slice(0, 25)
        .map((o) => {
          const lat = (o.deliveryAddress?.latitude ?? o.latitude)!;
          const lng = (o.deliveryAddress?.longitude ?? o.longitude)!;
          return {
            id: o.id,
            orderNumber: o.orderNumber,
            storeName: o.storeName,
            barangay: formatBailenBarangayDisplay(o.barangay || o.deliveryAddress?.barangay || ''),
            lat,
            lng,
            insideBailen: isPointInBailenPolygon(lat, lng),
            distanceKm: o.deliveryDistanceKm ?? null,
            deliveryFee: o.deliveryFee,
          };
        }),
    [orders]
  );

  const mapId = 'admin-bailen-coverage-map';

  return (
    <div className="space-y-6 mb-6">
      {/* Strict Municipal Lock Banner */}
      <div className="rounded-2xl border border-amber-300/70 bg-amber-50/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#991B1B] text-amber-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-zinc-900">
              Strict 14-Barangay Coverage Lock — {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE}
            </h2>
            <p className="text-xs text-zinc-700 mt-0.5 leading-relaxed">
              GPS pins for customers and stores are validated against the official 90-point municipal boundary polygon. Outside municipalities cannot be added or enabled.
            </p>
          </div>
        </div>
        <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-amber-200 text-[11px] font-bold text-[#991B1B]">
          <Route className="w-3.5 h-3.5" />
          Road-Distance Pricing (Active System)
        </span>
      </div>

      {/* Distance-Based Fee Config + Live Coverage Map */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSave}
          className="xl:col-span-6 bg-white border border-zinc-200 rounded-2xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                Road-Distance Delivery Pricing
              </p>
              <h3 className="font-display text-lg font-bold text-zinc-900 mt-0.5">
                Configure Rates &amp; Distance Brackets
              </h3>
              <p className="text-xs text-zinc-500 mt-1">
                Only active pricing system. Legacy flat barangay fees have been retired; all new orders calculate fees using actual road distance from each seller&apos;s GPS pin.
              </p>
            </div>
            {dirty && (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900">
                Unsaved
              </span>
            )}
          </div>

          {(
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Base Fee (₱)</span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step="1"
                    value={draft.baseFee}
                    onChange={(e) => updateDraft('baseFee', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Included km</span>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step="0.5"
                    value={draft.baseKmIncluded}
                    onChange={(e) => updateDraft('baseKmIncluded', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Per Extra km (₱)</span>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    step="1"
                    value={draft.perKmRate}
                    onChange={(e) => updateDraft('perKmRate', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Min Fee (₱)</span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step="1"
                    value={draft.minDeliveryFee}
                    onChange={(e) => updateDraft('minDeliveryFee', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Max Fee (₱)</span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    step="1"
                    value={draft.maxDeliveryFee}
                    onChange={(e) => updateDraft('maxDeliveryFee', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Max Distance (km)</span>
                  <input
                    type="number"
                    min={0.5}
                    max={50}
                    step="0.5"
                    value={draft.maxDeliveryDistanceKm}
                    onChange={(e) => updateDraft('maxDeliveryDistanceKm', Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </label>
              </div>

              {/* Distance Brackets Toggle & Editor */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.useDistanceBrackets}
                      onChange={(e) => updateDraft('useDistanceBrackets', e.target.checked)}
                      className="w-4 h-4 accent-[#991B1B]"
                    />
                    <span className="text-xs font-bold text-zinc-900">
                      Use Distance Brackets Instead of Base + Per-km Formula
                    </span>
                  </label>
                  {draft.useDistanceBrackets && (
                    <button
                      type="button"
                      onClick={addBracket}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#141416] text-amber-300 text-[11px] font-bold hover:bg-zinc-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Bracket
                    </button>
                  )}
                </div>

                {draft.useDistanceBrackets && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase tracking-wider text-zinc-500 px-1">
                      <span className="col-span-3">Min km</span>
                      <span className="col-span-3">Max km</span>
                      <span className="col-span-4">Fee (₱)</span>
                      <span className="col-span-2" />
                    </div>
                    {draft.distanceBrackets.map((br, idx) => (
                      <div key={br.id} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step="0.5"
                          value={br.minKm}
                          onChange={(e) => updateBracket(idx, 'minKm', Number(e.target.value))}
                          className={`${INPUT_CLS} col-span-3`}
                        />
                        <input
                          type="number"
                          min={0.5}
                          max={50}
                          step="0.5"
                          value={br.maxKm}
                          onChange={(e) => updateBracket(idx, 'maxKm', Number(e.target.value))}
                          className={`${INPUT_CLS} col-span-3`}
                        />
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          step="1"
                          value={br.fee}
                          onChange={(e) => updateBracket(idx, 'fee', Number(e.target.value))}
                          className={`${INPUT_CLS} col-span-4`}
                        />
                        <button
                          type="button"
                          onClick={() => removeBracket(idx)}
                          disabled={draft.distanceBrackets.length <= 1}
                          aria-label="Remove bracket"
                          className="col-span-2 min-h-[42px] flex items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-500 hover:text-red-600 hover:border-red-200 disabled:opacity-35"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sample Fee Preview */}
              <div className="rounded-xl border border-zinc-200 bg-white p-3.5 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Live Road-Distance Fee Preview
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {previewDistances.map((km) => {
                    const calc = calculateDistanceDeliveryFee({
                      distanceKm: km,
                      settings: draft,
                    });
                    return (
                      <div
                        key={km}
                        className={`rounded-lg p-2 text-center border ${
                          calc.allowed
                            ? 'bg-zinc-50 border-zinc-200'
                            : 'bg-red-50 border-red-200'
                        }`}
                      >
                        <p className="text-[10px] font-semibold text-zinc-500">{km.toFixed(1)} km</p>
                        <p
                          className={`text-xs font-bold font-mono-num mt-0.5 ${
                            calc.allowed ? 'text-zinc-900' : 'text-red-700'
                          }`}
                        >
                          {calc.allowed ? formatPHP(calc.fee) : 'Blocked'}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Flagship Hub GPS Origin */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-zinc-800">Flagship Hub GPS Origin</p>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1 ${
                  hubInside
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {hubInside ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> Inside Bailen
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" /> Outside Bailen
                  </>
                )}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-zinc-600">Latitude</span>
                <input
                  type="number"
                  step="0.000001"
                  value={draft.flagshipStoreLat}
                  onChange={(e) => updateDraft('flagshipStoreLat', Number(e.target.value))}
                  className={INPUT_CLS}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-zinc-600">Longitude</span>
                <input
                  type="number"
                  step="0.000001"
                  value={draft.flagshipStoreLng}
                  onChange={(e) => updateDraft('flagshipStoreLng', Number(e.target.value))}
                  className={INPUT_CLS}
                />
              </label>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || !hubInside}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving Pricing Settings...' : 'Save Delivery Coverage Settings'}
          </button>
        </form>

        {/* Interactive Coverage Map + Seller & Delivery Distances */}
        <div className="xl:col-span-6 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                Live Coverage Map
              </p>
              <h3 className="font-display text-lg font-bold text-zinc-900 mt-0.5">
                Official Boundary, Sellers &amp; Customer Pins
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
              <span className="px-2 py-1 rounded-md bg-red-50 text-red-800 border border-red-200">
                Hub (1)
              </span>
              <span className="px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                Stores ({mappedStores.length})
              </span>
              <span className="px-2 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                Orders ({recentCustomerPins.length})
              </span>
            </div>
          </div>

          {outsideStoresCount > 0 && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>{outsideStoresCount}</strong> store pin(s) fall outside General Emilio Aguinaldo. Please review their GPS coordinates in Store Management.
              </span>
            </div>
          )}

          <div className="relative w-full h-[310px] rounded-2xl overflow-hidden border border-zinc-200 bg-zinc-100">
            {GOOGLE_MAPS_API_KEY ? (
              <GoogleMap
                id={mapId}
                mapId="DEMO_MAP_ID"
                defaultCenter={BAILEN_MUNICIPAL_CENTER}
                defaultZoom={13}
                gestureHandling="greedy"
                streetViewControl={false}
                fullscreenControl={false}
                internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                style={{ width: '100%', height: '100%' }}
              >
                <BailenPolygonOverlay mapId={mapId} />
                <AdvancedMarker
                  position={{ lat: draft.flagshipStoreLat, lng: draft.flagshipStoreLng }}
                  title="Flagship Hub"
                  onClick={() => setSelectedMapLabel('Flagship Hub (Bailen Food Hub Origin)')}
                >
                  <Pin background="#991B1B" borderColor="#FEF3C7" glyphColor="#FEF3C7" scale={1.15} />
                </AdvancedMarker>
                {mappedStores.map((s) => (
                  <AdvancedMarker
                    key={s.storeId}
                    position={{ lat: s.latitude!, lng: s.longitude! }}
                    title={`${s.name} — Brgy. ${formatBailenBarangayDisplay(s.barangay)}`}
                    onClick={() =>
                      setSelectedMapLabel(
                        `Store: ${s.name} (Brgy. ${formatBailenBarangayDisplay(s.barangay)})${s.insideBailen ? ' · Verified inside Bailen' : ' · OUTSIDE BAILEN'}`
                      )
                    }
                  >
                    <Pin
                      background={s.insideBailen ? '#D97706' : '#DC2626'}
                      borderColor="#FFFFFF"
                      glyphColor="#FFFFFF"
                      scale={0.95}
                    />
                  </AdvancedMarker>
                ))}
                {recentCustomerPins.map((p) => (
                  <AdvancedMarker
                    key={p.id}
                    position={{ lat: p.lat, lng: p.lng }}
                    title={`${p.orderNumber} — ${p.barangay}`}
                    onClick={() =>
                      setSelectedMapLabel(
                        `Order ${p.orderNumber} → Brgy. ${p.barangay} · ${p.distanceKm !== null ? `${formatDistanceKm(p.distanceKm)} road distance` : 'Distance N/A'} · ${formatPHP(p.deliveryFee)}`
                      )
                    }
                  >
                    <Pin
                      background={p.insideBailen ? '#2563EB' : '#7F1D1D'}
                      borderColor="#FFFFFF"
                      glyphColor="#FFFFFF"
                      scale={0.75}
                    />
                  </AdvancedMarker>
                ))}
              </GoogleMap>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center text-zinc-600 gap-2">
                <MapPin className="w-7 h-7 text-amber-600" />
                <p className="text-xs font-bold text-zinc-800">
                  Interactive map requires VITE_GOOGLE_MAPS_API_KEY
                </p>
                <p className="text-[11px] text-zinc-500 max-w-xs">
                  Strict 90-point Bailen boundary validation and real road-distance fee calculation remain fully active.
                </p>
              </div>
            )}
          </div>

          {selectedMapLabel && (
            <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-800">
              {selectedMapLabel}
            </div>
          )}

          {/* Seller Store GPS & Recent Customer Distances */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-zinc-200 p-3 space-y-2 max-h-48 overflow-y-auto">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-amber-600" />
                Registered Sellers ({mappedStores.length})
              </p>
              {mappedStores.length === 0 ? (
                <p className="text-xs text-zinc-500">No store GPS pins registered yet.</p>
              ) : (
                mappedStores.map((s) => (
                  <div
                    key={s.storeId}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b border-zinc-100 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 truncate">{s.name}</p>
                      <p className="text-[10px] text-zinc-500 truncate">
                        Brgy. {formatBailenBarangayDisplay(s.barangay)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        s.insideBailen
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {s.insideBailen ? 'Valid' : 'Outside'}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl border border-zinc-200 p-3 space-y-2 max-h-48 overflow-y-auto">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1.5">
                <Route className="w-3.5 h-3.5 text-blue-600" />
                Recent Order Distances ({recentCustomerPins.length})
              </p>
              {recentCustomerPins.length === 0 ? (
                <p className="text-xs text-zinc-500">No pinned customer orders yet.</p>
              ) : (
                recentCustomerPins.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b border-zinc-100 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 truncate">
                        {p.orderNumber} · {p.barangay}
                      </p>
                      <p className="text-[10px] text-zinc-500 truncate">{p.storeName}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-[11px] font-bold font-mono-num text-zinc-900">
                        {p.distanceKm !== null ? formatDistanceKm(p.distanceKm) : 'Legacy'}
                      </p>
                      <p className="text-[10px] text-zinc-500">{formatPHP(p.deliveryFee)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
