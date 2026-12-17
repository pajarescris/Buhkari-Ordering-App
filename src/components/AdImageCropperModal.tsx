import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crosshair,
  Loader2,
  Monitor,
  Move,
  RotateCw,
  Smartphone,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AD_CROP_PRESETS,
  type AdCropPresetId,
  computeCropWindow,
  getRotatedDimensions,
  loadImageElement,
  renderCroppedOptimizedAdImage,
  uploadOptimizedAdAssetToFirestore,
  uploadOriginalAdToFirebaseStorage,
} from '../lib/adMedia';
import { FSMEDIA_PREFIX, resolveMediaAssetUrl } from '../lib/catalogSync';
import { formatUserFriendlyError } from '../lib/firebase';
import type { AdSlideFitMode } from '../types';
import { AdMediaFrame } from './AdMediaFrame';

export interface AdCropApplyResult {
  mediaUrl: string;
  originalMediaUrl?: string;
  imageFitMode: AdSlideFitMode;
  focalPointX: number;
  focalPointY: number;
  mediaWidth: number;
  mediaHeight: number;
  byteSize: number;
  archivedInStorage: boolean;
  storageNote?: string;
}

interface AdImageCropperModalProps {
  isOpen: boolean;
  sourceFile: File | null;
  sourceUrl: string;
  fallbackUrl?: string;
  initialFitMode?: AdSlideFitMode;
  initialFocalX?: number;
  initialFocalY?: number;
  slideTitle?: string;
  slideSubtitle?: string;
  slideCtaLabel?: string;
  onClose: () => void;
  onApply: (result: AdCropApplyResult) => void;
}

const FIT_MODE_OPTIONS: { value: AdSlideFitMode; label: string; hint: string }[] = [
  {
    value: 'auto',
    label: 'Auto Smart Fit',
    hint: 'Landscape banners fill edge-to-edge; portrait, square, and small images stay unclipped with ambient framing.',
  },
  {
    value: 'cover',
    label: 'Fill Box (Cover)',
    hint: 'Edge-to-edge fill anchored around your chosen focal point across all viewports.',
  },
  {
    value: 'contain',
    label: 'Fit Whole Image',
    hint: 'Always displays 100% of the ad inside safe padded bounds with a blurred ambient backdrop.',
  },
];

