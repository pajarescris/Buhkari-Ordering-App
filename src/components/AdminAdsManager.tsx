import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import { IMAGE_PRESETS, sanitizeStr } from '../lib/catalog';
import {
  deleteAdSlideFromFirestore,
  saveAdSlideToFirestore,
  subscribeToLiveAdSlides,
  syncAdSlidesToFirestoreIfNeeded,
  uploadMenuDishPhoto,
} from '../lib/catalogSync';
import { formatUserFriendlyError } from '../lib/firebase';
import type { AdSlide, AdSlideCtaTarget, AdSlideMediaType } from '../types';
import { FoodImage } from './FoodImage';

interface AdminAdsManagerProps {
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onRefreshCatalog: () => Promise<void>;
}

interface SlideFormState {
  title: string;
  subtitle: string;
  mediaType: AdSlideMediaType;
  mediaUrl: string;
  ctaLabel: string;
  ctaTarget: AdSlideCtaTarget;
  durationSeconds: string;
  sortOrder: string;
  isActive: boolean;
}

const EMPTY_SLIDE_FORM: SlideFormState = {
  title: '',
  subtitle: '',
  mediaType: 'image',
  mediaUrl: '',
  ctaLabel: '',
  ctaTarget: 'menu',
  durationSeconds: '5',
  sortOrder: '10',
  isActive: true,
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;

export function AdminAdsManager({ onNotify, onRefreshCatalog }: AdminAdsManagerProps) {
  const [slides, setSlides] = useState<AdSlide[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSlide, setEditingSlide] = useState<AdSlide | null>(null);
  const [form, setForm] = useState<SlideFormState>(EMPTY_SLIDE_FORM);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSlides = useCallback(async () => {
    if (isNativeBundledApp()) {
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest<AdSlide[]>('/api/admin/ads', { requireAuth: true });
      if (Array.isArray(data)) {
        setSlides(data);
        void syncAdSlidesToFirestoreIfNeeded(data);
      }
    } catch (err) {
      console.warn('Secondary SQL ad slides refresh skipped:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeToLiveAdSlides((liveSlides) => {
      setSlides(liveSlides);
      setLoading(false);
    });
    void loadSlides();
    return () => unsub();
  }, [loadSlides]);

  const resetForm = () => {
    setEditingSlide(null);
    setForm(EMPTY_SLIDE_FORM);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleEditSlide = (slide: AdSlide) => {
    setEditingSlide(slide);
    setForm({
      title: slide.title || '',
      subtitle: slide.subtitle || '',
      mediaType: slide.mediaType === 'video' ? 'video' : 'image',
      mediaUrl: slide.mediaUrl || '',
      ctaLabel: slide.ctaLabel || '',
      ctaTarget: slide.ctaTarget || 'menu',
      durationSeconds: String(slide.durationSeconds || 5),
      sortOrder: String(slide.sortOrder ?? 10),
      isActive: Boolean(slide.isActive),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const mime = file.type.toLowerCase();
    const isImage = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime);
    const isVideo = ['video/mp4', 'video/webm'].includes(mime);

    if (!isImage && !isVideo) {
      onNotify('Unsupported file format. Upload JPG, PNG, WebP images or MP4, WebM videos.', 'error');
      e.target.value = '';
      return;
    }

    if (isImage && file.size > MAX_IMAGE_BYTES) {
      onNotify('Ad image must be 5 MB or smaller.', 'error');
      e.target.value = '';
      return;
    }

    if (isVideo && file.size > MAX_VIDEO_BYTES) {
      onNotify('Ad video must be 20 MB or smaller.', 'error');
      e.target.value = '';
      return;
    }

    setUploadingMedia(true);
    try {
      // Upload ad images to shared Firestore /mediaAssets so they render immediately across web, preview, and Android APK
      if (isImage) {
        const fsUrl = await uploadMenuDishPhoto(file);
        setForm((prev) => ({
          ...prev,
          mediaUrl: fsUrl,
          mediaType: 'image',
        }));
        onNotify('Image ad uploaded. Click Save Slide to publish.');
        return;
      }

      if (isNativeBundledApp()) {
        onNotify(
          'To add a video slide from the Android app, paste a direct HTTPS MP4/WebM URL or upload the video from the web Admin Dashboard.',
          'error'
        );
        return;
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const uploaded = await apiRequest<{
        mediaUrl?: string;
        url?: string;
        mediaType?: AdSlideMediaType;
      }>('/api/admin/ads/upload-media', {
        method: 'POST',
        body: { dataUrl, filename: file.name },
        requireAuth: true,
      });

      const uploadedUrl = String(uploaded?.mediaUrl || uploaded?.url || '').trim();
      if (!uploadedUrl) {
        throw new Error('Server did not return a valid media URL for the uploaded file.');
      }
      const nextMediaType: AdSlideMediaType = uploaded?.mediaType === 'video' ? 'video' : 'image';

      setForm((prev) => ({
        ...prev,
        mediaUrl: uploadedUrl,
        mediaType: nextMediaType,
      }));
      onNotify(
        nextMediaType === 'video'
          ? 'Video ad uploaded. Click Save Slide to publish.'
          : 'Image ad uploaded. Click Save Slide to publish.'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setUploadingMedia(false);
      e.target.value = '';
    }
  };

  const handleSaveSlide = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUrl = sanitizeStr(form.mediaUrl, 500);
    if (!cleanedUrl) {
      onNotify('Please upload an image or video, or choose a media URL first.', 'error');
      return;
    }

    const duration = Math.max(3, Math.min(20, Math.floor(Number(form.durationSeconds) || 5)));
    const sortOrder = Math.max(0, Math.min(999, Math.floor(Number(form.sortOrder) || 10)));

    setSaving(true);
    try {
      const payload = {
        title: sanitizeStr(form.title, 120),
        subtitle: sanitizeStr(form.subtitle, 240),
        mediaType: form.mediaType,
        mediaUrl: cleanedUrl,
        ctaLabel: sanitizeStr(form.ctaLabel, 40),
        ctaTarget: form.ctaTarget,
        durationSeconds: duration,
        sortOrder,
        isActive: form.isActive,
      };

      const slideId = editingSlide
        ? editingSlide.id
        : `slide_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const nowIso = new Date().toISOString();
      const slideToSave: AdSlide = {
        id: slideId,
        ...payload,
        createdAt: editingSlide?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      await saveAdSlideToFirestore(slideToSave);

      if (!isNativeBundledApp()) {
        try {
          if (editingSlide) {
            await apiRequest<AdSlide>(`/api/admin/ads/${slideId}`, {
              method: 'PUT',
              body: payload,
              requireAuth: true,
            });
          } else {
            await apiRequest<AdSlide>('/api/admin/ads', {
              method: 'POST',
              body: { id: slideId, ...payload },
              requireAuth: true,
            });
          }
        } catch (sqlErr) {
          console.warn('Secondary SQL ad slide sync note (Firestore succeeded):', sqlErr);
        }
      }

      onNotify(
        editingSlide
          ? 'Updated ad slideshow item — live on customer app now.'
          : 'Added new ad slide — live on customer app now.'
      );

      await Promise.all([loadSlides(), onRefreshCatalog()]);
      resetForm();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (slide: AdSlide) => {
    setBusyId(slide.id);
    try {
      const updatedSlide: AdSlide = {
        ...slide,
        isActive: !slide.isActive,
      };
      await saveAdSlideToFirestore(updatedSlide);
      if (!isNativeBundledApp()) {
        try {
          await apiRequest<AdSlide>(`/api/admin/ads/${slide.id}`, {
            method: 'PUT',
            body: {
              title: slide.title,
              subtitle: slide.subtitle,
              mediaType: slide.mediaType,
              mediaUrl: slide.mediaUrl,
              ctaLabel: slide.ctaLabel,
              ctaTarget: slide.ctaTarget,
              durationSeconds: slide.durationSeconds,
              sortOrder: slide.sortOrder,
              isActive: !slide.isActive,
            },
            requireAuth: true,
          });
        } catch (sqlErr) {
          console.warn('Secondary SQL ad slide toggle note (Firestore succeeded):', sqlErr);
        }
      }
      await Promise.all([loadSlides(), onRefreshCatalog()]);
      onNotify(slide.isActive ? 'Slide hidden from homepage.' : 'Slide activated on homepage.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSlide = async (slide: AdSlide) => {
    setBusyId(slide.id);
    try {
      await deleteAdSlideFromFirestore(slide.id);
      if (!isNativeBundledApp()) {
        try {
          await apiRequest<{ ok: boolean }>(`/api/admin/ads/${slide.id}`, {
            method: 'DELETE',
            requireAuth: true,
          });
        } catch (sqlErr) {
          console.warn('Secondary SQL ad slide delete note (Firestore succeeded):', sqlErr);
        }
      }
      if (editingSlide?.id === slide.id) {
        resetForm();
      }
      await Promise.all([loadSlides(), onRefreshCatalog()]);
      onNotify('Deleted ad slide.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = slides.filter((s) => s.isActive).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Form: Add / Edit Image or Video Ad Slide */}
      <section className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold text-zinc-900">
            {editingSlide ? 'Edit Ad Slide' : 'Add Ad Image or Video'}
          </h1>
          <p className="text-xs text-zinc-500 mt-1">
            Publish promotional images (JPG, PNG, WebP up to 5 MB) or videos (MP4, WebM up to 20 MB) to the customer homepage slideshow.
          </p>
        </div>

        <form onSubmit={handleSaveSlide} className="space-y-4">
          {/* Upload Media Box */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-zinc-700 block">
              Upload Image or Video *
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
              onChange={handleFileSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingMedia}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-dashed border-zinc-300 hover:border-[#991B1B] bg-zinc-50 hover:bg-red-50/40 text-xs font-semibold text-zinc-700 flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              {uploadingMedia ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" />
                  <span>Uploading media...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 text-[#991B1B]" />
                  <span>Choose Image (JPG/PNG/WebP) or Video (MP4/WebM)</span>
                </>
              )}
            </button>
          </div>

          {/* Media Type Switcher */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, mediaType: 'image' }))}
              className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                form.mediaType === 'image'
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <ImageIcon className="w-4 h-4" />
              <span>Image Slide</span>
            </button>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, mediaType: 'video' }))}
              className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                form.mediaType === 'video'
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <Film className="w-4 h-4" />
              <span>Video Slide</span>
            </button>
          </div>

          {/* Direct Media URL + Quick Presets */}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-700">Media URL *</span>
            <input
              required
              maxLength={500}
              placeholder="Upload a file above or paste an HTTPS image/video URL"
              value={form.mediaUrl}
              onChange={(e) => setForm((f) => ({ ...f, mediaUrl: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          {/* Dish Photo Quick Presets */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-zinc-500 block">
              Or pick a kitchen photo preset:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {IMAGE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setForm((f) => ({ ...f, mediaType: 'image', mediaUrl: preset.url }))
                  }
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                    form.mediaUrl === preset.url
                      ? 'bg-red-50 border-[#991B1B] text-[#991B1B]'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-700 hover:bg-zinc-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Preview */}
          {(form.mediaUrl || '').trim() && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-zinc-500 block">Slide Preview</span>
              <div className="aspect-[16/9] rounded-xl overflow-hidden bg-[#141416] border border-zinc-200 relative">
                {form.mediaType === 'video' ? (
                  <video
                    key={form.mediaUrl}
                    src={form.mediaUrl}
                    controls
                    muted
                    playsInline
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <FoodImage
                    src={form.mediaUrl}
                    alt={form.title || 'Ad slide preview'}
                    aspectClass="w-full h-full"
                  />
                )}
              </div>
            </div>
          )}

          {/* Optional Overlay Caption */}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-700">
              Headline Overlay (Optional — leave blank for clean full-bleed ad)
            </span>
            <input
              maxLength={120}
              placeholder="e.g., Weekend Family Bukhari Platter"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-700">Subtitle (Optional)</span>
            <textarea
              rows={2}
              maxLength={240}
              placeholder="Short description shown below the headline"
              value={form.subtitle}
              onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          {/* Optional CTA Button */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Button Label (Optional)</span>
              <input
                maxLength={40}
                placeholder="e.g., Order Now"
                value={form.ctaLabel}
                onChange={(e) => setForm((f) => ({ ...f, ctaLabel: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Button Action</span>
              <select
                value={form.ctaTarget}
                onChange={(e) =>
                  setForm((f) => ({ ...f, ctaTarget: e.target.value as AdSlideCtaTarget }))
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white focus:outline-none focus:border-[#991B1B]"
              >
                <option value="menu">Scroll to Menu</option>
                <option value="messages">Open Messages</option>
                <option value="orders">Open My Orders</option>
                <option value="none">No Button</option>
              </select>
            </label>
          </div>

          {/* Timing & Order */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">
                Image Duration (sec)
              </span>
              <input
                type="number"
                min={3}
                max={20}
                value={form.durationSeconds}
                onChange={(e) => setForm((f) => ({ ...f, durationSeconds: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono-num focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Sort Order</span>
              <input
                type="number"
                min={0}
                max={999}
                value={form.sortOrder}
                onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono-num focus:outline-none focus:border-[#991B1B]"
              />
            </label>
          </div>

          <label className="flex items-center gap-2.5 py-1 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
              className="w-4 h-4 accent-[#991B1B]"
            />
            <span className="text-sm text-zinc-700">Active on customer homepage</span>
          </label>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving || uploadingMedia}
              className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{editingSlide ? 'Update Slide' : 'Save Ad Slide'}</span>
            </button>
            {editingSlide && (
              <button
                type="button"
                onClick={resetForm}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Right Column: Published Slideshow Inventory */}
      <section className="lg:col-span-7 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-zinc-900">
              Homepage Ads Slideshow
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              {activeCount > 0
                ? `${activeCount} active ${activeCount === 1 ? 'slide' : 'slides'} live on the customer app.`
                : 'No custom slides active yet — showing BUHKARI HOUSE default dish showcase until you publish your first slide.'}
            </p>
          </div>
          <span className="text-xs font-mono-num text-zinc-500">
            {slides.length} total
          </span>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-zinc-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading slideshow items...</span>
          </div>
        ) : slides.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 p-8 text-center space-y-2">
            <div className="w-11 h-11 rounded-xl bg-zinc-100 text-zinc-600 mx-auto flex items-center justify-center">
              <Film className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-zinc-800">No custom ad slides uploaded yet</p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Upload your promotional banners or short food videos on the left. Videos play automatically (muted with an unmute button) and advance to the next slide when finished.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {slides.map((slide) => (
              <article
                key={slide.id}
                className="rounded-2xl border border-zinc-200 p-3.5 flex flex-col sm:flex-row gap-4 items-start sm:items-center"
              >
                <div className="w-full sm:w-40 aspect-[16/10] rounded-xl overflow-hidden bg-[#141416] shrink-0 relative border border-zinc-200">
                  {slide.mediaType === 'video' ? (
                    <video
                      src={slide.mediaUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <FoodImage
                      src={slide.mediaUrl}
                      alt={slide.title || 'Ad slide'}
                      aspectClass="w-full h-full"
                    />
                  )}
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-semibold text-white uppercase tracking-wide flex items-center gap-1">
                    {slide.mediaType === 'video' ? (
                      <>
                        <Film className="w-3 h-3 text-amber-300" />
                        <span>Video</span>
                      </>
                    ) : (
                      <>
                        <ImageIcon className="w-3 h-3 text-amber-300" />
                        <span>Image</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono-num text-zinc-500">#{slide.sortOrder}</span>
                    <span aria-hidden="true" className="text-zinc-300">
                      ·
                    </span>
                    <span
                      className={`font-semibold inline-flex items-center gap-1 ${
                        slide.isActive ? 'text-emerald-700' : 'text-zinc-500'
                      }`}
                    >
                      {slide.isActive && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {slide.isActive ? 'Live' : 'Hidden'}
                    </span>
                    {slide.mediaType === 'image' && (
                      <>
                        <span aria-hidden="true" className="text-zinc-300">
                          ·
                        </span>
                        <span className="text-zinc-500 font-mono-num">
                          {slide.durationSeconds}s
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-zinc-900 truncate">
                    {slide.title || '(Full-bleed visual ad — no headline)'}
                  </h3>
                  {slide.subtitle && (
                    <p className="text-xs text-zinc-600 line-clamp-2">{slide.subtitle}</p>
                  )}
                  {slide.ctaLabel && slide.ctaTarget !== 'none' && (
                    <p className="text-[11px] text-[#991B1B] font-medium">
                      Button: &ldquo;{slide.ctaLabel}&rdquo; → {slide.ctaTarget}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                  <button
                    type="button"
                    disabled={busyId === slide.id}
                    onClick={() => handleEditSlide(slide)}
                    aria-label="Edit slide"
                    title="Edit"
                    className="min-w-[40px] min-h-[40px] rounded-xl border border-zinc-200 text-zinc-700 hover:bg-zinc-50 flex items-center justify-center"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={busyId === slide.id}
                    onClick={() => handleToggleActive(slide)}
                    aria-label={slide.isActive ? 'Hide slide' : 'Activate slide'}
                    title={slide.isActive ? 'Hide slide' : 'Show slide'}
                    className="min-w-[40px] min-h-[40px] rounded-xl border border-zinc-200 text-zinc-700 hover:bg-zinc-50 flex items-center justify-center"
                  >
                    {slide.isActive ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === slide.id}
                    onClick={() => handleDeleteSlide(slide)}
                    aria-label="Delete slide"
                    title="Delete"
                    className="min-w-[40px] min-h-[40px] rounded-xl border border-red-200 text-[#991B1B] hover:bg-red-50 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
