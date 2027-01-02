import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { UploadTask } from 'firebase/storage';
import {
  AlertCircle,
  CheckCircle2,
  Crop,
  Edit3,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import {
  deleteAdVideoFromFirebaseStorage,
  formatAdMediaBytes,
  MAX_AD_VIDEO_BYTES,
  resolveSelectedAdMediaKind,
  uploadAdVideoToFirebaseStorage,
  validateAdVideoFile,
} from '../lib/adMedia';
import { IMAGE_PRESETS, sanitizeStr } from '../lib/catalog';
import {
  deleteAdSlideFromFirestore,
  saveAdSlideToFirestore,
  subscribeToLiveAdSlides,
  syncAdSlidesToFirestoreIfNeeded,
} from '../lib/catalogSync';
import { formatUserFriendlyError } from '../lib/firebase';
import type {
  AdSlide,
  AdSlideCtaTarget,
  AdSlideFitMode,
  AdSlideMediaType,
} from '../types';
import { AdImageCropperModal, type AdCropApplyResult } from './AdImageCropperModal';
import { AdMediaFrame } from './AdMediaFrame';

interface AdminAdsManagerProps {
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onRefreshCatalog: () => Promise<void>;
}

interface SlideFormState {
  title: string;
  subtitle: string;
  mediaType: AdSlideMediaType;
  mediaUrl: string;
  originalMediaUrl: string;
  storagePath: string;
  videoMimeType: string;
  videoFileName: string;
  videoSizeBytes?: number;
  imageFitMode: AdSlideFitMode;
  focalPointX: number;
  focalPointY: number;
  mediaWidth?: number;
  mediaHeight?: number;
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
  originalMediaUrl: '',
  storagePath: '',
  videoMimeType: '',
  videoFileName: '',
  videoSizeBytes: undefined,
  imageFitMode: 'auto',
  focalPointX: 50,
  focalPointY: 50,
  mediaWidth: undefined,
  mediaHeight: undefined,
  ctaLabel: '',
  ctaTarget: 'menu',
  durationSeconds: '5',
  sortOrder: '10',
  isActive: true,
};

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_VIDEO_BYTES = MAX_AD_VIDEO_BYTES;

interface VideoUploadStatus {
  state: 'ready' | 'uploading' | 'success' | 'error';
  message: string;
}

function formatFitLabel(mode?: AdSlideFitMode): string {
  if (mode === 'cover') return 'Cover';
  if (mode === 'contain') return 'Contain';
  return 'Auto Fit';
}

export function AdminAdsManager({ onNotify, onRefreshCatalog }: AdminAdsManagerProps) {
  const [slides, setSlides] = useState<AdSlide[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSlide, setEditingSlide] = useState<AdSlide | null>(null);
  const [form, setForm] = useState<SlideFormState>(EMPTY_SLIDE_FORM);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [videoUploadStatus, setVideoUploadStatus] = useState<VideoUploadStatus | null>(null);
  const [pendingVideoFile, setPendingVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>('');
  const [isPreviewVideoPlaying, setIsPreviewVideoPlaying] = useState(false);
  const [isPreviewVideoMuted, setIsPreviewVideoMuted] = useState(true);
  const [previewVideoError, setPreviewVideoError] = useState<string | null>(null);
  const [failedInventoryVideoKeys, setFailedInventoryVideoKeys] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewViewport, setPreviewViewport] = useState<'mobile' | 'desktop'>('mobile');
  const [storageNote, setStorageNote] = useState<string | null>(null);
  const [cropperState, setCropperState] = useState<{
    isOpen: boolean;
    file: File | null;
    sourceUrl: string;
    fallbackUrl: string;
  }>({
    isOpen: false,
    file: null,
    sourceUrl: '',
    fallbackUrl: '',
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const uploadInFlightRef = useRef(false);
  const activeUploadTaskRef = useRef<UploadTask | null>(null);
  const unsavedUploadedVideoPathRef = useRef<string | null>(null);

  const firestoreLiveRef = useRef(false);

  const loadSlides = useCallback(async () => {
    if (isNativeBundledApp()) {
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest<AdSlide[]>('/api/admin/ads', { requireAuth: true });
      if (Array.isArray(data)) {
        if (!firestoreLiveRef.current) {
          setSlides(data);
        }
        void syncAdSlidesToFirestoreIfNeeded(data);
      }
    } catch (err) {
      console.warn('Secondary SQL ad slides refresh skipped:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeToLiveAdSlides(
      (liveSlides) => {
        firestoreLiveRef.current = true;
        setSlides(liveSlides);
        setLoading(false);
      },
      (err) => {
        console.warn('Admin live adSlides subscription error:', err);
      }
    );
    void loadSlides();
    return () => unsub();
  }, [loadSlides]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
    };
  }, [videoPreviewUrl]);

  const clearPendingLocalVideo = useCallback(() => {
    setPendingVideoFile(null);
    setVideoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setIsPreviewVideoPlaying(false);
    setPreviewVideoError(null);
  }, []);

  const cleanupUnsavedUploadedVideo = useCallback(() => {
    const unsavedPath = unsavedUploadedVideoPathRef.current;
    if (unsavedPath) {
      unsavedUploadedVideoPathRef.current = null;
      void deleteAdVideoFromFirebaseStorage(unsavedPath);
    }
  }, []);

  const resetForm = (options?: { keepUnsavedVideo?: boolean }) => {
    if (activeUploadTaskRef.current) {
      try {
        activeUploadTaskRef.current.cancel();
      } catch {
        // Ignore cancel failure during reset
      }
      activeUploadTaskRef.current = null;
    }
    uploadInFlightRef.current = false;
    setUploadingMedia(false);
    setUploadProgress(0);
    setVideoUploadStatus(null);
    clearPendingLocalVideo();
    if (!options?.keepUnsavedVideo) {
      cleanupUnsavedUploadedVideo();
    } else {
      unsavedUploadedVideoPathRef.current = null;
    }
    setEditingSlide(null);
    setForm(EMPTY_SLIDE_FORM);
    setStorageNote(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleEditSlide = (slide: AdSlide) => {
    cleanupUnsavedUploadedVideo();
    clearPendingLocalVideo();
    setUploadProgress(0);
    setVideoUploadStatus(
      slide.mediaType === 'video' && slide.mediaUrl
        ? {
            state: 'success',
            message: 'Loaded existing video advertisement. Play, replace, or update details below.',
          }
        : null
    );
    setEditingSlide(slide);
    setStorageNote(
      slide.originalMediaUrl ? 'Original high-res image preserved in Firebase Storage.' : null
    );
    setForm({
      title: slide.title || '',
      subtitle: slide.subtitle || '',
      mediaType: slide.mediaType === 'video' ? 'video' : 'image',
      mediaUrl: slide.mediaUrl || '',
      originalMediaUrl: slide.originalMediaUrl || '',
      storagePath: slide.storagePath || '',
      videoMimeType: slide.videoMimeType || '',
      videoFileName: slide.videoFileName || '',
      videoSizeBytes: slide.videoSizeBytes,
      imageFitMode:
        slide.imageFitMode === 'cover' || slide.imageFitMode === 'contain'
          ? slide.imageFitMode
          : 'auto',
      focalPointX: Number.isFinite(Number(slide.focalPointX)) ? Number(slide.focalPointX) : 50,
      focalPointY: Number.isFinite(Number(slide.focalPointY)) ? Number(slide.focalPointY) : 50,
      mediaWidth: slide.mediaWidth,
      mediaHeight: slide.mediaHeight,
      ctaLabel: slide.ctaLabel || '',
      ctaTarget: slide.ctaTarget || 'menu',
      durationSeconds: String(slide.durationSeconds || 5),
      sortOrder: String(slide.sortOrder ?? 10),
      isActive: Boolean(slide.isActive),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const uploadSelectedVideoToStorage = useCallback(
    async (fileToUpload: File) => {
      if (uploadInFlightRef.current) {
        return null;
      }

      uploadInFlightRef.current = true;
      setUploadingMedia(true);
      setUploadProgress(0);
      setVideoUploadStatus({
        state: 'uploading',
        message: 'Uploading video to Firebase Storage (advertisements/videos/)...',
      });

      try {
        const result = await uploadAdVideoToFirebaseStorage(fileToUpload, {
          onProgress: (pct) => {
            setUploadProgress(pct);
            setVideoUploadStatus({
              state: 'uploading',
              message:
                pct >= 100
                  ? 'Finalizing video download URL...'
                  : `Uploading video to Firebase Storage... ${pct}%`,
            });
          },
          onTaskCreated: (task) => {
            activeUploadTaskRef.current = task;
          },
        });

        cleanupUnsavedUploadedVideo();
        unsavedUploadedVideoPathRef.current = result.storagePath;

        clearPendingLocalVideo();
        setForm((prev) => ({
          ...prev,
          mediaType: 'video',
          mediaUrl: result.downloadUrl,
          originalMediaUrl: '',
          storagePath: result.storagePath,
          videoMimeType: result.contentType,
          videoFileName: result.fileName,
          videoSizeBytes: result.sizeBytes,
          mediaWidth: undefined,
          mediaHeight: undefined,
        }));
        setUploadProgress(100);
        setVideoUploadStatus({
          state: 'success',
          message: `Uploaded ${result.fileName} (${formatAdMediaBytes(result.sizeBytes)}) to Firebase Storage. Click Save Ad Slide below to publish.`,
        });
        onNotify('Video uploaded to Firebase Storage successfully.');
        return result;
      } catch (err) {
        const friendlyMessage = formatUserFriendlyError(err);
        setVideoUploadStatus({
          state: 'error',
          message: friendlyMessage,
        });
        onNotify(friendlyMessage, 'error');
        return null;
      } finally {
        uploadInFlightRef.current = false;
        activeUploadTaskRef.current = null;
        setUploadingMedia(false);
      }
    },
    [cleanupUnsavedUploadedVideo, clearPendingLocalVideo, onNotify]
  );

  const handleCancelVideoUpload = () => {
    if (activeUploadTaskRef.current) {
      try {
        activeUploadTaskRef.current.cancel();
      } catch {
        // Ignore cancel failure
      }
    }
  };

  const handleRemoveSelectedVideo = () => {
    if (uploadingMedia) return;
    cleanupUnsavedUploadedVideo();
    clearPendingLocalVideo();
    setUploadProgress(0);
    setVideoUploadStatus(null);
    setForm((prev) => ({
      ...prev,
      mediaUrl: '',
      storagePath: '',
      videoMimeType: '',
      videoFileName: '',
      videoSizeBytes: undefined,
    }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleTogglePreviewVideoPlayback = () => {
    const videoEl = previewVideoRef.current;
    if (!videoEl) return;
    if (videoEl.paused || videoEl.ended) {
      videoEl.play().catch((err) => {
        setPreviewVideoError(
          err instanceof Error && err.message
            ? `Unable to play video preview: ${err.message}`
            : 'Unable to play video preview in this browser.'
        );
      });
    } else {
      videoEl.pause();
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (uploadInFlightRef.current || uploadingMedia) {
      onNotify('A video upload is already in progress. Please wait or cancel it first.', 'error');
      e.target.value = '';
      return;
    }

    const kind = resolveSelectedAdMediaKind(file);

    if (kind === 'unsupported') {
      const msg =
        'Unsupported file format. Upload JPG, PNG, WebP images or MP4, WebM, MOV, M4V videos.';
      onNotify(msg, 'error');
      setVideoUploadStatus({ state: 'error', message: msg });
      e.target.value = '';
      return;
    }

    if (kind === 'image') {
      if (file.size > MAX_IMAGE_BYTES) {
        onNotify('Ad image must be 15 MB or smaller.', 'error');
        e.target.value = '';
        return;
      }
      clearPendingLocalVideo();
      setVideoUploadStatus(null);
      setCropperState({
        isOpen: true,
        file,
        sourceUrl: '',
        fallbackUrl: '',
      });
      e.target.value = '';
      return;
    }

    const validation = validateAdVideoFile(file);
    if (!validation.ok) {
      const errMsg = validation.error || 'Invalid video file.';
      setVideoUploadStatus({ state: 'error', message: errMsg });
      onNotify(errMsg, 'error');
      e.target.value = '';
      return;
    }

    cleanupUnsavedUploadedVideo();
    const localPreviewUrl = URL.createObjectURL(file);
    setVideoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return localPreviewUrl;
    });
    setPendingVideoFile(file);
    setPreviewVideoError(null);
    setIsPreviewVideoPlaying(false);
    setUploadProgress(0);
    setStorageNote(null);
    setForm((prev) => ({
      ...prev,
      mediaType: 'video',
      mediaUrl: '',
      originalMediaUrl: '',
      storagePath: '',
      videoMimeType: validation.contentType,
      videoFileName: validation.cleanFileName,
      videoSizeBytes: validation.sizeBytes,
      mediaWidth: undefined,
      mediaHeight: undefined,
    }));
    setVideoUploadStatus({
      state: 'ready',
      message: `Preview ready: ${validation.cleanFileName} (${formatAdMediaBytes(validation.sizeBytes)}). Play/pause to inspect, then click Upload Video or Save Ad Slide.`,
    });
    e.target.value = '';
  };

  const handleOpenCropEditorForCurrent = () => {
    const primary = (form.originalMediaUrl || form.mediaUrl).trim();
    if (!primary) return;
    setCropperState({
      isOpen: true,
      file: null,
      sourceUrl: primary,
      fallbackUrl: form.mediaUrl.trim(),
    });
  };

  const handleCropApplied = (result: AdCropApplyResult) => {
    setForm((prev) => ({
      ...prev,
      mediaType: 'image',
      mediaUrl: result.mediaUrl,
      originalMediaUrl: result.originalMediaUrl ?? prev.originalMediaUrl,
      imageFitMode: result.imageFitMode,
      focalPointX: result.focalPointX,
      focalPointY: result.focalPointY,
      mediaWidth: result.mediaWidth,
      mediaHeight: result.mediaHeight,
    }));

    if (result.archivedInStorage) {
      setStorageNote(
        `Optimized (${result.mediaWidth}×${result.mediaHeight}px · ${Math.max(1, Math.round(result.byteSize / 1024))} KB) & original archived in Firebase Storage.`
      );
      onNotify('Ad image cropped, optimized, and original archived. Click Save to publish.');
    } else {
      setStorageNote(
        result.byteSize > 0
          ? `Optimized (${result.mediaWidth}×${result.mediaHeight}px · ${Math.max(1, Math.round(result.byteSize / 1024))} KB) for fast mobile delivery.${
              result.storageNote ? ' Deploy storage.rules to archive originals in Cloud Storage.' : ''
            }`
          : 'Updated ad framing and focal point. Click Save to publish.'
      );
      onNotify('Ad image framing updated. Click Save to publish.');
    }

    setCropperState({ isOpen: false, file: null, sourceUrl: '', fallbackUrl: '' });
  };

  const handleSaveSlide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || uploadingMedia || uploadInFlightRef.current) return;

    let resolvedMediaUrl = sanitizeStr(form.mediaUrl, 1000);
    let resolvedStoragePath = sanitizeStr(form.storagePath, 300);
    let resolvedVideoMime = sanitizeStr(form.videoMimeType, 80);
    let resolvedVideoFileName = sanitizeStr(form.videoFileName, 200);
    let resolvedVideoSizeBytes = form.videoSizeBytes;
    let resolvedMediaType: AdSlideMediaType = form.mediaType;

    // If admin selected a local video file and clicked Save directly, upload it to Firebase Storage first
    if (pendingVideoFile && !resolvedMediaUrl) {
      const uploadedVideo = await uploadSelectedVideoToStorage(pendingVideoFile);
      if (!uploadedVideo) {
        return;
      }
      resolvedMediaType = 'video';
      resolvedMediaUrl = sanitizeStr(uploadedVideo.downloadUrl, 1000);
      resolvedStoragePath = sanitizeStr(uploadedVideo.storagePath, 300);
      resolvedVideoMime = sanitizeStr(uploadedVideo.contentType, 80);
      resolvedVideoFileName = sanitizeStr(uploadedVideo.fileName, 200);
      resolvedVideoSizeBytes = uploadedVideo.sizeBytes;
    }

    if (!resolvedMediaUrl) {
      onNotify('Please upload an image or video, or choose a media URL first.', 'error');
      return;
    }

    const duration = Math.max(3, Math.min(20, Math.floor(Number(form.durationSeconds) || 5)));
    const sortOrder = Math.max(0, Math.min(999, Math.floor(Number(form.sortOrder) || 10)));
    const cleanedOriginalUrl = sanitizeStr(form.originalMediaUrl, 1000);

    setSaving(true);
    try {
      const payload = {
        title: sanitizeStr(form.title, 120),
        subtitle: sanitizeStr(form.subtitle, 240),
        mediaType: resolvedMediaType,
        mediaUrl: resolvedMediaUrl,
        ...(cleanedOriginalUrl ? { originalMediaUrl: cleanedOriginalUrl } : {}),
        ...(resolvedMediaType === 'video'
          ? {
              ...(resolvedStoragePath ? { storagePath: resolvedStoragePath } : {}),
              ...(resolvedVideoMime ? { videoMimeType: resolvedVideoMime } : {}),
              ...(resolvedVideoFileName ? { videoFileName: resolvedVideoFileName } : {}),
              ...(resolvedVideoSizeBytes && resolvedVideoSizeBytes > 0
                ? { videoSizeBytes: resolvedVideoSizeBytes }
                : {}),
            }
          : {
              imageFitMode: form.imageFitMode,
              focalPointX: Math.round(Math.min(100, Math.max(0, form.focalPointX))),
              focalPointY: Math.round(Math.min(100, Math.max(0, form.focalPointY))),
              ...(form.mediaWidth && form.mediaWidth > 0 ? { mediaWidth: form.mediaWidth } : {}),
              ...(form.mediaHeight && form.mediaHeight > 0
                ? { mediaHeight: form.mediaHeight }
                : {}),
            }),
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

      // If an existing video slide's media changed, clean up the replaced Firebase Storage video
      if (
        editingSlide &&
        editingSlide.mediaType === 'video' &&
        editingSlide.mediaUrl &&
        editingSlide.mediaUrl !== resolvedMediaUrl
      ) {
        void deleteAdVideoFromFirebaseStorage(editingSlide.storagePath || editingSlide.mediaUrl);
      }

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
      resetForm({ keepUnsavedVideo: true });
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
              originalMediaUrl: slide.originalMediaUrl,
              imageFitMode: slide.imageFitMode,
              focalPointX: slide.focalPointX,
              focalPointY: slide.focalPointY,
              mediaWidth: slide.mediaWidth,
              mediaHeight: slide.mediaHeight,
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
      if (slide.mediaType === 'video' || slide.storagePath) {
        void deleteAdVideoFromFirebaseStorage(slide.storagePath || slide.mediaUrl);
      }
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
        resetForm({ keepUnsavedVideo: true });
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
  const effectiveVideoPreviewUrl = videoPreviewUrl || form.mediaUrl.trim();
  const hasAnyPreviewMedia = Boolean(
    form.mediaType === 'video' ? effectiveVideoPreviewUrl : form.mediaUrl.trim()
  );
  const hasPreviewOverlay = Boolean(
    form.title.trim() ||
      form.subtitle.trim() ||
      (form.ctaLabel.trim() && form.ctaTarget !== 'none')
  );

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Form: Add / Edit Image or Video Ad Slide */}
        <section className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
          <div>
            <h1 className="font-display text-xl font-bold text-zinc-900">
              {editingSlide ? 'Edit Ad Slide' : 'Add Ad Image or Video'}
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              Upload any portrait, square, or landscape ad (JPG, PNG, WebP up to 15 MB) to crop, set its focus area, and auto-optimize, or upload a video (MP4, WebM, MOV, M4V up to {formatAdMediaBytes(MAX_VIDEO_BYTES)}).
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
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v,video/*,.mp4,.webm,.mov,.m4v,.ogv"
                onChange={handleFileSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingMedia || saving}
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-dashed border-zinc-300 hover:border-[#991B1B] bg-zinc-50 hover:bg-red-50/40 text-xs font-semibold text-zinc-700 flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {uploadingMedia ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" />
                    <span>Uploading video... {uploadProgress}%</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-[#991B1B]" />
                    <span>Choose Image (Opens Crop & Fit Tool) or Video</span>
                  </>
                )}
              </button>

              {uploadingMedia && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-zinc-800">
                      Uploading to Firebase Storage...
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-bold text-[#991B1B]">
                        {uploadProgress}%
                      </span>
                      <button
                        type="button"
                        onClick={handleCancelVideoUpload}
                        className="px-2 py-0.5 rounded-md border border-zinc-300 bg-white text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={uploadProgress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-full h-2 rounded-full bg-zinc-200 overflow-hidden"
                  >
                    <div
                      className="h-full bg-[#991B1B] transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(0, uploadProgress))}%` }}
                    />
                  </div>
                </div>
              )}

              {videoUploadStatus && videoUploadStatus.state !== 'uploading' && (
                <div
                  className={`rounded-xl border px-3 py-2 text-[11px] font-medium flex items-start gap-2 ${
                    videoUploadStatus.state === 'error'
                      ? 'bg-red-50 border-red-200 text-[#991B1B]'
                      : videoUploadStatus.state === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {videoUploadStatus.state === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : videoUploadStatus.state === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <Film className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span className="leading-snug">{videoUploadStatus.message}</span>
                </div>
              )}

              {storageNote && (
                <p className="text-[11px] text-emerald-700 font-medium">{storageNote}</p>
              )}
            </div>

            {/* Media Type Switcher */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={uploadingMedia}
                onClick={() => setForm((f) => ({ ...f, mediaType: 'image' }))}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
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
                disabled={uploadingMedia}
                onClick={() => setForm((f) => ({ ...f, mediaType: 'video' }))}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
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
                required={!pendingVideoFile}
                maxLength={1000}
                placeholder="Upload a file above or paste an HTTPS image/video URL"
                value={form.mediaUrl}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  setPreviewVideoError(null);
                  setForm((f) => ({
                    ...f,
                    mediaUrl: nextUrl,
                    originalMediaUrl: '',
                    storagePath: '',
                    mediaWidth: undefined,
                    mediaHeight: undefined,
                  }));
                }}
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
                    disabled={uploadingMedia}
                    onClick={() => {
                      cleanupUnsavedUploadedVideo();
                      clearPendingLocalVideo();
                      setVideoUploadStatus(null);
                      setForm((f) => ({
                        ...f,
                        mediaType: 'image',
                        mediaUrl: preset.url,
                        originalMediaUrl: '',
                        storagePath: '',
                        videoMimeType: '',
                        videoFileName: '',
                        videoSizeBytes: undefined,
                        imageFitMode: 'auto',
                        focalPointX: 50,
                        focalPointY: 50,
                        mediaWidth: undefined,
                        mediaHeight: undefined,
                      }));
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-60 ${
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

            {/* Live Customer Ads Display Box Preview + Quick Framing & Video Controls */}
            {hasAnyPreviewMedia && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-700">
                    {form.mediaType === 'video' ? 'Video Ad Preview' : 'Customer Ads Box Preview'}
                  </span>
                  {form.mediaType === 'video' ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pendingVideoFile && !form.mediaUrl.trim() && (
                        <button
                          type="button"
                          disabled={uploadingMedia || saving}
                          onClick={() => {
                            if (pendingVideoFile) {
                              void uploadSelectedVideoToStorage(pendingVideoFile);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          {uploadingMedia ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Upload className="w-3 h-3" />
                          )}
                          <span>{uploadingMedia ? `${uploadProgress}%` : 'Upload Video'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={uploadingMedia || saving}
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-300 hover:border-[#991B1B] text-[11px] font-semibold text-zinc-800 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                      >
                        <RefreshCw className="w-3 h-3 text-[#991B1B]" />
                        <span>Replace Video</span>
                      </button>
                      <button
                        type="button"
                        disabled={uploadingMedia || saving}
                        onClick={handleRemoveSelectedVideo}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-red-200 hover:bg-red-50 text-[11px] font-semibold text-[#991B1B] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg bg-zinc-200/75 p-0.5 gap-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('mobile')}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                            previewViewport === 'mobile'
                              ? 'bg-white text-zinc-900 shadow-sm'
                              : 'text-zinc-600'
                          }`}
                        >
                          <Smartphone className="w-3 h-3" />
                          <span>Mobile</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('desktop')}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                            previewViewport === 'desktop'
                              ? 'bg-white text-zinc-900 shadow-sm'
                              : 'text-zinc-600'
                          }`}
                        >
                          <Monitor className="w-3 h-3" />
                          <span>Desktop</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleOpenCropEditorForCurrent}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-300 hover:border-[#991B1B] text-[11px] font-semibold text-zinc-800 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Crop className="w-3 h-3 text-[#991B1B]" />
                        <span>Crop & Position</span>
                      </button>
                    </div>
                  )}
                </div>

                <div
                  className={`w-full ${
                    form.mediaType === 'video'
                      ? 'aspect-[16/9]'
                      : previewViewport === 'mobile'
                      ? 'aspect-[16/10]'
                      : 'aspect-[21/9]'
                  } rounded-xl overflow-hidden bg-[#141416] border border-zinc-300 relative`}
                >
                  {form.mediaType === 'video' ? (
                    previewVideoError ? (
                      <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-zinc-200 gap-1.5">
                        <AlertCircle className="w-6 h-6 text-amber-300" />
                        <p className="text-xs font-semibold">Video preview could not load</p>
                        <p className="text-[11px] text-zinc-400 max-w-xs">{previewVideoError}</p>
                      </div>
                    ) : (
                      <video
                        ref={previewVideoRef}
                        key={effectiveVideoPreviewUrl}
                        src={effectiveVideoPreviewUrl}
                        controls
                        muted={isPreviewVideoMuted}
                        playsInline
                        preload="metadata"
                        onPlay={() => setIsPreviewVideoPlaying(true)}
                        onPause={() => setIsPreviewVideoPlaying(false)}
                        onEnded={() => setIsPreviewVideoPlaying(false)}
                        onError={() =>
                          setPreviewVideoError(
                            'Your browser cannot decode this video format or URL. Try an H.264 MP4 or WebM file.'
                          )
                        }
                        className="w-full h-full object-cover"
                      />
                    )
                  ) : (
                    <>
                      <AdMediaFrame
                        src={form.mediaUrl}
                        alt={form.title || 'Ad slide preview'}
                        fitMode={form.imageFitMode}
                        focalPointX={form.focalPointX}
                        focalPointY={form.focalPointY}
                        mediaWidth={form.mediaWidth}
                        mediaHeight={form.mediaHeight}
                        hasArrows
                        hasBottomCaption={hasPreviewOverlay}
                      />
                      {hasPreviewOverlay && (
                        <>
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-[5]" />
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-3 flex items-end justify-between gap-2">
                            <div className="min-w-0">
                              {form.title.trim() && (
                                <p className="text-xs font-bold text-white truncate">
                                  {form.title}
                                </p>
                              )}
                              {form.subtitle.trim() && (
                                <p className="text-[10px] text-zinc-200 line-clamp-1">
                                  {form.subtitle}
                                </p>
                              )}
                            </div>
                            {form.ctaLabel.trim() && form.ctaTarget !== 'none' && (
                              <span className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-[10px] font-semibold text-white whitespace-nowrap shrink-0">
                                {form.ctaLabel}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>

                {form.mediaType === 'video' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        disabled={Boolean(previewVideoError)}
                        onClick={handleTogglePreviewVideoPlayback}
                        className="px-2.5 py-1 rounded-lg bg-[#141416] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {isPreviewVideoPlaying ? (
                          <>
                            <Pause className="w-3 h-3" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" />
                            <span>Play</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(previewVideoError)}
                        onClick={() => setIsPreviewVideoMuted((prev) => !prev)}
                        className="px-2 py-1 rounded-lg bg-white border border-zinc-200 text-zinc-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {isPreviewVideoMuted ? (
                          <>
                            <VolumeX className="w-3 h-3" />
                            <span>Muted</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3" />
                            <span>Sound On</span>
                          </>
                        )}
                      </button>
                    </div>
                    <span className="truncate text-zinc-500">
                      {form.videoFileName ? `${form.videoFileName}` : 'Video Ad'}
                      {form.videoSizeBytes ? ` · ${formatAdMediaBytes(form.videoSizeBytes)}` : ''}
                      {form.mediaUrl.trim() ? ' · Cloud Ready' : ' · Local Preview'}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600">
                    <span>
                      Fit:{' '}
                      <strong className="text-zinc-900">{formatFitLabel(form.imageFitMode)}</strong>
                      {' · '}
                      Focus{' '}
                      <span className="font-mono-num">
                        {form.focalPointX}%, {form.focalPointY}%
                      </span>
                      {form.mediaWidth && form.mediaHeight
                        ? ` · ${form.mediaWidth}×${form.mediaHeight}px`
                        : ''}
                    </span>

                    <div className="flex items-center gap-1">
                      {(['auto', 'cover', 'contain'] as AdSlideFitMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, imageFitMode: mode }))}
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${
                            form.imageFitMode === mode
                              ? 'bg-[#141416] text-white border-[#141416]'
                              : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                          }`}
                        >
                          {formatFitLabel(mode)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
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
                {saving || uploadingMedia ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {uploadingMedia
                    ? `Uploading ${uploadProgress}%...`
                    : pendingVideoFile && !form.mediaUrl.trim()
                    ? editingSlide
                      ? 'Upload & Update Slide'
                      : 'Upload & Save Ad Slide'
                    : editingSlide
                    ? 'Update Slide'
                    : 'Save Ad Slide'}
                </span>
              </button>
              {editingSlide && (
                <button
                  type="button"
                  disabled={uploadingMedia || saving}
                  onClick={() => resetForm()}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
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
                  : 'No custom slides active yet — showing Bailen Food Hub default dish showcase until you publish your first slide.'}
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
                Upload portrait, square, or landscape ad images on the left to crop, optimize, and auto-fit them to the Customer Ads Box. Videos play automatically with mute/play controls.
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
                      failedInventoryVideoKeys[`${slide.id}::${slide.mediaUrl}`] ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center text-zinc-300 gap-1">
                          <Film className="w-5 h-5 text-amber-300" />
                          <span className="text-[10px] font-medium">Video unavailable</span>
                        </div>
                      ) : (
                        <video
                          key={slide.mediaUrl}
                          src={slide.mediaUrl}
                          muted
                          playsInline
                          preload="metadata"
                          onError={() =>
                            setFailedInventoryVideoKeys((prev) => ({
                              ...prev,
                              [`${slide.id}::${slide.mediaUrl}`]: true,
                            }))
                          }
                          className="w-full h-full object-cover"
                        />
                      )
                    ) : (
                      <AdMediaFrame
                        src={slide.mediaUrl}
                        alt={slide.title || 'Ad slide'}
                        fitMode={slide.imageFitMode}
                        focalPointX={slide.focalPointX}
                        focalPointY={slide.focalPointY}
                        mediaWidth={slide.mediaWidth}
                        mediaHeight={slide.mediaHeight}
                        compact
                      />
                    )}
                    <span className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-semibold text-white uppercase tracking-wide flex items-center gap-1">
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
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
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
                      {slide.mediaType === 'video' ? (
                        <>
                          {slide.videoSizeBytes ? (
                            <>
                              <span aria-hidden="true" className="text-zinc-300">
                                ·
                              </span>
                              <span className="text-zinc-500 font-mono-num">
                                {formatAdMediaBytes(slide.videoSizeBytes)}
                              </span>
                            </>
                          ) : null}
                          {slide.storagePath && (
                            <>
                              <span aria-hidden="true" className="text-zinc-300">
                                ·
                              </span>
                              <span className="text-emerald-700 font-medium">
                                Cloud Video
                              </span>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <span aria-hidden="true" className="text-zinc-300">
                            ·
                          </span>
                          <span className="text-zinc-500 font-mono-num">
                            {slide.durationSeconds}s
                          </span>
                          <span aria-hidden="true" className="text-zinc-300">
                            ·
                          </span>
                          <span className="text-zinc-500">
                            {formatFitLabel(slide.imageFitMode)}
                          </span>
                          {slide.mediaWidth && slide.mediaHeight ? (
                            <>
                              <span aria-hidden="true" className="text-zinc-300">
                                ·
                              </span>
                              <span className="text-zinc-500 font-mono-num">
                                {slide.mediaWidth}×{slide.mediaHeight}
                              </span>
                            </>
                          ) : null}
                          {slide.originalMediaUrl && (
                            <>
                              <span aria-hidden="true" className="text-zinc-300">
                                ·
                              </span>
                              <span className="text-emerald-700 font-medium">
                                Original Saved
                              </span>
                            </>
                          )}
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
                      title="Edit & Crop"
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

      {/* Interactive Crop, Focal Point & Optimization Modal */}
      <AdImageCropperModal
        isOpen={cropperState.isOpen}
        sourceFile={cropperState.file}
        sourceUrl={cropperState.sourceUrl}
        fallbackUrl={cropperState.fallbackUrl}
        initialFitMode={form.imageFitMode}
        initialFocalX={form.focalPointX}
        initialFocalY={form.focalPointY}
        slideTitle={form.title}
        slideSubtitle={form.subtitle}
        slideCtaLabel={form.ctaTarget !== 'none' ? form.ctaLabel : ''}
        onClose={() =>
          setCropperState({ isOpen: false, file: null, sourceUrl: '', fallbackUrl: '' })
        }
        onApply={handleCropApplied}
      />
    </>
  );
}
