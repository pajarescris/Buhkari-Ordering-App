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

  const needsWarningAck =
    coverageValidation.status === 'outside_coverage' ||
    coverageValidation.status === 'barangay_mismatch';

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
                BUHKARI HOUSE • Bailen, Cavite Delivery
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
                  Selected Barangay: Brgy. {selectedBarangay}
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
                  Pin is inside BUHKARI HOUSE&apos;s General Emilio Aguinaldo (Bailen), Cavite delivery area.
                </span>
              </div>
            )}

            {needsWarningAck && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {coverageValidation.status === 'outside_coverage'
                        ? 'Location Warning: Pin May Be Outside Bailen Coverage'
                        : 'Location Warning: Pin May Differ From Selected Barangay'}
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
                    I have verified this pin position and confirm it marks my exact delivery drop-off
                    for{' '}
                    <strong>
                      Brgy. {selectedBarangay || 'selected barangay'}, General Emilio Aguinaldo (Bailen), Cavite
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
            disabled={needsWarningAck && !outsideWarningVerified}
            onClick={() => {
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
            Confirm Location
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
