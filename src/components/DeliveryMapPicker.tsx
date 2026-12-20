/// <reference types="google.maps" />
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Search,
  Store,
  User,
  X,
} from 'lucide-react';
import {
  BAILEN_DEFAULT_CENTER,
  GMP_ATTRIBUTION_IDS,
  GOOGLE_MAPS_API_KEY,
  buildGoogleMapsNavigationUrl,
  buildGoogleMapsPinUrl,
  formatCoordinates,
  reverseGeocodeCoordinates,
  validatePinAgainstBailenCoverage,
  type ReverseGeocodeResult,
} from '../lib/maps';
import { formatBailenBarangayDisplay, OUTSIDE_SERVICE_AREA_MESSAGE } from '../lib/bailen';
import { BAILEN_MUNICIPAL_POLYGON } from '../lib/deliveryCoverage';

export interface ConfirmedPinPayload {
  latitude: number;
  longitude: number;
  mapAddress: string;
  locationConfirmed: true;
  locationUpdatedAt: string;
}

interface DeliveryLocationPickerModalProps {
  open: boolean;
  initialLat?: number | null;
  initialLng?: number | null;
  initialMapAddress?: string;
  selectedBarangay: string;
  onClose: () => void;
  onConfirm: (payload: ConfirmedPinPayload) => void;
}

interface AutocompleteItem {
  id: string;
  mainText: string;
  secondaryText: string;
  prediction: google.maps.places.PlacePrediction;
}

function MapPanController({
  target,
  zoom,
  mapId,
}: {
  target: { lat: number; lng: number } | null;
  zoom?: number;
  mapId: string;
}) {
  const map = useMap(mapId);
  useEffect(() => {
    if (!map || !target) return;
    map.panTo(target);
    if (typeof zoom === 'number') {
      map.setZoom(zoom);
    }
  }, [map, target, zoom]);
  return null;
}

function BailenBoundaryOverlay({ mapId }: { mapId: string }) {
  const map = useMap(mapId);
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Polygon) return;
    const polygon = new google.maps.Polygon({
      paths: BAILEN_MUNICIPAL_POLYGON.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: '#991B1B',
      strokeOpacity: 0.9,
      strokeWeight: 2.5,
      fillColor: '#F59E0B',
      fillOpacity: 0.08,
      clickable: false,
      zIndex: 1,
    });
    polygon.setMap(map);
    return () => {
      polygon.setMap(null);
    };
  }, [map]);
  return null;
}

