import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BAILEN_BARANGAYS } from '../lib/bailen';
import { uploadMarketplaceImage } from '../lib/marketplace';
import { submitRiderApplication } from '../lib/riderService';
import { FIELD_LIMITS, type RiderApplication } from '../types';
import { FoodImage } from './FoodImage';

interface RiderRegistrationModalProps {
  open: boolean;
  initialView?: 'form' | 'tracking';
  onClose: () => void;
  onRequireAuth: () => void;
  onOpenRiderPortal: () => void;
}

const VEHICLE_TYPES = ['Motorcycle', 'E-Bike / Scooter', 'Bicycle', 'Tricycle'] as const;

function formatAppDate(value: unknown): string {
  if (!value) return 'Just now';
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  return 'Recently';
}

export function RiderRegistrationModal({
  open,
  initialView = 'form',
  onClose,
  onRequireAuth,
  onOpenRiderPortal,
}: RiderRegistrationModalProps) {
  const { user, profile, isRider, riderProfile, riderApplications } = useAuth();

  const latestApp: RiderApplication | null = riderApplications[0] || null;
  const hasBlockingApp = Boolean(
    latestApp && (latestApp.status === 'PENDING' || latestApp.status === 'APPROVED')
  );

  const [view, setView] = useState<'form' | 'tracking'>(initialView);
  const [justSubmittedName, setJustSubmittedName] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [barangay, setBarangay] = useState<string>(BAILEN_BARANGAYS[0]);
  const [completeAddress, setCompleteAddress] = useState('');
  const [vehicleType, setVehicleType] = useState<string>(VEHICLE_TYPES[0]);
  const [plateNumber, setPlateNumber] = useState('');
  const [driversLicenseUrl, setDriversLicenseUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [uploadingLicense, setUploadingLicense] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setJustSubmittedName(null);
    if (initialView === 'tracking' || hasBlockingApp || isRider) {
      setView('tracking');
    } else {
      setView('form');
    }
  }, [open, initialView, hasBlockingApp, isRider]);

  useEffect(() => {
    if (!open) return;
    if (!fullName && (profile?.displayName || user?.displayName)) {
      setFullName(profile?.displayName || user?.displayName || '');
    }
    if (!phone && profile?.mobileNumber) {
      setPhone(profile.mobileNumber);
    }
  }, [open, profile, user, fullName, phone]);

  if (!open) return null;

  const applicantEmail = (user?.email || profile?.email || '').trim().toLowerCase();

  const handleUploadLicense = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingLicense(true);
    try {
      const fsUrl = await uploadMarketplaceImage(file, 'permit');
      setDriversLicenseUrl(fsUrl);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to upload license photo. Please try again.'
      );
    } finally {
      setUploadingLicense(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!applicantEmail) {
      setError(
        'An email-based Firebase account is required for Rider Portal sign-in. Please add or sign in with your email address.'
      );
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await submitRiderApplication({
        applicantUid: user.uid,
        email: applicantEmail,
        fullName,
        phone,
        barangay,
        completeAddress,
        vehicleType,
        plateNumber,
        driversLicenseUrl,
        notes,
      });
      setJustSubmittedName(fullName.trim());
      setView('tracking');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to submit rider application. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Apply as Bailen Delivery Rider"
    >
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-zinc-200 max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-[#141416] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#991B1B] border border-amber-400/40 flex items-center justify-center shrink-0">
              <Bike className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-400">
                Bailen Food Hub · Delivery Fleet
              </p>
              <h2 className="font-display text-base sm:text-lg font-bold text-white">
                {view === 'tracking' ? 'Rider Application Status' : 'Apply as Delivery Rider'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close rider application modal"
            className="w-9 h-9 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-sm text-zinc-800">
          {!user || !applicantEmail ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-center space-y-3">
              <Lock className="w-8 h-8 text-[#991B1B] mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-zinc-900">
                  Sign In with Email to Apply as a Rider
                </h3>
                <p className="text-xs text-zinc-600 leading-relaxed max-w-md mx-auto">
                  Your email address links directly to your Bailen Rider Portal login once approved
                  by Administration.
                </p>
              </div>
              <button
                type="button"
                onClick={onRequireAuth}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors"
              >
                <span>Sign In / Create Account</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : view === 'tracking' ? (
            <div className="space-y-4">
              {justSubmittedName && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-950 space-y-1">
                    <p className="font-bold text-sm">Rider Application Submitted!</p>
                    <p>
                      Thank you, <strong>{justSubmittedName}</strong>. Bailen Food Hub Admin will
                      review your application and activate your Rider Portal access.
                    </p>
                  </div>
                </div>
              )}

              {isRider && riderProfile ? (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      APPROVED RIDER
                    </span>
                    <span className="font-mono text-xs font-bold text-emerald-900">
                      {riderProfile.riderId || riderProfile.id}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    Your account <strong>{riderProfile.email}</strong> is active in the Bailen Food
                    Hub delivery fleet ({riderProfile.vehicleType} · {riderProfile.plateNumber}).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenRiderPortal();
                    }}
                    className="w-full min-h-[46px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Bike className="w-4 h-4" />
                    <span>Open Rider Delivery Portal</span>
                  </button>
                </div>
              ) : latestApp ? (
                <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                        latestApp.status === 'APPROVED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : latestApp.status === 'REJECTED'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {latestApp.status === 'PENDING' && <Clock className="w-3.5 h-3.5" />}
                      {latestApp.status === 'APPROVED' && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {latestApp.status === 'REJECTED' && (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      <span>{latestApp.status}</span>
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      Submitted {formatAppDate(latestApp.createdAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-zinc-500 block">Applicant</span>
                      <strong className="text-zinc-900">{latestApp.fullName}</strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Barangay</span>
                      <strong className="text-zinc-900">Brgy. {latestApp.barangay}</strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Vehicle</span>
                      <strong className="text-zinc-900">
                        {latestApp.vehicleType} ({latestApp.plateNumber})
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Mobile</span>
                      <strong className="text-zinc-900 font-mono-num">{latestApp.phone}</strong>
                    </div>
                  </div>

                  {latestApp.status === 'PENDING' && (
                    <p className="text-xs text-amber-900 bg-amber-100/70 rounded-xl p-3 leading-relaxed">
                      Your rider application is currently under review by Bailen Food Hub
                      Administration. Once approved, you can sign straight into the Rider Portal
                      with <strong>{latestApp.email}</strong>.
                    </p>
                  )}

                  {latestApp.status === 'REJECTED' && (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-900">
                        <strong>Reason:</strong>{' '}
                        {latestApp.rejectionReason || 'Please update your details and resubmit.'}
                      </div>
                      <button
                        type="button"
                        onClick={() => setView('form')}
                        className="w-full min-h-[44px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold"
                      >
                        Submit Updated Rider Application
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-zinc-200 p-5 text-center space-y-3">
                  <p className="text-xs text-zinc-600">
                    You have not submitted a rider application yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setView('form')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold"
                  >
                    Start Rider Application
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-950">
                Rider onboarding is open for all 14 barangays of General Emilio Aguinaldo (Bailen),
                Cavite ahead of our January 2027 official launch.
              </div>

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Full Name *</span>
                  <input
                    required
                    minLength={2}
                    maxLength={FIELD_LIMITS.displayName}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Juan Dela Cruz"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-xs sm:text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Mobile Number *</span>
                  <input
                    required
                    type="tel"
                    minLength={7}
                    maxLength={FIELD_LIMITS.mobileNumber}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0917 555 0199"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-xs sm:text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-zinc-700">
                  Rider Account Email (Linked to your sign-in)
                </span>
                <input
                  type="email"
                  disabled
                  value={applicantEmail}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-200 bg-zinc-100 text-xs sm:text-sm text-zinc-600"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Bailen Barangay *</span>
                  <select
                    required
                    value={barangay}
                    onChange={(e) => setBarangay(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 bg-white text-xs sm:text-sm focus:outline-none focus:border-[#991B1B]"
                  >
                    {BAILEN_BARANGAYS.map((b) => (
                      <option key={b} value={b}>
                        Brgy. {b}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Vehicle Type *</span>
                  <select
                    required
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 bg-white text-xs sm:text-sm focus:outline-none focus:border-[#991B1B]"
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Plate Number *</span>
                  <input
                    required
                    minLength={2}
                    maxLength={FIELD_LIMITS.plateNumber}
                    value={plateNumber}
                    onChange={(e) => setPlateNumber(e.target.value.toUpperCase())}
                    placeholder="ABC 1234 (or N/A)"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-xs sm:text-sm font-mono uppercase focus:outline-none focus:border-[#991B1B]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-zinc-700">Complete Home Address *</span>
                  <input
                    required
                    minLength={5}
                    maxLength={220}
                    value={completeAddress}
                    onChange={(e) => setCompleteAddress(e.target.value)}
                    placeholder="Purok / Street / Landmark"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-xs sm:text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>
              </div>

              {/* Optional Driver's License / ID upload */}
              <div className="rounded-xl border border-dashed border-zinc-300 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                    <FileText className="w-4 h-4 text-[#991B1B]" />
                    <span>Driver&apos;s License or Valid ID (Optional)</span>
                  </div>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-semibold">
                    {uploadingLicense ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{uploadingLicense ? 'Uploading...' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingLicense}
                      onChange={handleUploadLicense}
                      className="sr-only"
                    />
                  </label>
                </div>
                {driversLicenseUrl && (
                  <div className="w-32 h-20 rounded-lg overflow-hidden border border-zinc-200">
                    <FoodImage
                      src={driversLicenseUrl}
                      alt="Uploaded driver license"
                      aspectClass="w-full h-full"
                    />
                  </div>
                )}
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-zinc-700">
                  Delivery Experience / Availability Notes (Optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g., Full-time motorcycle rider familiar with all Bailen barangays..."
                  className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-xs sm:text-sm focus:outline-none focus:border-[#991B1B] resize-none"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 hover:bg-zinc-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || uploadingLicense}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{submitting ? 'Submitting Application...' : 'Submit Rider Application'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
