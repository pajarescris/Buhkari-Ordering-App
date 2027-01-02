import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  ShieldCheck,
  Store,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  BAILEN_BARANGAYS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  formatBailenBarangayDisplay,
} from '../lib/bailen';
import {
  resubmitStoreApplicationDocs,
  submitStoreApplication,
  uploadMarketplaceImage,
} from '../lib/marketplace';
import {
  DEFAULT_MAIN_CATEGORIES,
  getMainCategoryById,
  subscribeToMainCategories,
  validateSellerRegistrationCategories,
} from '../lib/marketplaceCategories';
import {
  DEFAULT_SELLER_TERMS_DOC,
  SELLER_TERMS_CHECKBOX_LABEL,
  canSubmitSellerRegistration,
  subscribeToPublishedSellerTerms,
} from '../lib/sellerLegal';
import {
  STORE_CATEGORIES,
  type MainProductCategory,
  type SellerTermsVersion,
  type StoreApplication,
} from '../types';
import { DeliveryLocationPickerModal, type ConfirmedPinPayload } from './DeliveryMapPicker';
import { FoodImage } from './FoodImage';

interface StoreRegistrationModalProps {
  open: boolean;
  initialView?: 'form' | 'tracking';
  onClose: () => void;
  onRequireAuth: () => void;
  onOpenSellerDashboard: () => void;
}

function formatAppDate(value: unknown): string {
  if (!value) return 'Just now';
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString('en-PH', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    }
  }
  return 'Recently';
}