export function AdImageCropperModal({
  isOpen,
  sourceFile,
  sourceUrl,
  fallbackUrl,
  initialFitMode = 'auto',
  initialFocalX = 50,
  initialFocalY = 50,
  slideTitle = '',
  slideSubtitle = '',
  slideCtaLabel = '',
  onClose,
  onApply,
}: AdImageCropperModalProps) {
  const [loadingSource, setLoadingSource] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [canvasExportAllowed, setCanvasExportAllowed] = useState(true);
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number }>({
    width: 1600,
    height: 900,
  });

  const [presetId, setPresetId] = useState<AdCropPresetId>('banner');
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0.5);
  const [offsetY, setOffsetY] = useState(0.5);
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const [fitMode, setFitMode] = useState<AdSlideFitMode>(initialFitMode);
  const [focalPointX, setFocalPointX] = useState(initialFocalX);
  const [focalPointY, setFocalPointY] = useState(initialFocalY);
  const [interactionTool, setInteractionTool] = useState<'pan' | 'focus'>('pan');
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const activePreset = useMemo(
    () => AD_CROP_PRESETS.find((p) => p.id === presetId) ?? AD_CROP_PRESETS[0],
    [presetId]
  );

  // Choose sensible default preset matching uploaded photo orientation (preserve portrait/square automatically)
  const pickDefaultPreset = useCallback((w: number, h: number): AdCropPresetId => {
    const ratio = w / Math.max(1, h);
    if (ratio < 0.9) return 'portrait';
    if (ratio <= 1.15) return 'square';
    if (ratio >= 2.1) return 'wide';
    return 'banner';
  }, []);

  // Load image source (local File objectURL, fsmedia:// asset, or HTTPS URL with CORS fallback)
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    let createdObjectUrl: string | null = null;

    setLoadingSource(true);
    setLoadError(null);
    setApplyError(null);
    setImgEl(null);
    setFitMode(initialFitMode);
    setFocalPointX(Number.isFinite(initialFocalX) ? initialFocalX : 50);
    setFocalPointY(Number.isFinite(initialFocalY) ? initialFocalY : 50);
    setZoom(1);
    setOffsetX(0.5);
    setOffsetY(0.5);
    setRotationDeg(0);
    setInteractionTool('pan');

    const load = async () => {
      try {
        let targetSrc = sourceUrl.trim();
        if (sourceFile) {
          createdObjectUrl = URL.createObjectURL(sourceFile);
          targetSrc = createdObjectUrl;
        } else if (targetSrc.startsWith(FSMEDIA_PREFIX)) {
          const resolved = await resolveMediaAssetUrl(targetSrc);
          if (!resolved) throw new Error('Could not resolve stored advertisement image.');
          targetSrc = resolved;
        }

        if (!targetSrc) {
          throw new Error('No image selected to edit.');
        }

        let loadedImg: HTMLImageElement;
        let exportable = true;

        try {
          loadedImg = await loadImageElement(targetSrc, true);
        } catch {
          // If original Storage URL lacks CORS headers, try fallbackUrl (e.g. fsmedia://) before giving up export
          if (fallbackUrl && fallbackUrl !== sourceUrl) {
            const fbResolved = fallbackUrl.startsWith(FSMEDIA_PREFIX)
              ? await resolveMediaAssetUrl(fallbackUrl)
              : fallbackUrl;
            if (fbResolved) {
              try {
                loadedImg = await loadImageElement(fbResolved, true);
              } catch {
                loadedImg = await loadImageElement(targetSrc, false);
                exportable = false;
              }
            } else {
              loadedImg = await loadImageElement(targetSrc, false);
              exportable = false;
            }
          } else {
            loadedImg = await loadImageElement(targetSrc, false);
            exportable = false;
          }
        }

        if (cancelled) return;
        const natW = Math.max(1, loadedImg.naturalWidth || 1600);
        const natH = Math.max(1, loadedImg.naturalHeight || 900);
        setImgEl(loadedImg);
        setCanvasExportAllowed(exportable);
        setNaturalDims({ width: natW, height: natH });
        setPresetId(pickDefaultPreset(natW, natH));
        setPreviewDataUrl(loadedImg.src);
      } catch (err) {
        if (cancelled) return;
        setLoadError(formatUserFriendlyError(err));
      } finally {
        if (!cancelled) {
          setLoadingSource(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [isOpen, sourceFile, sourceUrl, fallbackUrl, initialFitMode, initialFocalX, initialFocalY, pickDefaultPreset]);

  const cropGeometry = useMemo(() => {
    const rot = getRotatedDimensions(naturalDims.width, naturalDims.height, rotationDeg);
    const windowRect = computeCropWindow(rot.width, rot.height, {
      aspectRatio: activePreset.ratio,
      zoom,
      offsetX,
      offsetY,
    });
    const outLong = Math.min(1600, Math.max(windowRect.sw, windowRect.sh));
    const scale = Math.min(1, outLong / Math.max(1, windowRect.sw, windowRect.sh));
    return {
      rotW: rot.width,
      rotH: rot.height,
      ...windowRect,
      outW: Math.max(1, Math.round(windowRect.sw * scale)),
      outH: Math.max(1, Math.round(windowRect.sh * scale)),
    };
  }, [naturalDims, rotationDeg, activePreset.ratio, zoom, offsetX, offsetY]);

  const isLowResCrop = Math.max(cropGeometry.sw, cropGeometry.sh) < 520;

  // Render crisp interactive stage canvas + throttled Customer Box Preview thumbnail
  useEffect(() => {
    if (!isOpen || !imgEl) return;
    const canvas = stageCanvasRef.current;
    if (!canvas) return;

    const previewRatio = cropGeometry.sw / Math.max(1, cropGeometry.sh);
    const maxStageW = 540;
    const maxStageH = 300;
    let drawW = maxStageW;
    let drawH = Math.round(drawW / previewRatio);
    if (drawH > maxStageH) {
      drawH = maxStageH;
      drawW = Math.round(drawH * previewRatio);
    }
    drawW = Math.max(120, drawW);
    drawH = Math.max(100, drawH);

    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, drawW, drawH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Draw rotated source onto temp canvas only when rotated, else draw crop directly
    if (rotationDeg === 0) {
      ctx.drawImage(
        imgEl,
        cropGeometry.sx,
        cropGeometry.sy,
        cropGeometry.sw,
        cropGeometry.sh,
        0,
        0,
        drawW,
        drawH
      );
    } else {
      const rotCanvas = document.createElement('canvas');
      rotCanvas.width = cropGeometry.rotW;
      rotCanvas.height = cropGeometry.rotH;
      const rotCtx = rotCanvas.getContext('2d');
      if (rotCtx) {
        rotCtx.translate(cropGeometry.rotW / 2, cropGeometry.rotH / 2);
        rotCtx.rotate((rotationDeg * Math.PI) / 180);
        rotCtx.drawImage(
          imgEl,
          -naturalDims.width / 2,
          -naturalDims.height / 2,
          naturalDims.width,
          naturalDims.height
        );
        ctx.drawImage(
          rotCanvas,
          cropGeometry.sx,
          cropGeometry.sy,
          cropGeometry.sw,
          cropGeometry.sh,
          0,
          0,
          drawW,
          drawH
        );
      }
    }

    if (!canvasExportAllowed) {
      setPreviewDataUrl(imgEl.src);
      return;
    }

    const timer = window.setTimeout(() => {
      try {
        setPreviewDataUrl(canvas.toDataURL('image/jpeg', 0.84));
      } catch {
        setPreviewDataUrl(imgEl.src);
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [isOpen, imgEl, cropGeometry, rotationDeg, naturalDims, canvasExportAllowed]);

  const updateFocalFromPointer = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pctX = Math.round(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
    const pctY = Math.round(Math.min(100, Math.max(0, ((clientY - rect.top) / rect.height) * 100)));
    setFocalPointX(pctX);
    setFocalPointY(pctY);
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    if (interactionTool === 'focus') {
      updateFocalFromPointer(e.clientX, e.clientY, el);
      dragStateRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        startOffsetX: offsetX,
        startOffsetY: offsetY,
      };
      return;
    }
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: offsetX,
      startOffsetY: offsetY,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const state = dragStateRef.current;
    if (!state || !state.active) return;
    const el = e.currentTarget;

    if (interactionTool === 'focus') {
      updateFocalFromPointer(e.clientX, e.clientY, el);
      return;
    }

    const rect = el.getBoundingClientRect();
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    const sensitivity = 1 / Math.max(0.6, zoom * 0.85);
    const nextX = state.startOffsetX - (dx / Math.max(100, rect.width)) * sensitivity;
    const nextY = state.startOffsetY - (dy / Math.max(100, rect.height)) * sensitivity;
    setOffsetX(Math.min(1, Math.max(0, nextX)));
    setOffsetY(Math.min(1, Math.max(0, nextY)));
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
  };

  const handleApplyCrop = async () => {
    if (!imgEl) return;
    setApplying(true);
    setApplyError(null);

    try {
      if (!canvasExportAllowed) {
        // Cross-origin URL without CORS headers: keep existing URL and save updated fitMode + focal point
        onApply({
          mediaUrl: fallbackUrl || sourceUrl,
          originalMediaUrl: sourceUrl,
          imageFitMode: fitMode,
          focalPointX,
          focalPointY,
          mediaWidth: naturalDims.width,
          mediaHeight: naturalDims.height,
          byteSize: 0,
          archivedInStorage: Boolean(sourceUrl && sourceUrl.includes('firebasestorage')),
        });
        return;
      }

      const rendered = await renderCroppedOptimizedAdImage(imgEl, {
        aspectRatio: activePreset.ratio,
        zoom,
        offsetX,
        offsetY,
        rotationDeg,
      });

      const [optimizedMediaUrl, storageArchive] = await Promise.all([
        uploadOptimizedAdAssetToFirestore(rendered),
        sourceFile
          ? uploadOriginalAdToFirebaseStorage(sourceFile, slideTitle || 'ad')
          : Promise.resolve(null),
      ]);

      onApply({
        mediaUrl: optimizedMediaUrl,
        originalMediaUrl: storageArchive?.url ?? (sourceFile ? undefined : sourceUrl || undefined),
        imageFitMode: fitMode,
        focalPointX,
        focalPointY,
        mediaWidth: rendered.width,
        mediaHeight: rendered.height,
        byteSize: rendered.byteSize,
        archivedInStorage: Boolean(storageArchive?.archivedInStorage),
        storageNote: storageArchive?.errorNote,
      });
    } catch (err) {
      setApplyError(formatUserFriendlyError(err));
    } finally {
      setApplying(false);
    }
  };

  if (!isOpen) return null;

  const activeFitOption =
    FIT_MODE_OPTIONS.find((opt) => opt.value === fitMode) ?? FIT_MODE_OPTIONS[0];
  const hasOverlayContent = Boolean(
    slideTitle.trim() || slideSubtitle.trim() || slideCtaLabel.trim()
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop, position, and optimize advertisement image"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-5xl bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-zinc-200 overflow-hidden my-auto max-h-[95vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-zinc-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-zinc-900 truncate">
              Crop, Position & Optimize Ad Image
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5 truncate">
              Frame the important visual area and verify how it fits on mobile & desktop before publishing.
            </p>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            aria-label="Close editor"
            className="min-w-[40px] min-h-[40px] rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">
          {loadingSource ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-sm text-zinc-600">
              <Loader2 className="w-6 h-6 animate-spin text-[#991B1B]" />
              <span>Preparing high-resolution ad workspace...</span>
            </div>
          ) : loadError ? (
            <div className="py-12 px-4 text-center space-y-3">
              <p className="text-sm font-semibold text-red-700">{loadError}</p>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left 7 Cols: Interactive Crop & Focal Stage */}
              <div className="lg:col-span-7 space-y-4">
                {/* Tool Switcher + Aspect Presets */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-zinc-100 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setInteractionTool('pan')}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        interactionTool === 'pan'
                          ? 'bg-white text-zinc-900 shadow-sm'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" />
                      <span>Pan & Crop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInteractionTool('focus')}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        interactionTool === 'focus'
                          ? 'bg-white text-[#991B1B] shadow-sm'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>Set Focus Pin</span>
                    </button>
                  </div>

                  <span className="text-[11px] font-mono-num text-zinc-500">
                    Source {naturalDims.width}×{naturalDims.height}px · Crop {cropGeometry.outW}×{cropGeometry.outH}px
                  </span>
                </div>

                {/* Aspect Ratio Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {AD_CROP_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!canvasExportAllowed}
                      onClick={() => {
                        setPresetId(preset.id);
                        setOffsetX(0.5);
                        setOffsetY(0.5);
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                        presetId === preset.id
                          ? 'bg-[#141416] text-white border-[#141416]'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  ))}
                </div>

                {/* Interactive Canvas Viewport */}
                <div className="relative rounded-2xl bg-[#0E0E10] border border-zinc-800 min-h-[240px] sm:min-h-[300px] flex items-center justify-center p-3 overflow-hidden">
                  <div className="relative inline-flex items-center justify-center max-w-full">
                    <canvas
                      ref={stageCanvasRef}
                      onPointerDown={handleStagePointerDown}
                      onPointerMove={handleStagePointerMove}
                      onPointerUp={handleStagePointerUp}
                      onPointerCancel={handleStagePointerUp}
                      className={`max-w-full max-h-[280px] rounded-lg shadow-lg touch-none ${
                        interactionTool === 'focus' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                      }`}
                    />
                    {/* Rule-of-thirds overlay */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-lg border border-white/25"
                    >
                      <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
                      <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
                      <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
                      <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
                    </div>
                    {/* Focal Point Target Marker */}
                    <div
                      aria-hidden="true"
                      style={{
                        left: `${focalPointX}%`,
                        top: `${focalPointY}%`,
                      }}
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 border-amber-400 bg-amber-400/20 shadow-md flex items-center justify-center"
                    >
                      <span className="w-2 h-2 rounded-full bg-amber-300" />
                    </div>
                  </div>
                </div>

                {/* Zoom / Rotate / Focal Controls */}
                <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <button
                        type="button"
                        disabled={!canvasExportAllowed || zoom <= 1}
                        onClick={() => setZoom((z) => Math.max(1, Number((z - 0.2).toFixed(2))))}
                        aria-label="Zoom out"
                        className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 bg-white text-zinc-700 flex items-center justify-center disabled:opacity-40"
                      >
                        <ZoomOut className="w-4 h-4" />
                      </button>
                      <input
                        type="range"
                        min={1}
                        max={4}
                        step={0.05}
                        disabled={!canvasExportAllowed}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        aria-label="Zoom level"
                        className="flex-1 accent-[#991B1B]"
                      />
                      <button
                        type="button"
                        disabled={!canvasExportAllowed || zoom >= 4}
                        onClick={() => setZoom((z) => Math.min(4, Number((z + 0.2).toFixed(2))))}
                        aria-label="Zoom in"
                        className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 bg-white text-zinc-700 flex items-center justify-center disabled:opacity-40"
                      >
                        <ZoomIn className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-mono-num text-zinc-600 w-11 text-right">
                        {zoom.toFixed(1)}x
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!canvasExportAllowed}
                        onClick={() =>
                          setRotationDeg((prev) => (((prev + 90) % 360) as 0 | 90 | 180 | 270))
                        }
                        className="min-h-[36px] px-3 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>Rotate 90°</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setZoom(1);
                          setOffsetX(0.5);
                          setOffsetY(0.5);
                          setRotationDeg(0);
                          setFocalPointX(50);
                          setFocalPointY(50);
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-600 hover:bg-zinc-100 whitespace-nowrap"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  {/* Quick Focal Point Anchors */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-200/80">
                    <span className="text-[11px] font-medium text-zinc-600">
                      Important Area Anchor ({focalPointX}%, {focalPointY}%):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: 'Center', x: 50, y: 50 },
                        { label: 'Top', x: 50, y: 20 },
                        { label: 'Bottom', x: 50, y: 80 },
                        { label: 'Left', x: 22, y: 50 },
                        { label: 'Right', x: 78, y: 50 },
                      ].map((anchor) => (
                        <button
                          key={anchor.label}
                          type="button"
                          onClick={() => {
                            setFocalPointX(anchor.x);
                            setFocalPointY(anchor.y);
                          }}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                            focalPointX === anchor.x && focalPointY === anchor.y
                              ? 'bg-red-50 border-[#991B1B] text-[#991B1B]'
                              : 'bg-white border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                          }`}
                        >
                          {anchor.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {isLowResCrop && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      This image is compact ({Math.round(cropGeometry.sw)}×{Math.round(cropGeometry.sh)}px). Bailen Food Hub automatically caps upscaling so it stays sharp instead of looking stretched or blurry.
                    </span>
                  </div>
                )}

                {!canvasExportAllowed && (
                  <div className="rounded-xl bg-zinc-100 border border-zinc-200 px-3.5 py-2.5 text-xs text-zinc-700">
                    Cross-origin image pixel cropping is restricted for this external URL, so Fit Mode & Focus Pin updates will be applied without re-encoding. Upload a file directly to enable full cropping and WebP optimization.
                  </div>
                )}
              </div>

              {/* Right 5 Cols: Fit Mode + Live Customer App Box Preview */}
              <div className="lg:col-span-5 space-y-4">
                {/* Customer Display Fit Mode */}
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-zinc-800 block">
                    Customer Display Fit Mode
                  </span>
                  <div className="grid grid-cols-1 gap-2">
                    {FIT_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFitMode(opt.value)}
                        className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors ${
                          fitMode === opt.value
                            ? 'bg-red-50/70 border-[#991B1B] text-zinc-900'
                            : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{opt.label}</span>
                          {fitMode === opt.value && (
                            <Check className="w-3.5 h-3.5 text-[#991B1B] shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-0.5 leading-snug">
                          {opt.hint}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Customer Box Preview */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-800">
                      Customer Ads Box Preview
                    </span>
                    <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 gap-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewDevice('mobile')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                          previewDevice === 'mobile'
                            ? 'bg-white text-zinc-900 shadow-sm'
                            : 'text-zinc-600'
                        }`}
                      >
                        <Smartphone className="w-3 h-3" />
                        <span>Mobile 16:10</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewDevice('desktop')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                          previewDevice === 'desktop'
                            ? 'bg-white text-zinc-900 shadow-sm'
                            : 'text-zinc-600'
                        }`}
                      >
                        <Monitor className="w-3 h-3" />
                        <span>Desktop 21:9</span>
                      </button>
                    </div>
                  </div>

                  <div
                    className={`w-full ${
                      previewDevice === 'mobile' ? 'aspect-[16/10]' : 'aspect-[21/9]'
                    } rounded-2xl overflow-hidden bg-[#141416] border border-zinc-300 relative shadow-sm`}
                  >
                    <AdMediaFrame
                      src={previewDataUrl || sourceUrl}
                      alt={slideTitle || 'Bailen Food Hub advertisement preview'}
                      fitMode={fitMode}
                      focalPointX={focalPointX}
                      focalPointY={focalPointY}
                      mediaWidth={cropGeometry.outW}
                      mediaHeight={cropGeometry.outH}
                      hasArrows
                      hasBottomCaption={hasOverlayContent}
                    />

                    {/* Simulated Customer Top Progress & Arrows */}
                    <div className="pointer-events-none absolute top-2.5 inset-x-3 flex items-center justify-between gap-2 z-10">
                      <div className="flex-1 flex items-center gap-1 max-w-[140px]">
                        <span className="h-1 flex-1 rounded-full bg-amber-400" />
                        <span className="h-1 flex-1 rounded-full bg-white/35" />
                      </div>
                      <span className="w-6 h-6 rounded-full bg-black/55 border border-white/15 flex items-center justify-center text-[9px] text-white font-bold">
                        II
                      </span>
                    </div>

                    {hasOverlayContent && (
                      <>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-[5]" />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-3 flex items-end justify-between gap-2">
                          <div className="min-w-0">
                            {slideTitle.trim() && (
                              <p className="text-xs font-bold text-white truncate">
                                {slideTitle}
                              </p>
                            )}
                            {slideSubtitle.trim() && (
                              <p className="text-[10px] text-zinc-200 line-clamp-1">
                                {slideSubtitle}
                              </p>
                            )}
                          </div>
                          {slideCtaLabel.trim() && (
                            <span className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-[10px] font-semibold text-white whitespace-nowrap shrink-0">
                              {slideCtaLabel}
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    {activeFitOption.hint} {activePreset.hint}
                  </p>
                </div>

                {applyError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                    {applyError}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-zinc-500 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#991B1B]" />
            <span>
              {sourceFile
                ? 'Automatically optimizes display copy (WebP/JPEG) & archives original in Firebase Storage.'
                : 'Applies responsive framing & optimized display asset.'}
            </span>
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-zinc-200 bg-white text-xs sm:text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={applying || loadingSource || Boolean(loadError) || !imgEl}
              onClick={handleApplyCrop}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50"
            >
              {applying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Optimizing & Uploading...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Apply & Optimize Image</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