export function DeliveryLocationPickerModal({
  open,
  initialLat,
  initialLng,
  initialMapAddress = '',
  selectedBarangay,
  onClose,
  onConfirm,
}: DeliveryLocationPickerModalProps) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const reverseReqIdRef = useRef(0);
  const didAutoPromptGpsRef = useRef(false);

  const hasInitial =
    typeof initialLat === 'number' &&
    typeof initialLng === 'number' &&
    Number.isFinite(initialLat) &&
    Number.isFinite(initialLng);

  const [pin, setPin] = useState<{ lat: number; lng: number }>(() =>
    hasInitial
      ? { lat: Number(initialLat!.toFixed(6)), lng: Number(initialLng!.toFixed(6)) }
      : { ...BAILEN_DEFAULT_CENTER }
  );
  const [panRequest, setPanRequest] = useState<{
    target: { lat: number; lng: number };
    zoom?: number;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<AutocompleteItem[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsNotice, setGpsNotice] = useState('');

  const [geocoding, setGeocoding] = useState(false);
  const [geocodeResult, setGeocodeResult] = useState<ReverseGeocodeResult | null>(null);
  const [mapAddress, setMapAddress] = useState(initialMapAddress);
  const [outsideWarningVerified, setOutsideWarningVerified] = useState(false);

  // Sync pin state when modal opens
  useEffect(() => {
    if (!open) {
      didAutoPromptGpsRef.current = false;
      return;
    }
    const startCoords = hasInitial
      ? { lat: Number(initialLat!.toFixed(6)), lng: Number(initialLng!.toFixed(6)) }
      : { ...BAILEN_DEFAULT_CENTER };
    setPin(startCoords);
    setPanRequest({ target: startCoords, zoom: hasInitial ? 17 : 14 });
    setMapAddress(initialMapAddress || '');
    setSearchQuery('');
    setSuggestions([]);
    setShowSuggestions(false);
    setGpsNotice('');
    setOutsideWarningVerified(false);
  }, [open, hasInitial, initialLat, initialLng, initialMapAddress]);

  const runReverseGeocode = useCallback(async (lat: number, lng: number) => {
    const reqId = ++reverseReqIdRef.current;
    setGeocoding(true);
    try {
      const result = await reverseGeocodeCoordinates(lat, lng);
      if (reqId !== reverseReqIdRef.current) return;
      setGeocodeResult(result);
      if (result.formattedAddress) {
        setMapAddress(result.formattedAddress);
      }
    } finally {
      if (reqId === reverseReqIdRef.current) {
        setGeocoding(false);
      }
    }
  }, []);

  // Debounced reverse geocode whenever pin moves while modal is open
  useEffect(() => {
    if (!open) return;
    setOutsideWarningVerified(false);
    const timer = window.setTimeout(() => {
      void runReverseGeocode(pin.lat, pin.lng);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [open, pin.lat, pin.lng, runReverseGeocode]);

  // Modern Places Autocomplete (New) — debounced, session-token-backed, biased to Bailen Cavite
  useEffect(() => {
    if (!open || !placesLib) return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSearchingPlaces(false);
      return;
    }

    let cancelled = false;
    setSearchingPlaces(true);

    const timer = window.setTimeout(async () => {
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const response = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['ph'],
          origin: BAILEN_DEFAULT_CENTER,
          locationBias: {
            center: BAILEN_DEFAULT_CENTER,
            radius: 15000,
          },
        });
        if (cancelled) return;
        const nextItems: AutocompleteItem[] = (response.suggestions || [])
          .filter((s: google.maps.places.AutocompleteSuggestion) => Boolean(s.placePrediction))
          .map((s: google.maps.places.AutocompleteSuggestion, idx: number) => {
            const pred = s.placePrediction!;
            return {
              id: pred.placeId || `pred-${idx}`,
              mainText: pred.mainText?.text || pred.text?.text || '',
              secondaryText: pred.secondaryText?.text || '',
              prediction: pred,
            };
          });
        setSuggestions(nextItems);
        setShowSuggestions(true);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('Quota')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setSuggestions([]);
      } finally {
        if (!cancelled) setSearchingPlaces(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, placesLib, searchQuery]);

  const handleSelectSuggestion = async (item: AutocompleteItem) => {
    setShowSuggestions(false);
    setSearchQuery(
      item.secondaryText ? `${item.mainText}, ${item.secondaryText}` : item.mainText
    );
    try {
      const place = item.prediction.toPlace();
      await place.fetchFields({
        fields: ['location', 'formattedAddress', 'displayName'],
      });
      sessionTokenRef.current = null;
      if (place.location) {
        const next = {
          lat: Number(place.location.lat().toFixed(6)),
          lng: Number(place.location.lng().toFixed(6)),
        };
        setPin(next);
        setPanRequest({ target: next, zoom: 17 });
        if (place.formattedAddress) {
          setMapAddress(place.formattedAddress);
        }
        setGpsNotice('');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    }
  };

  const handleUseCurrentLocation = useCallback((silentIfUnavailable = false) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!silentIfUnavailable) {
        setGpsNotice(
          'GPS is unavailable on this device. You can search above or tap/drag the pin directly on the map.'
        );
      }
      return;
    }

    setLocatingGps(true);
    setGpsNotice('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setPin(next);
        setPanRequest({ target: next, zoom: 17 });
        setLocatingGps(false);
        setGpsNotice('Approximate GPS position loaded. Drag the crimson pin to your exact house or gate.');
      },
      (err) => {
        setLocatingGps(false);
        if (silentIfUnavailable) {
          setGpsNotice(
            'GPS permission not granted—tap anywhere on the map or drag the pin to mark your exact delivery location.'
          );
          return;
        }
        if (err.code === err.PERMISSION_DENIED) {
          setGpsNotice(
            'Location permission was declined. No problem—search your street or tap/drag the pin manually on the map.'
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsNotice(
            'GPS lookup timed out. You can try again or tap/drag the pin manually on the map.'
          );
        } else {
          setGpsNotice(
            'Could not detect current GPS position. Please tap or drag the pin manually on the map.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 9000,
        maximumAge: 30000,
      }
    );
  }, []);

  // When opening for a brand-new address with no pin yet, gently request GPS once without forcing it
  useEffect(() => {
    if (open && !hasInitial && !didAutoPromptGpsRef.current) {
      didAutoPromptGpsRef.current = true;
      handleUseCurrentLocation(true);
    }
  }, [open, hasInitial, handleUseCurrentLocation]);

  const coverageValidation = useMemo(
    () => validatePinAgainstBailenCoverage(pin.lat, pin.lng, selectedBarangay, geocodeResult),
    [pin.lat, pin.lng, selectedBarangay, geocodeResult]
  );

  const isOutsideCoverage = coverageValidation.status === 'outside_coverage';
  const needsMismatchAck = coverageValidation.status === 'barangay_mismatch';

  if (!open) return null;

  const pickerMapId = 'buhkari-delivery-picker-map';

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl shadow-2xl border border-zinc-200 max-h-[94vh] flex flex-col overflow-hidden">
        {/* Royal Header */}
        <div className="bg-[#141416] text-white px-5 py-4 border-b border-amber-500/25 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-400 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
                Bailen Food Hub • Bailen, Cavite Delivery
              </p>
              <h3 className="font-display text-base sm:text-lg font-bold truncate">
                PIN YOUR DELIVERY LOCATION
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close map picker"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-3.5">
          {/* Search Bar & GPS Controls */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onFocus={() => {
                  if (suggestions.length > 0) setShowSuggestions(true);
                }}
                placeholder="Search street, barangay, or landmark in Bailen, Cavite..."
                className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/25 focus:border-[#991B1B] focus:bg-white"
              />
              {searchingPlaces ? (
                <Loader2 className="w-4 h-4 text-zinc-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              ) : searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSuggestions([]);
                    setShowSuggestions(false);
                  }}
                  aria-label="Clear search"
                  className="p-1 text-zinc-400 hover:text-zinc-700 absolute right-2 top-1/2 -translate-y-1/2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}

              {showSuggestions && suggestions.length > 0 && (
                <ul className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-zinc-200 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-zinc-100">
                  {suggestions.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => void handleSelectSuggestion(item)}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-amber-50/70 transition-colors flex items-start gap-2.5"
                      >
                        <MapPin className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-zinc-900 truncate">
                            {item.mainText}
                          </span>
                          {item.secondaryText && (
                            <span className="block text-[11px] text-zinc-500 truncate">
                              {item.secondaryText}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleUseCurrentLocation(false)}
                disabled={locatingGps}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#141416] hover:bg-zinc-800 disabled:opacity-60 text-amber-300 text-xs font-semibold transition-colors"
              >
                {locatingGps ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Crosshair className="w-4 h-4" />
                )}
                Current Location
              </button>
              <button
                type="button"
                onClick={() => {
                  const center = { ...BAILEN_DEFAULT_CENTER };
                  setPin(center);
                  setPanRequest({ target: center, zoom: 14 });
                }}
                title="Recenter map to General Emilio Aguinaldo (Bailen), Cavite"
                className="inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold transition-colors"
              >
                <Compass className="w-4 h-4 text-[#991B1B]" />
                Bailen
              </button>
            </div>
          </div>

          {gpsNotice && (
            <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-3.5 py-2 text-xs text-zinc-700 flex items-start gap-2">
              <Crosshair className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{gpsNotice}</span>
            </div>
          )}

          {/* Interactive Google Map Canvas */}
          <div className="relative w-full h-[320px] sm:h-[370px] rounded-2xl overflow-hidden border border-zinc-200 bg-zinc-100">
            {GOOGLE_MAPS_API_KEY ? (
              <>
                <GoogleMap
                  id={pickerMapId}
                  mapId="DEMO_MAP_ID"
                  defaultCenter={pin}
                  defaultZoom={hasInitial ? 17 : 14}
                  gestureHandling="greedy"
                  streetViewControl={false}
                  mapTypeControl={true}
                  fullscreenControl={false}
                  internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                  style={{ width: '100%', height: '100%' }}
                  onClick={(e) => {
                    const latLng = e.detail.latLng;
                    if (!latLng) return;
                    setPin({
                      lat: Number(latLng.lat.toFixed(6)),
                      lng: Number(latLng.lng.toFixed(6)),
                    });
                    setShowSuggestions(false);
                  }}
                >
                  <MapPanController
                    mapId={pickerMapId}
                    target={panRequest?.target ?? null}
                    zoom={panRequest?.zoom}
                  />
                  <BailenBoundaryOverlay mapId={pickerMapId} />
                  <AdvancedMarker
                    position={pin}
                    draggable={true}
                    title="Drag to your exact delivery entrance"
                    onDragEnd={(e) => {
                      const pos = e.latLng;
                      if (!pos) return;
                      setPin({
                        lat: Number(pos.lat().toFixed(6)),
                        lng: Number(pos.lng().toFixed(6)),
                      });
                    }}
                  >
                    <Pin
                      background="#991B1B"
                      borderColor="#F59E0B"
                      glyphColor="#FEF3C7"
                      scale={1.2}
                    />
                  </AdvancedMarker>
                </GoogleMap>

                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-10 bg-[#141416]/90 text-amber-200 border border-amber-500/35 px-3 py-1.5 rounded-full text-[11px] font-medium shadow-lg whitespace-nowrap">
                  Tap map or drag crimson pin to exact gate / house
                </div>
              </>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-600 gap-2">
                <AlertTriangle className="w-8 h-8 text-amber-500" />
                <p className="text-sm font-semibold text-zinc-900">Google Maps API Key Not Configured</p>
                <p className="text-xs max-w-sm">
                  Set <code className="font-mono bg-zinc-200 px-1 rounded">VITE_GOOGLE_MAPS_API_KEY</code> to load the interactive delivery map.
                </p>
              </div>
            )}
          </div>

          {/* Selected Coordinates & Reverse-Geocoded Address */}
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Selected GPS Pin
                </span>
                <span className="font-mono text-xs font-semibold text-zinc-900 bg-white border border-zinc-200 px-2 py-0.5 rounded-lg">
                  {formatCoordinates(pin.lat, pin.lng)}
                </span>
              </div>
              {selectedBarangay && (
                <span className="text-[11px] font-semibold text-zinc-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                  Selected Barangay: Brgy. {formatBailenBarangayDisplay(selectedBarangay)}
                </span>
              )}
            </div>

            <div className="text-xs text-zinc-700 flex items-start gap-2">
              <MapPin className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Selected Map Address
                </p>
                {geocoding ? (
                  <p className="text-xs text-zinc-500 inline-flex items-center gap-1.5 mt-0.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Looking up address for pin...
                  </p>
                ) : mapAddress ? (
                  <p className="text-xs font-medium text-zinc-900 mt-0.5">{mapAddress}</p>
                ) : (
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Pin placed at {formatCoordinates(pin.lat, pin.lng)} (Bailen, Cavite)
                  </p>
                )}
              </div>
            </div>

            {/* Coverage Validation Status */}
            {coverageValidation.status === 'valid' && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Pin is inside Bailen Food Hub&apos;s General Emilio Aguinaldo (Bailen), Cavite delivery area.
                </span>
              </div>
            )}

            {isOutsideCoverage && (
              <div className="rounded-xl bg-red-50 border border-red-300 p-3 space-y-1.5">
                <div className="flex items-start gap-2 text-xs text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Outside Delivery Service Area</p>
                    <p className="mt-0.5 leading-relaxed">{OUTSIDE_SERVICE_AREA_MESSAGE}</p>
                    <p className="mt-1 text-[11px] text-red-700">
                      Please drag the pin inside the outlined boundary of General Emilio Aguinaldo (Bailen), Cavite to continue.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {needsMismatchAck && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      Location Warning: Pin May Differ From Selected Barangay
                    </p>
                    <p className="mt-0.5 leading-relaxed">{coverageValidation.warningMessage}</p>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 cursor-pointer bg-white/80 rounded-lg px-3 py-2 border border-amber-200">
                  <input
                    type="checkbox"
                    checked={outsideWarningVerified}
                    onChange={(e) => setOutsideWarningVerified(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-[#991B1B] focus:ring-[#991B1B]"
                  />
                  <span className="text-xs font-medium text-zinc-800">
                    I confirm this pin is inside{' '}
                    <strong>
                      Brgy. {formatBailenBarangayDisplay(selectedBarangay) || 'selected barangay'}, General Emilio Aguinaldo (Bailen), Cavite
                    </strong>
                    .
                  </span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-zinc-200 bg-white flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-zinc-200 text-zinc-700 hover:bg-zinc-50 text-sm font-semibold transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isOutsideCoverage || (needsMismatchAck && !outsideWarningVerified)}
            onClick={() => {
              if (isOutsideCoverage) return;
              onConfirm({
                latitude: pin.lat,
                longitude: pin.lng,
                mapAddress:
                  mapAddress.trim() ||
                  `Pinned Location (${formatCoordinates(pin.lat, pin.lng)})`,
                locationConfirmed: true,
                locationUpdatedAt: new Date().toISOString(),
              });
            }}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-bold shadow-sm transition-colors"
          >
            <CheckCircle2 className="w-4 h-4" />
            {isOutsideCoverage ? 'Outside Bailen Boundary' : 'Confirm Location'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface OrderLocationMapCardProps {
  latitude: number;
  longitude: number;
  mapAddress?: string;
  customerName?: string;
  fullAddressLine?: string;
  barangay?: string;
  landmark?: string;
  instructions?: string;
  mode: 'admin' | 'rider';
  darkTheme?: boolean;
  onOpenFullMap?: () => void;
}

export function OrderLocationMapCard({
  latitude,
  longitude,
  mapAddress,
  customerName,
  mode,
  darkTheme = false,
  onOpenFullMap,
}: OrderLocationMapCardProps) {
  const position = useMemo(
    () => ({ lat: Number(latitude.toFixed(6)), lng: Number(longitude.toFixed(6)) }),
    [latitude, longitude]
  );
  const googleMapsUrl =
    mode === 'rider'
      ? buildGoogleMapsNavigationUrl(position.lat, position.lng)
      : buildGoogleMapsPinUrl(position.lat, position.lng);

  return (
    <div
      className={
        darkTheme
          ? 'rounded-2xl border border-amber-500/30 bg-[#1B1B1F] overflow-hidden'
          : 'rounded-2xl border border-zinc-200 bg-white overflow-hidden'
      }
    >
      <div className="w-full h-[210px] sm:h-[240px] relative bg-zinc-900">
        {GOOGLE_MAPS_API_KEY ? (
          <GoogleMap
            mapId="DEMO_MAP_ID"
            center={position}
            defaultZoom={16}
            gestureHandling="cooperative"
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            style={{ width: '100%', height: '100%' }}
          >
            <AdvancedMarker
              position={position}
              title={customerName ? `${customerName} Delivery Pin` : 'Customer Delivery Pin'}
            >
              <Pin
                background="#991B1B"
                borderColor="#F59E0B"
                glyphColor="#FEF3C7"
                scale={1.15}
              />
            </AdvancedMarker>
          </GoogleMap>
        ) : (
          <div className="w-full h-full flex items-center justify-center p-4 text-xs text-zinc-400">
            Interactive map unavailable — use coordinates below to open Google Maps.
          </div>
        )}
      </div>

      <div className="p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p
              className={`text-[10px] font-bold uppercase tracking-wider ${
                darkTheme ? 'text-amber-400' : 'text-zinc-400'
              }`}
            >
              Saved Customer Pin Coordinates
            </p>
            <p
              className={`font-mono text-xs font-semibold mt-0.5 ${
                darkTheme ? 'text-white' : 'text-zinc-900'
              }`}
            >
              {formatCoordinates(position.lat, position.lng)}
            </p>
            {mapAddress && (
              <p
                className={`text-xs mt-1 line-clamp-2 ${
                  darkTheme ? 'text-zinc-300' : 'text-zinc-600'
                }`}
              >
                {mapAddress}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {onOpenFullMap && (
            <button
              type="button"
              onClick={onOpenFullMap}
              className={
                darkTheme
                  ? 'flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-bold transition-colors'
                  : 'flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#141416] hover:bg-zinc-800 text-amber-300 text-xs font-bold transition-colors'
              }
            >
              <MapPin className="w-4 h-4" />
              {mode === 'admin' ? 'VIEW CUSTOMER LOCATION' : 'VIEW LOCATION ON MAP'}
            </button>
          )}

          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={
              mode === 'rider'
                ? 'flex-1 min-w-[160px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white text-xs font-bold shadow-md transition-all'
                : 'flex-1 min-w-[160px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold transition-colors'
            }
          >
            {mode === 'rider' ? (
              <>
                <Navigation className="w-4 h-4" />
                NAVIGATE TO CUSTOMER
              </>
            ) : (
              <>
                <ExternalLink className="w-4 h-4" />
                OPEN IN GOOGLE MAPS
              </>
            )}
          </a>
        </div>
      </div>
    </div>
  );
}

interface OrderLocationMapModalProps {
  open: boolean;
  onClose: () => void;
  orderNumber: string;
  customerName: string;
  mobileNumber: string;
  addressSummary: string;
  barangay: string;
  landmark?: string;
  instructions?: string;
  latitude: number;
  longitude: number;
  mapAddress?: string;
  mode: 'admin' | 'rider';
}

export function OrderLocationMapModal({
  open,
  onClose,
  orderNumber,
  customerName,
  mobileNumber,
  addressSummary,
  barangay,
  landmark,
  instructions,
  latitude,
  longitude,
  mapAddress,
  mode,
}: OrderLocationMapModalProps) {
  const position = useMemo(
    () => ({ lat: Number(latitude.toFixed(6)), lng: Number(longitude.toFixed(6)) }),
    [latitude, longitude]
  );

  if (!open) return null;

  const googleMapsUrl =
    mode === 'rider'
      ? buildGoogleMapsNavigationUrl(position.lat, position.lng)
      : buildGoogleMapsPinUrl(position.lat, position.lng);

  return (
    <div className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-[#141416] text-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-amber-500/30 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
              {orderNumber} • Customer Delivery Pin
            </p>
            <h3 className="font-display text-base sm:text-lg font-bold truncate">
              {customerName} — Brgy. {barangay}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer map"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="w-full h-[340px] sm:h-[400px] bg-zinc-900 relative">
          {GOOGLE_MAPS_API_KEY ? (
            <GoogleMap
              mapId="DEMO_MAP_ID"
              center={position}
              defaultZoom={17}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={true}
              fullscreenControl={false}
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <AdvancedMarker position={position} title={`${customerName} Delivery Pin`}>
                <Pin
                  background="#991B1B"
                  borderColor="#F59E0B"
                  glyphColor="#FEF3C7"
                  scale={1.3}
                />
              </AdvancedMarker>
            </GoogleMap>
          ) : (
            <div className="w-full h-full flex items-center justify-center p-6 text-sm text-zinc-400">
              Interactive map unavailable without API key. Use the navigation button below.
            </div>
          )}
        </div>

        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto">
          <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">{customerName}</span>
              <span className="font-mono text-amber-300">{mobileNumber}</span>
            </div>
            <p className="text-zinc-300">{addressSummary}</p>
            {landmark && (
              <p className="text-zinc-400">
                <strong className="text-zinc-200">Landmark:</strong> {landmark}
              </p>
            )}
            {instructions && (
              <p className="text-amber-200">
                <strong>Delivery Notes:</strong> {instructions}
              </p>
            )}
            <div className="pt-1.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-400">GPS Coordinates:</span>
              <span className="font-mono text-amber-300 font-semibold">
                {formatCoordinates(position.lat, position.lng)}
              </span>
            </div>
            {mapAddress && (
              <p className="text-[11px] text-zinc-400">
                <strong className="text-zinc-300">Map Pin Address:</strong> {mapAddress}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white text-sm font-bold shadow-lg transition-all"
            >
              {mode === 'rider' ? (
                <>
                  <Navigation className="w-4 h-4" />
                  NAVIGATE TO CUSTOMER
                </>
              ) : (
                <>
                  <ExternalLink className="w-4 h-4" />
                  OPEN IN GOOGLE MAPS
                </>
              )}
            </a>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-sm font-semibold transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// === Rider Dual-Pin Interactive Map (Seller Pickup + Customer Delivery) ===

export type RiderMapFocusTarget = 'both' | 'pickup' | 'delivery';

export interface RiderMapEndpointInfo {
  label: string;
  address: string;
  mapAddress?: string;
  latitude: number | null;
  longitude: number | null;
}

function DualPinCameraController({
  mapId,
  focusTarget,
  pickupLat,
  pickupLng,
  deliveryLat,
  deliveryLng,
}: {
  mapId: string;
  focusTarget: RiderMapFocusTarget;
  pickupLat: number | null;
  pickupLng: number | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
}) {
  const map = useMap(mapId);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const hasPickup = pickupLat !== null && pickupLng !== null;
    const hasDelivery = deliveryLat !== null && deliveryLng !== null;

    if (focusTarget === 'pickup' && hasPickup) {
      map.panTo({ lat: pickupLat, lng: pickupLng });
      map.setZoom(17);
      return;
    }
    if (focusTarget === 'delivery' && hasDelivery) {
      map.panTo({ lat: deliveryLat, lng: deliveryLng });
      map.setZoom(17);
      return;
    }
    if (hasPickup && hasDelivery) {
      const sameSpot =
        Math.abs(pickupLat - deliveryLat) < 0.0001 &&
        Math.abs(pickupLng - deliveryLng) < 0.0001;
      if (sameSpot) {
        map.panTo({ lat: pickupLat, lng: pickupLng });
        map.setZoom(16);
      } else {
        const bounds = new google.maps.LatLngBounds();
        bounds.extend({ lat: pickupLat, lng: pickupLng });
        bounds.extend({ lat: deliveryLat, lng: deliveryLng });
        map.fitBounds(bounds, { top: 44, right: 44, bottom: 44, left: 44 });
      }
      return;
    }
    if (hasPickup) {
      map.panTo({ lat: pickupLat, lng: pickupLng });
      map.setZoom(16);
    } else if (hasDelivery) {
      map.panTo({ lat: deliveryLat, lng: deliveryLng });
      map.setZoom(16);
    }
  }, [map, focusTarget, pickupLat, pickupLng, deliveryLat, deliveryLng]);

  return null;
}

interface RiderDualLocationMapCardProps {
  orderNumber: string;
  pickup: RiderMapEndpointInfo;
  delivery: RiderMapEndpointInfo;
  focusTarget?: RiderMapFocusTarget;
  onChangeFocus?: (target: RiderMapFocusTarget) => void;
  onOpenFullMap?: (focus: RiderMapFocusTarget) => void;
}

export function RiderDualLocationMapCard({
  orderNumber,
  pickup,
  delivery,
  focusTarget = 'both',
  onChangeFocus,
  onOpenFullMap,
}: RiderDualLocationMapCardProps) {
  const [internalFocus, setInternalFocus] = useState<RiderMapFocusTarget>(focusTarget);

  useEffect(() => {
    setInternalFocus(focusTarget);
  }, [focusTarget]);

  const activeFocus = onChangeFocus ? focusTarget : internalFocus;
  const setFocus = (next: RiderMapFocusTarget) => {
    if (onChangeFocus) onChangeFocus(next);
    else setInternalFocus(next);
  };

  const hasPickup = pickup.latitude !== null && pickup.longitude !== null;
  const hasDelivery = delivery.latitude !== null && delivery.longitude !== null;
  const mapInstanceId = useMemo(
    () => `rider_dual_card_${orderNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    [orderNumber]
  );

  const initialCenter = useMemo(() => {
    if (activeFocus === 'pickup' && hasPickup) {
      return { lat: pickup.latitude!, lng: pickup.longitude! };
    }
    if (activeFocus === 'delivery' && hasDelivery) {
      return { lat: delivery.latitude!, lng: delivery.longitude! };
    }
    if (hasPickup && hasDelivery) {
      return {
        lat: Number(((pickup.latitude! + delivery.latitude!) / 2).toFixed(6)),
        lng: Number(((pickup.longitude! + delivery.longitude!) / 2).toFixed(6)),
      };
    }
    if (hasPickup) return { lat: pickup.latitude!, lng: pickup.longitude! };
    if (hasDelivery) return { lat: delivery.latitude!, lng: delivery.longitude! };
    return null;
  }, [
    activeFocus,
    hasPickup,
    hasDelivery,
    pickup.latitude,
    pickup.longitude,
    delivery.latitude,
    delivery.longitude,
  ]);

  const pickupNavUrl = hasPickup
    ? buildGoogleMapsNavigationUrl(pickup.latitude!, pickup.longitude!)
    : null;
  const deliveryNavUrl = hasDelivery
    ? buildGoogleMapsNavigationUrl(delivery.latitude!, delivery.longitude!)
    : null;

  return (
    <div className="rounded-2xl overflow-hidden border border-zinc-800 bg-[#141416] shadow-lg">
      {/* Header & Pin Switcher */}
      <div className="px-4 py-3 border-b border-zinc-800/90 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Pickup &amp; Delivery Route Map
            </p>
            <p className="text-[11px] text-zinc-400 truncate">
              {hasPickup && hasDelivery
                ? 'Showing exact Seller Pickup & Customer Delivery pins'
                : hasPickup
                  ? 'Showing exact Seller Pickup pin (Customer pin unavailable)'
                  : hasDelivery
                    ? 'Showing exact Customer Delivery pin (Seller pin unavailable)'
                    : 'No saved GPS pins — use saved addresses below'}
            </p>
          </div>
        </div>

        {(hasPickup || hasDelivery) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {hasPickup && hasDelivery && (
              <button
                type="button"
                onClick={() => setFocus('both')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  activeFocus === 'both'
                    ? 'bg-zinc-100 text-[#141416] border-zinc-100'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                }`}
              >
                Both Pins
              </button>
            )}
            {hasPickup && (
              <button
                type="button"
                onClick={() => setFocus('pickup')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1 ${
                  activeFocus === 'pickup'
                    ? 'bg-amber-500 text-[#141416] border-amber-400'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/40 hover:bg-amber-500/20'
                }`}
              >
                <Store className="w-3 h-3" />
                Pickup
              </button>
            )}
            {hasDelivery && (
              <button
                type="button"
                onClick={() => setFocus('delivery')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1 ${
                  activeFocus === 'delivery'
                    ? 'bg-[#991B1B] text-white border-red-400'
                    : 'bg-red-950/60 text-red-300 border-red-500/40 hover:bg-red-900/50'
                }`}
              >
                <User className="w-3 h-3" />
                Customer
              </button>
            )}
            {onOpenFullMap && (
              <button
                type="button"
                onClick={() => onOpenFullMap(activeFocus)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition-colors"
              >
                Expand Map
              </button>
            )}
          </div>
        )}
      </div>

      {/* Interactive Map Canvas (only rendered when at least one real saved coordinate exists) */}
      {initialCenter ? (
        <div className="w-full h-[240px] sm:h-[280px] bg-zinc-900 relative">
          {GOOGLE_MAPS_API_KEY ? (
            <GoogleMap
              id={mapInstanceId}
              mapId="DEMO_MAP_ID"
              defaultCenter={initialCenter}
              defaultZoom={hasPickup && hasDelivery ? 14 : 16}
              gestureHandling="cooperative"
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={false}
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <DualPinCameraController
                mapId={mapInstanceId}
                focusTarget={activeFocus}
                pickupLat={pickup.latitude}
                pickupLng={pickup.longitude}
                deliveryLat={delivery.latitude}
                deliveryLng={delivery.longitude}
              />

              {hasPickup && (
                <AdvancedMarker
                  position={{ lat: pickup.latitude!, lng: pickup.longitude! }}
                  title={`Seller Pickup: ${pickup.label}`}
                  onClick={() => setFocus('pickup')}
                >
                  <Pin
                    background="#D97706"
                    borderColor="#FEF3C7"
                    glyphColor="#141416"
                    scale={activeFocus === 'pickup' ? 1.25 : 1.1}
                  />
                </AdvancedMarker>
              )}

              {hasDelivery && (
                <AdvancedMarker
                  position={{ lat: delivery.latitude!, lng: delivery.longitude! }}
                  title={`Customer Delivery: ${delivery.label}`}
                  onClick={() => setFocus('delivery')}
                >
                  <Pin
                    background="#991B1B"
                    borderColor="#F59E0B"
                    glyphColor="#FEF3C7"
                    scale={activeFocus === 'delivery' ? 1.25 : 1.1}
                  />
                </AdvancedMarker>
              )}
            </GoogleMap>
          ) : (
            <div className="w-full h-full flex items-center justify-center p-4 text-xs text-zinc-400 text-center">
              Interactive map preview unavailable — use exact GPS coordinates &amp; Google Maps navigation buttons below.
            </div>
          )}

          {/* Pin Legend Overlay */}
          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="flex flex-wrap items-center gap-2 bg-[#141416]/90 backdrop-blur border border-zinc-700/80 rounded-lg px-2.5 py-1 text-[10px] font-bold">
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-amber-200" />
                Pickup{hasPickup ? '' : ' (No Pin)'}
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1.5 text-red-300">
                <span className="w-2.5 h-2.5 rounded-full bg-[#991B1B] border border-amber-400" />
                Customer{hasDelivery ? '' : ' (No Pin)'}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 bg-zinc-950/70 border-b border-zinc-800/80 text-xs text-amber-200/90 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-amber-300">
              Saved GPS coordinates are unavailable for both locations
            </p>
            <p className="text-zinc-300">
              No estimated or default map pins are shown. Follow the complete saved Seller Pickup and Customer Delivery addresses below.
            </p>
          </div>
        </div>
      )}

      {/* Coordinate Readout & Missing Pin Indicators */}
      <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        {/* Seller Pin Summary */}
        <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1">
              <Store className="w-3 h-3" />
              Seller Pickup Pin
            </span>
            {hasPickup ? (
              <span className="font-mono text-[10px] text-emerald-300">
                {formatCoordinates(pickup.latitude!, pickup.longitude!)}
              </span>
            ) : (
              <span className="text-[10px] font-bold text-amber-300">No Saved Pin</span>
            )}
          </div>
          {hasPickup ? (
            <p className="text-[11px] text-zinc-300 line-clamp-2">
              {pickup.mapAddress || pickup.address}
            </p>
          ) : (
            <p className="text-[11px] text-amber-200/80">
              Store map pin not saved. Use address: {pickup.address || 'Check store details'}
            </p>
          )}
          {pickupNavUrl && (
            <a
              href={pickupNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] font-extrabold transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" />
              Navigate to Store
            </a>
          )}
        </div>

        {/* Customer Pin Summary */}
        <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-red-300 flex items-center gap-1">
              <User className="w-3 h-3" />
              Customer Delivery Pin
            </span>
            {hasDelivery ? (
              <span className="font-mono text-[10px] text-emerald-300">
                {formatCoordinates(delivery.latitude!, delivery.longitude!)}
              </span>
            ) : (
              <span className="text-[10px] font-bold text-amber-300">No Saved Pin</span>
            )}
          </div>
          {hasDelivery ? (
            <p className="text-[11px] text-zinc-300 line-clamp-2">
              {delivery.mapAddress || delivery.address}
            </p>
          ) : (
            <p className="text-[11px] text-amber-200/80">
              Customer map pin not saved. Use address: {delivery.address || 'Check delivery details'}
            </p>
          )}
          {deliveryNavUrl && (
            <a
              href={deliveryNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-[11px] font-extrabold transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" />
              Navigate to Customer
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

interface RiderDualLocationMapModalProps {
  open: boolean;
  onClose: () => void;
  orderNumber: string;
  initialFocus: RiderMapFocusTarget;
  pickup: RiderMapEndpointInfo & {
    sellerName?: string;
    sellerPhone?: string;
    pickupInstructions?: string;
  };
  delivery: RiderMapEndpointInfo & {
    customerPhone?: string;
    barangay?: string;
    landmark?: string;
    instructions?: string;
  };
}

export function RiderDualLocationMapModal({
  open,
  onClose,
  orderNumber,
  initialFocus,
  pickup,
  delivery,
}: RiderDualLocationMapModalProps) {
  const [focusTarget, setFocusTarget] = useState<RiderMapFocusTarget>(initialFocus);

  useEffect(() => {
    if (open) {
      setFocusTarget(initialFocus);
    }
  }, [open, initialFocus]);

  if (!open) return null;

  const hasPickup = pickup.latitude !== null && pickup.longitude !== null;
  const hasDelivery = delivery.latitude !== null && delivery.longitude !== null;
  const mapInstanceId = `rider_dual_modal_${orderNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const defaultCenter =
    focusTarget === 'pickup' && hasPickup
      ? { lat: pickup.latitude!, lng: pickup.longitude! }
      : focusTarget === 'delivery' && hasDelivery
        ? { lat: delivery.latitude!, lng: delivery.longitude! }
        : hasPickup && hasDelivery
          ? {
              lat: Number(((pickup.latitude! + delivery.latitude!) / 2).toFixed(6)),
              lng: Number(((pickup.longitude! + delivery.longitude!) / 2).toFixed(6)),
            }
          : hasPickup
            ? { lat: pickup.latitude!, lng: pickup.longitude! }
            : hasDelivery
              ? { lat: delivery.latitude!, lng: delivery.longitude! }
              : null;

  const pickupNavUrl = hasPickup
    ? buildGoogleMapsNavigationUrl(pickup.latitude!, pickup.longitude!)
    : null;
  const deliveryNavUrl = hasDelivery
    ? buildGoogleMapsNavigationUrl(delivery.latitude!, delivery.longitude!)
    : null;

  return (
    <div className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-[#141416] text-white w-full sm:max-w-3xl rounded-t-3xl sm:rounded-3xl border border-amber-500/30 shadow-2xl overflow-hidden max-h-[94vh] flex flex-col">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
              {orderNumber} · Seller Pickup &amp; Customer Delivery Map
            </p>
            <h3 className="font-display text-base sm:text-lg font-bold truncate">
              {pickup.label} → {delivery.label}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close delivery route map"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Focus Switcher */}
        {(hasPickup || hasDelivery) && (
          <div className="px-5 py-2.5 bg-zinc-950/80 border-b border-white/10 flex flex-wrap items-center gap-2">
            {hasPickup && hasDelivery && (
              <button
                type="button"
                onClick={() => setFocusTarget('both')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  focusTarget === 'both'
                    ? 'bg-white text-[#141416] border-white'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                }`}
              >
                Show Both Pins
              </button>
            )}
            {hasPickup && (
              <button
                type="button"
                onClick={() => setFocusTarget('pickup')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                  focusTarget === 'pickup'
                    ? 'bg-amber-500 text-[#141416] border-amber-400'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/40'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                Focus Seller Pickup
              </button>
            )}
            {hasDelivery && (
              <button
                type="button"
                onClick={() => setFocusTarget('delivery')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                  focusTarget === 'delivery'
                    ? 'bg-[#991B1B] text-white border-red-400'
                    : 'bg-red-950/60 text-red-300 border-red-500/40'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                Focus Customer Delivery
              </button>
            )}
          </div>
        )}

        {/* Map Canvas */}
        <div className="w-full h-[320px] sm:h-[380px] bg-zinc-900 relative shrink-0">
          {defaultCenter && GOOGLE_MAPS_API_KEY ? (
            <GoogleMap
              id={mapInstanceId}
              mapId="DEMO_MAP_ID"
              defaultCenter={defaultCenter}
              defaultZoom={hasPickup && hasDelivery ? 14 : 17}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={true}
              fullscreenControl={false}
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <DualPinCameraController
                mapId={mapInstanceId}
                focusTarget={focusTarget}
                pickupLat={pickup.latitude}
                pickupLng={pickup.longitude}
                deliveryLat={delivery.latitude}
                deliveryLng={delivery.longitude}
              />
              {hasPickup && (
                <AdvancedMarker
                  position={{ lat: pickup.latitude!, lng: pickup.longitude! }}
                  title={`Seller Pickup: ${pickup.label}`}
                  onClick={() => setFocusTarget('pickup')}
                >
                  <Pin
                    background="#D97706"
                    borderColor="#FEF3C7"
                    glyphColor="#141416"
                    scale={1.3}
                  />
                </AdvancedMarker>
              )}
              {hasDelivery && (
                <AdvancedMarker
                  position={{ lat: delivery.latitude!, lng: delivery.longitude! }}
                  title={`Customer Delivery: ${delivery.label}`}
                  onClick={() => setFocusTarget('delivery')}
                >
                  <Pin
                    background="#991B1B"
                    borderColor="#F59E0B"
                    glyphColor="#FEF3C7"
                    scale={1.3}
                  />
                </AdvancedMarker>
              )}
            </GoogleMap>
          ) : (
            <div className="w-full h-full flex items-center justify-center p-6 text-sm text-zinc-400 text-center">
              {defaultCenter
                ? 'Interactive map unavailable without API key. Use the Google Maps navigation buttons below.'
                : 'No saved GPS coordinates are attached to this order. Follow the saved addresses below.'}
            </div>
          )}
        </div>

        {/* Details & Google Maps Navigation Buttons */}
        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-2xl bg-white/5 border border-amber-500/25 p-3.5 space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                1. Seller Pickup Location
              </p>
              <p className="font-bold text-white">{pickup.label}</p>
              {pickup.sellerName && <p className="text-zinc-300">Seller: {pickup.sellerName}</p>}
              <p className="text-zinc-300">{pickup.address}</p>
              {pickup.pickupInstructions && (
                <p className="text-amber-200">
                  <strong>Pickup Note:</strong> {pickup.pickupInstructions}
                </p>
              )}
              <p className="font-mono text-[11px] text-emerald-300 pt-1 border-t border-white/10">
                {hasPickup
                  ? `GPS: ${formatCoordinates(pickup.latitude!, pickup.longitude!)}`
                  : 'GPS Pin: Not saved — follow store address'}
              </p>
            </div>

            <div className="rounded-2xl bg-white/5 border border-red-500/25 p-3.5 space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                2. Customer Delivery Location
              </p>
              <p className="font-bold text-white">{delivery.label}</p>
              <p className="text-zinc-300">{delivery.address}</p>
              {delivery.landmark && (
                <p className="text-zinc-400">
                  <strong className="text-zinc-200">Landmark:</strong> {delivery.landmark}
                </p>
              )}
              {delivery.instructions && (
                <p className="text-amber-200">
                  <strong>Delivery Note:</strong> {delivery.instructions}
                </p>
              )}
              <p className="font-mono text-[11px] text-emerald-300 pt-1 border-t border-white/10">
                {hasDelivery
                  ? `GPS: ${formatCoordinates(delivery.latitude!, delivery.longitude!)}`
                  : 'GPS Pin: Not saved — follow customer address'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            {pickupNavUrl && (
              <a
                href={pickupNavUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#141416] text-xs font-extrabold transition-colors"
              >
                <Navigation className="w-4 h-4" />
                Navigate to Store (Google Maps)
              </a>
            )}
            {deliveryNavUrl && (
              <a
                href={deliveryNavUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white text-xs font-extrabold shadow-lg transition-all"
              >
                <Navigation className="w-4 h-4" />
                Navigate to Customer (Google Maps)
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-bold transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