export function StoreRegistrationModal({
  open,
  initialView = 'form',
  onClose,
  onRequireAuth,
  onOpenSellerDashboard,
}: StoreRegistrationModalProps) {
  const { user, profile, sellerStore, sellerApplications, isApprovedSeller } = useAuth();

  const latestApp: StoreApplication | null = sellerApplications[0] || null;
  const hasBlockingApp = Boolean(
    latestApp &&
      (latestApp.status === 'PENDING' ||
        latestApp.status === 'DOCS_REQUESTED' ||
        latestApp.status === 'APPROVED')
  );

  const [view, setView] = useState<'form' | 'tracking'>(initialView);
  const [justSubmittedStoreName, setJustSubmittedStoreName] = useState<string | null>(null);

  // Form fields
  const [storeName, setStoreName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [storeDescription, setStoreDescription] = useState('');
  const [storeCategory, setStoreCategory] = useState<string>(STORE_CATEGORIES[0]);
  const [mainCategories, setMainCategories] = useState<MainProductCategory[]>(DEFAULT_MAIN_CATEGORIES);
  const [selectedBusinessCategories, setSelectedBusinessCategories] = useState<string[]>([]);
  const [barangay, setBarangay] = useState<string>(BAILEN_BARANGAYS[0]);
  const [streetAddress, setStreetAddress] = useState('');
  const [operatingHours, setOperatingHours] = useState('8:00 AM – 9:00 PM Daily');
  const [specialties, setSpecialties] = useState('');

  // Map pin
  const [pinOpen, setPinOpen] = useState(false);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [mapAddress, setMapAddress] = useState('');

  // Uploads
  const [logoUrl, setLogoUrl] = useState('');
  const [coverPhotoUrl, setCoverPhotoUrl] = useState('');
  const [businessPermitUrl, setBusinessPermitUrl] = useState('');
  const [uploadingKind, setUploadingKind] = useState<'logo' | 'cover' | 'permit' | 'resubmit' | null>(null);

  // Additional docs resubmission
  const [resubmitPermitUrl, setResubmitPermitUrl] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitting, setResubmitting] = useState(false);
  const [resubmitSuccess, setResubmitSuccess] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Mandatory Seller Terms & Conditions state (ALWAYS unchecked by default)
  const [publishedTerms, setPublishedTerms] = useState<SellerTermsVersion>(DEFAULT_SELLER_TERMS_DOC);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);

  useEffect(() => {
    const unsub = subscribeToPublishedSellerTerms((doc) => {
      setPublishedTerms(doc);
    });
    const unsubCats = subscribeToMainCategories(
      (cats) => {
        if (cats.length > 0) setMainCategories(cats);
      },
      { activeOnly: true }
    );
    return () => {
      unsub();
      unsubCats();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setResubmitSuccess('');
    setJustSubmittedStoreName(null);
    setTermsAccepted(false);
    setTermsModalOpen(false);
    if (initialView === 'tracking' || hasBlockingApp || isApprovedSeller || sellerStore?.approvalStatus === 'SUSPENDED') {
      setView('tracking');
    } else {
      setView('form');
    }
  }, [open, initialView, hasBlockingApp, isApprovedSeller, sellerStore?.approvalStatus]);

  useEffect(() => {
    if (!open) return;
    if (!ownerName && (profile?.displayName || user?.displayName)) {
      setOwnerName(profile?.displayName || user?.displayName || '');
    }
    if (!mobileNumber && profile?.mobileNumber) {
      setMobileNumber(profile.mobileNumber);
    }
    if (!email && (profile?.email || user?.email)) {
      setEmail(profile?.email || user?.email || '');
    }
  }, [open, profile, user, ownerName, mobileNumber, email]);

  if (!open) return null;

  const handleImageUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'logo' | 'cover' | 'permit' | 'resubmit'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingKind(kind);
    try {
      const uploadType = kind === 'resubmit' ? 'permit' : kind;
      const fsUrl = await uploadMarketplaceImage(file, uploadType);
      if (kind === 'logo') setLogoUrl(fsUrl);
      else if (kind === 'cover') setCoverPhotoUrl(fsUrl);
      else if (kind === 'permit') setBusinessPermitUrl(fsUrl);
      else setResubmitPermitUrl(fsUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload image. Please try again.');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleConfirmPin = (payload: ConfirmedPinPayload) => {
    setLatitude(payload.latitude);
    setLongitude(payload.longitude);
    setMapAddress(payload.mapAddress);
    setPinOpen(false);
  };

  const toggleBusinessCategory = (categoryId: string) => {
    setError('');
    setSelectedBusinessCategories((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  const handleSubmitApplication = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    const categoryError = validateSellerRegistrationCategories(selectedBusinessCategories);
    if (categoryError) {
      setError(categoryError);
      return;
    }
    if (latitude === null || longitude === null) {
      setError('Please pin your exact store location on the Bailen map before submitting.');
      return;
    }
    if (!logoUrl) {
      setError('Please upload your store logo.');
      return;
    }
    if (!coverPhotoUrl) {
      setError('Please upload your store cover photo.');
      return;
    }
    if (!termsAccepted) {
      setError(
        'Please read and accept the Bailen Food Hub Seller Terms and Conditions before submitting your store application.'
      );
      return;
    }

    const primaryMainCategoryName =
      getMainCategoryById(mainCategories, selectedBusinessCategories[0])?.categoryName ||
      storeCategory;

    setSubmitting(true);
    try {
      await submitStoreApplication({
        ownerUid: user.uid,
        ownerName,
        mobileNumber,
        email,
        storeName,
        storeDescription,
        storeCategory: primaryMainCategoryName || storeCategory,
        businessCategories: selectedBusinessCategories,
        barangay,
        streetAddress,
        latitude,
        longitude,
        mapAddress,
        logoUrl,
        coverPhotoUrl,
        businessPermitUrl,
        operatingHours,
        specialties,
        termsAccepted: true,
        termsVersion: publishedTerms.version,
        termsVersionId: publishedTerms.versionId,
        platform: typeof window !== 'undefined' && /Android/i.test(navigator.userAgent) ? 'android' : 'web',
      });
      setJustSubmittedStoreName(storeName.trim());
      setView('tracking');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit store application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResubmitDocs = async (e: FormEvent) => {
    e.preventDefault();
    if (!latestApp) return;
    setError('');
    setResubmitSuccess('');
    setResubmitting(true);
    try {
      await resubmitStoreApplicationDocs({
        application: latestApp,
        businessPermitUrl: resubmitPermitUrl || latestApp.businessPermitUrl,
        responseNote: resubmitNote,
      });
      setResubmitSuccess('Additional documents submitted! Your application is back under Admin review.');
      setResubmitNote('');
      setResubmitPermitUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit additional documents.');
    } finally {
      setResubmitting(false);
    }
  };

  const effectiveStatus = sellerStore?.approvalStatus || latestApp?.status || 'PENDING';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div className="relative w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-800/90 bg-zinc-950/80">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#991B1B]/20 border border-[#991B1B]/40 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl font-bold text-white truncate">
                Bailen Food Marketplace Partner
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                General Emilio Aguinaldo (Bailen), Cavite · Local Food Store Registration
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close store registration"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-nav switcher when signed in */}
        {user && (
          <div className="flex items-center gap-1 px-5 pt-3 border-b border-zinc-800/70 bg-zinc-950/40">
            <button
              type="button"
              onClick={() => setView('form')}
              disabled={hasBlockingApp || isApprovedSeller}
              className={`px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors ${
                view === 'form'
                  ? 'border-amber-400 text-amber-300'
                  : hasBlockingApp || isApprovedSeller
                  ? 'border-transparent text-zinc-600 cursor-not-allowed'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Register Your Store
            </button>
            <button
              type="button"
              onClick={() => setView('tracking')}
              className={`px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
                view === 'tracking'
                  ? 'border-amber-400 text-amber-300'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Application Tracking
              {latestApp && (
                <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-400">
                  · {latestApp.status.replace('_', ' ')}
                </span>
              )}
            </button>
          </div>
        )}

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {!user ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#991B1B]/20 border border-[#991B1B]/40 flex items-center justify-center">
                <Building2 className="w-6 h-6 text-amber-400" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-lg font-semibold text-white">
                  Sign in to Register Your Bailen Food Store
                </h3>
                <p className="text-sm text-zinc-400">
                  Use your verified customer account so Bailen Food Hub Admin can review your store
                  application and unlock your private Seller Dashboard once approved.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireAuth();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold transition-colors"
              >
                Sign In / Create Account
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : view === 'tracking' ? (
            <div className="space-y-5">
              {justSubmittedStoreName && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-emerald-200">
                      Application Submitted for "{justSubmittedStoreName}"
                    </p>
                    <p className="text-xs text-emerald-300/90 leading-relaxed">
                      Your store registration is now saved with status <strong>PENDING</strong>. Our
                      Bailen Food Hub Admin team will review your details and notify you as soon as
                      your Seller Dashboard is approved.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs sm:text-sm text-red-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {resubmitSuccess && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-4 py-3 text-xs sm:text-sm text-emerald-200 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{resubmitSuccess}</span>
                </div>
              )}

              {!latestApp && !sellerStore ? (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 text-center space-y-3">
                  <Store className="w-8 h-8 text-zinc-500 mx-auto" />
                  <p className="text-sm font-medium text-zinc-200">
                    You haven&apos;t submitted a store application yet.
                  </p>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto">
                    Own a food business in General Emilio Aguinaldo (Bailen), Cavite? Join the
                    Bailen Food Hub Multi-Vendor Marketplace and reach local customers across all 14
                    barangays.
                  </p>
                  <button
                    type="button"
                    onClick={() => setView('form')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold"
                  >
                    Start Store Registration
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  {/* Store Summary & Status Header */}
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
                    {(sellerStore?.coverPhotoUrl || latestApp?.coverPhotoUrl) && (
                      <div className="relative h-36 sm:h-44 w-full bg-zinc-950">
                        <FoodImage
                          src={sellerStore?.coverPhotoUrl || latestApp?.coverPhotoUrl}
                          alt={sellerStore?.name || latestApp?.storeName || 'Store cover'}
                          aspectClass="h-full w-full"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#141416] via-[#141416]/40 to-transparent" />
                      </div>
                    )}
                    <div className="p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-14 h-14 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-900 shrink-0">
                            <FoodImage
                              src={sellerStore?.logoUrl || latestApp?.logoUrl}
                              alt={sellerStore?.name || latestApp?.storeName || 'Logo'}
                              aspectClass="w-full h-full"
                            />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-lg font-bold text-white truncate">
                              {sellerStore?.name || latestApp?.storeName}
                            </h3>
                            <p className="text-xs text-zinc-400">
                              {sellerStore?.category || latestApp?.storeCategory} · Brgy.{' '}
                              {sellerStore?.barangay || latestApp?.barangay}, Bailen
                            </p>
                            {latestApp && (
                              <p className="text-[11px] text-zinc-500 mt-0.5">
                                Submitted {formatAppDate(latestApp.createdAt)}
                              </p>
                            )}
                          </div>
                        </div>

                        <div
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wide border ${
                            isApprovedSeller
                              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                              : effectiveStatus === 'REJECTED' || effectiveStatus === 'SUSPENDED'
                              ? 'bg-red-950/60 border-red-500/40 text-red-300'
                              : latestApp?.status === 'DOCS_REQUESTED'
                              ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                              : 'bg-zinc-800/80 border-zinc-700 text-amber-300'
                          }`}
                        >
                          {latestApp?.status === 'DOCS_REQUESTED'
                            ? 'Additional Docs Requested'
                            : effectiveStatus}
                        </div>
                      </div>

                      {/* 3-Step Verification Progress */}
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-zinc-800/80">
                        <div className="rounded-lg bg-zinc-950/70 p-3 border border-emerald-500/30">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            1. Submitted
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-1">
                            Application saved in Firebase
                          </p>
                        </div>
                        <div
                          className={`rounded-lg bg-zinc-950/70 p-3 border ${
                            isApprovedSeller
                              ? 'border-emerald-500/30'
                              : latestApp?.status === 'DOCS_REQUESTED'
                              ? 'border-amber-500/50'
                              : effectiveStatus === 'PENDING'
                              ? 'border-amber-500/40'
                              : 'border-zinc-800'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                            <Clock className="w-3.5 h-3.5 text-amber-400" />
                            2. Admin Review
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-1">
                            {isApprovedSeller
                              ? 'Verified by Admin'
                              : latestApp?.status === 'DOCS_REQUESTED'
                              ? 'Action needed below'
                              : effectiveStatus === 'REJECTED'
                              ? 'Review completed'
                              : 'Pending verification'}
                          </p>
                        </div>
                        <div
                          className={`rounded-lg bg-zinc-950/70 p-3 border ${
                            isApprovedSeller ? 'border-emerald-500/40' : 'border-zinc-800'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                            {isApprovedSeller ? (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Lock className="w-3.5 h-3.5 text-zinc-500" />
                            )}
                            3. Seller Access
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-1">
                            {isApprovedSeller ? 'Dashboard unlocked' : 'Locked until approved'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* State-specific Action Panels */}
                  {isApprovedSeller ? (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h4 className="text-base font-bold text-emerald-200">
                          Your Store Is Approved & Live!
                        </h4>
                        <p className="text-xs sm:text-sm text-emerald-300/90">
                          Manage your food menu, categories, store hours, incoming Bailen orders,
                          and real-time sales inside your private Seller Dashboard.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSellerDashboard();
                        }}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold shrink-0 transition-colors"
                      >
                        Open Seller Dashboard
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  ) : latestApp?.status === 'DOCS_REQUESTED' ? (
                    <form
                      onSubmit={handleResubmitDocs}
                      className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-5 space-y-4"
                    >
                      <div className="flex items-start gap-3">
                        <FileText className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <h4 className="text-sm font-bold text-amber-200">
                            Admin Requested Additional Documents / Details
                          </h4>
                          <p className="text-xs sm:text-sm text-amber-100/90">
                            {latestApp.additionalDocsRequest ||
                              sellerStore?.additionalDocsNote ||
                              'Please upload your updated business permit or verification photo.'}
                          </p>
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <label className="block text-xs font-medium text-zinc-300">
                            Upload Document / Permit Photo
                          </label>
                          <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-amber-500/40 bg-zinc-950/70 hover:bg-zinc-900 cursor-pointer text-xs text-amber-200 transition-colors">
                            {uploadingKind === 'resubmit' ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                Uploading document...
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4" />
                                {resubmitPermitUrl ? 'Document uploaded (Replace)' : 'Choose Image File'}
                              </>
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => void handleImageUpload(e, 'resubmit')}
                            />
                          </label>
                        </div>
                        <div className="space-y-2">
                          <label className="block text-xs font-medium text-zinc-300">
                            Note to Admin
                          </label>
                          <input
                            type="text"
                            value={resubmitNote}
                            onChange={(e) => setResubmitNote(e.target.value)}
                            placeholder="e.g., Uploaded Barangay Business Clearance"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={resubmitting || uploadingKind === 'resubmit'}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-semibold disabled:opacity-60 transition-colors"
                      >
                        {resubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                        Resubmit for Admin Review
                      </button>
                    </form>
                  ) : effectiveStatus === 'REJECTED' ? (
                    <div className="rounded-xl border border-red-500/40 bg-red-950/30 p-5 space-y-3">
                      <div className="flex items-start gap-3">
                        <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <h4 className="text-sm font-bold text-red-200">
                            Store Application Not Approved
                          </h4>
                          <p className="text-xs sm:text-sm text-red-100/90">
                            Reason:{' '}
                            {latestApp?.rejectionReason ||
                              sellerStore?.rejectionReason ||
                              'Please review your details and resubmit.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setView('form')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold"
                      >
                        Submit a New Revised Application
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  ) : effectiveStatus === 'SUSPENDED' ? (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <h4 className="text-sm font-bold text-amber-200">
                            Store Temporarily Suspended (Restricted Mode Active)
                          </h4>
                          <p className="text-xs sm:text-sm text-amber-100/85">
                            Your store is temporarily restricted from appearing in the Customer Marketplace or accepting new orders. Your existing Seller Wallet balance, withdrawal rights, order records, and Appeal tools remain accessible inside your Seller Dashboard.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSellerDashboard();
                        }}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 transition-colors"
                      >
                        Open Seller Dashboard
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  ) : effectiveStatus === 'INACTIVE' ? (
                    <div className="rounded-xl border border-red-500/40 bg-red-950/30 p-5 flex items-start gap-3">
                      <Lock className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h4 className="text-sm font-bold text-red-200">
                          Store Currently INACTIVE
                        </h4>
                        <p className="text-xs sm:text-sm text-red-100/85">
                          Your store is hidden from the marketplace and Seller Dashboard access is
                          paused. Please contact Bailen Food Hub Admin for reactivation assistance.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 flex items-start gap-3">
                      <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h4 className="text-sm font-semibold text-white">
                          Waiting for Bailen Food Hub Admin Approval
                        </h4>
                        <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                          Your Seller Dashboard stays locked while your application is{' '}
                          <span className="text-amber-300 font-semibold">PENDING</span>. As soon as
                          Admin approves your store, you will receive a notification and your Seller
                          Dashboard will automatically unlock here.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Application Details Summary */}
                  {latestApp && (
                    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 grid sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-zinc-500 block">Owner Name</span>
                        <span className="text-zinc-200 font-medium">{latestApp.ownerName}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Contact</span>
                        <span className="text-zinc-200 font-medium">
                          {latestApp.mobileNumber} · {latestApp.email}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-zinc-500 block">Store Address</span>
                        <span className="text-zinc-200 font-medium">{latestApp.completeAddress}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Operating Hours</span>
                        <span className="text-zinc-200 font-medium">{latestApp.operatingHours}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Food Types & Specialties</span>
                        <span className="text-zinc-200 font-medium">{latestApp.specialties}</span>
                      </div>
                      {(sellerStore?.businessCategories?.length || latestApp.businessCategories?.length) ? (
                        <div className="sm:col-span-2 pt-1 border-t border-zinc-800/70">
                          <span className="text-zinc-500 block mb-1.5">
                            Selected Business Categories ({sellerStore?.categoryApprovalStatus || latestApp.categoryApprovalStatus || 'PENDING'})
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {(sellerStore?.businessCategories?.length
                              ? sellerStore.businessCategories
                              : latestApp.businessCategories || []
                            ).map((catId) => {
                              const cat = getMainCategoryById(mainCategories, catId);
                              return (
                                <span
                                  key={catId}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 text-[11px] font-medium"
                                >
                                  <span>{cat?.categoryIcon || '🏷️'}</span>
                                  <span>{cat?.categoryName || catId}</span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            /* Store Owner Registration Form */
            <form onSubmit={handleSubmitApplication} className="space-y-5">
              <div className="rounded-xl border border-amber-500/25 bg-amber-950/15 px-4 py-3 text-xs text-amber-200/90 leading-relaxed">
                Open to local food businesses located in{' '}
                <strong>
                  {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE}
                </strong>
                . All applications are verified by Bailen Food Hub Admin before going live.
              </div>

              {error && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs sm:text-sm text-red-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Section 1: Store & Owner Info */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Store Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    placeholder="e.g., Kusina ni Aling Rosa — Bailen"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Owner&apos;s Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Juan Dela Cruz"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={20}
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="0917 123 4567"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@store.ph"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Primary Store Style
                  </label>
                  <select
                    value={storeCategory}
                    onChange={(e) => setStoreCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-amber-400"
                  >
                    {STORE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Required Main Product Categories Multi-Select */}
                <div className="sm:col-span-2 rounded-xl border border-amber-500/30 bg-zinc-900/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        What categories do you sell? *
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Select all categories that apply to your store.
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                        selectedBusinessCategories.length > 0
                          ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                          : 'bg-zinc-950 border-zinc-700 text-zinc-400'
                      }`}
                    >
                      {selectedBusinessCategories.length} selected
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                    {mainCategories
                      .filter((c) => c.isActive)
                      .map((cat) => {
                        const checked = selectedBusinessCategories.includes(cat.categoryId);
                        return (
                          <button
                            key={cat.categoryId}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => toggleBusinessCategory(cat.categoryId)}
                            className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                              checked
                                ? 'border-amber-400 bg-amber-500/15 text-white'
                                : 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-lg shrink-0"
                                aria-hidden="true"
                              >
                                {cat.categoryIcon}
                              </span>
                              <span className="text-xs sm:text-sm font-semibold truncate">
                                {cat.categoryName}
                              </span>
                            </div>
                            <span
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                checked
                                  ? 'bg-amber-400 border-amber-400 text-zinc-950'
                                  : 'bg-zinc-900 border-zinc-700 text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </span>
                          </button>
                        );
                      })}
                  </div>

                  {selectedBusinessCategories.length === 0 && (
                    <p className="text-[11px] text-amber-300/90">
                      Required: Select at least one marketplace category for Admin verification.
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Store Description *
                  </label>
                  <textarea
                    rows={3}
                    required
                    maxLength={400}
                    value={storeDescription}
                    onChange={(e) => setStoreDescription(e.target.value)}
                    placeholder="Tell Bailen customers what makes your kitchen special..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400 resize-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Operating Hours *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={operatingHours}
                    onChange={(e) => setOperatingHours(e.target.value)}
                    placeholder="8:00 AM – 9:00 PM Daily"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Food Types & Specialties *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={240}
                    value={specialties}
                    onChange={(e) => setSpecialties(e.target.value)}
                    placeholder="e.g., Silog Meals, Grilled Liempo, Milk Tea"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              {/* Section 2: Bailen Store Address & GPS Map Pin */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                    Store Location in Bailen, Cavite
                  </h3>
                  <span className="text-[11px] text-zinc-500">
                    {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE}
                  </span>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Barangay *
                    </label>
                    <select
                      value={barangay}
                      onChange={(e) => setBarangay(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-amber-400"
                    >
                      {BAILEN_BARANGAYS.map((b) => (
                        <option key={b} value={b}>
                          Brgy. {formatBailenBarangayDisplay(b)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Complete Street Address / Landmark *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={160}
                      value={streetAddress}
                      onChange={(e) => setStreetAddress(e.target.value)}
                      placeholder="House/Stall #, Street, Near Plaza/Church"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <MapPin
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        latitude !== null ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-200">
                        {latitude !== null && longitude !== null
                          ? 'Store GPS Pin Confirmed'
                          : 'Pin Your Store on the Map *'}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {latitude !== null && longitude !== null
                          ? `${mapAddress || `Brgy. ${barangay}`} (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
                          : 'Riders use this exact GPS pin to pick up your customer orders.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPinOpen(true)}
                    className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white shrink-0 transition-colors"
                  >
                    {latitude !== null ? 'Adjust Map Pin' : 'Pin Location on Map'}
                  </button>
                </div>
              </div>

              {/* Section 3: Store Photos & Optional Business Permit */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                  Store Branding & Verification Documents
                </h3>

                <div className="grid sm:grid-cols-3 gap-4">
                  {/* Logo */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-300">Store Logo *</label>
                    <div className="h-28 rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
                      {logoUrl ? (
                        <FoodImage src={logoUrl} alt="Store Logo" aspectClass="w-full h-full" />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-zinc-600" />
                      )}
                    </div>
                    <label className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer transition-colors">
                      {uploadingKind === 'logo' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {logoUrl ? 'Change Logo' : 'Upload Logo'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleImageUpload(e, 'logo')}
                      />
                    </label>
                  </div>

                  {/* Cover Photo */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-300">
                      Store Cover Photo *
                    </label>
                    <div className="h-28 rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
                      {coverPhotoUrl ? (
                        <FoodImage
                          src={coverPhotoUrl}
                          alt="Store Cover"
                          aspectClass="w-full h-full"
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-zinc-600" />
                      )}
                    </div>
                    <label className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer transition-colors">
                      {uploadingKind === 'cover' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {coverPhotoUrl ? 'Change Cover' : 'Upload Cover'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleImageUpload(e, 'cover')}
                      />
                    </label>
                  </div>

                  {/* Optional Business Permit */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-300">
                      Business Permit <span className="text-zinc-500">(Optional)</span>
                    </label>
                    <div className="h-28 rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
                      {businessPermitUrl ? (
                        <FoodImage
                          src={businessPermitUrl}
                          alt="Business Permit"
                          aspectClass="w-full h-full"
                        />
                      ) : (
                        <FileText className="w-6 h-6 text-zinc-600" />
                      )}
                    </div>
                    <label className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer transition-colors">
                      {uploadingKind === 'permit' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {businessPermitUrl ? 'Replace Permit' : 'Upload Permit'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleImageUpload(e, 'permit')}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Section 4: Mandatory Seller Terms and Conditions BEFORE Account Submission */}
              <div className="rounded-xl border border-amber-500/35 bg-zinc-950/80 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-amber-400">
                      {publishedTerms.title}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Effective Date: <span className="text-zinc-200 font-medium">{publishedTerms.effectiveDate}</span> · Version{' '}
                      <span className="font-mono text-zinc-200">{publishedTerms.version}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTermsModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-amber-300 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Expand Full Terms
                  </button>
                </div>

                {/* Complete Scrollable Terms (All 18 Sections) */}
                <div
                  aria-label="Bailen Food Hub Seller Terms and Conditions"
                  className="max-h-72 overflow-y-auto rounded-xl border border-zinc-800 bg-[#0D0D0F] p-4 space-y-4 text-xs text-zinc-300 leading-relaxed"
                >
                  {publishedTerms.sections.map((sec) => (
                    <div key={sec.heading} className="space-y-1.5">
                      <h4 className="font-bold text-amber-300 text-xs sm:text-sm">
                        {sec.heading}
                      </h4>
                      {sec.blocks && sec.blocks.length > 0 ? (
                        <div className="space-y-1.5 text-zinc-300">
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
                        sec.body && <div className="whitespace-pre-line text-zinc-300">{sec.body}</div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Required Unchecked Agreement Checkbox */}
                <label
                  htmlFor="seller-terms-acceptance-checkbox"
                  className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                    termsAccepted
                      ? 'border-emerald-500/50 bg-emerald-950/25'
                      : 'border-amber-500/40 bg-amber-950/15 hover:bg-amber-950/25'
                  }`}
                >
                  <input
                    id="seller-terms-acceptance-checkbox"
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-amber-500 focus:ring-amber-500 shrink-0"
                  />
                  <span className="text-xs sm:text-sm font-medium text-zinc-100 leading-snug">
                    {SELLER_TERMS_CHECKBOX_LABEL}
                  </span>
                </label>

                {!termsAccepted && (
                  <p className="text-[11px] text-amber-300/90 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    You must read and check the Seller Terms agreement above to unlock store submission.
                  </p>
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border border-zinc-700 text-zinc-300 hover:text-white text-sm font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmitSellerRegistration({ termsAccepted, submitting, uploading: uploadingKind !== null })}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Submit Store Application
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Full-Screen Expandable Seller Terms Viewer */}
      {termsModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-3 sm:p-6">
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
                onClick={() => setTermsModalOpen(false)}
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
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-t border-zinc-800 bg-zinc-950">
              <span className="text-xs text-zinc-400">
                Complete Seller Terms ({publishedTerms.sections.length} Sections)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTermsAccepted(true);
                    setTermsModalOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold"
                >
                  Check Agreement &amp; Return
                </button>
                <button
                  type="button"
                  onClick={() => setTermsModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 hover:text-white text-xs sm:text-sm font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reuse existing Bailen Google Maps GPS Pin Picker */}
      <DeliveryLocationPickerModal
        open={pinOpen}
        initialLat={latitude}
        initialLng={longitude}
        initialMapAddress={mapAddress}
        selectedBarangay={barangay}
        onClose={() => setPinOpen(false)}
        onConfirm={handleConfirmPin}
      />
    </div>
  );
}
