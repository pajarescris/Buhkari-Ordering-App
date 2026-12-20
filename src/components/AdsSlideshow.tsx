import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  ChevronLeft,
  ChevronRight,
  Film,
  MapPin,
  Pause,
  Play,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FOOD_IMAGES } from '../lib/catalog';
import { FSMEDIA_PREFIX, resolveMediaAssetUrl } from '../lib/catalogSync';
import type { AdSlide, AdSlideCtaTarget } from '../types';
import { AdMediaFrame } from './AdMediaFrame';

interface AdsSlideshowProps {
  slides: AdSlide[];
  activeDeliveryAreasCount: number;
  onNavigateCta: (target: AdSlideCtaTarget) => void;
}

function DeliveryMotorcycleIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="17.5" r="2.5" />
      <path d="M9 17.5h4.5l2.5-6h2.2" />
      <path d="M14.5 7.5h2.3l1.7 4.2" />
      <path d="M4.5 13h5.2l2.3 4.5" />
      <rect x="3.5" y="8" width="5" height="4" rx="0.8" />
    </svg>
  );
}

const DEFAULT_SHOWCASE_SLIDES: AdSlide[] = [
  {
    id: 'default_slide_feast',
    title: 'Royal Arabian Rice Feast',
    subtitle: 'Signature Bukhari, Biryani & Kabsa — freshly prepared for doorstep delivery.',
    mediaType: 'image',
    mediaUrl: FOOD_IMAGES.heroFeast,
    ctaLabel: 'Order Now',
    ctaTarget: 'menu',
    durationSeconds: 5,
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'default_slide_bukhari',
    title: 'Signature Chicken Bukhari',
    subtitle: 'Golden spice-roasted chicken over fragrant saffron-carrot basmati rice.',
    mediaType: 'image',
    mediaUrl: FOOD_IMAGES.chickenBukhari,
    ctaLabel: 'Explore Menu',
    ctaTarget: 'menu',
    durationSeconds: 5,
    sortOrder: 2,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'default_slide_biryani',
    title: 'Royal Saffron Biryani',
    subtitle: 'Aromatic long-grain basmati rice slow-steamed with authentic Arabian spices.',
    mediaType: 'image',
    mediaUrl: FOOD_IMAGES.royalBiryani,
    ctaLabel: 'Browse Dishes',
    ctaTarget: 'menu',
    durationSeconds: 5,
    sortOrder: 3,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
];

function isRenderableMediaUrl(url: string): boolean {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return false;
  if (/^fsmedia:\/\/[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return true;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function AdsSlideshow({
  slides,
  activeDeliveryAreasCount,
  onNavigateCta,
}: AdsSlideshowProps) {
  const activeSlides = useMemo(() => {
    const valid = (Array.isArray(slides) ? slides : []).filter(
      (s) => s && s.isActive && isRenderableMediaUrl(s.mediaUrl)
    );
    return valid.length > 0 ? valid : DEFAULT_SHOWCASE_SLIDES;
  }, [slides]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [failedMediaKeys, setFailedMediaKeys] = useState<Record<string, boolean>>({});
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const safeIndex = currentIndex >= activeSlides.length ? 0 : currentIndex;
  const currentSlide = activeSlides[safeIndex];
  const currentMediaKey = `${currentSlide.id}::${currentSlide.mediaUrl}`;
  const hasMultipleSlides = activeSlides.length > 1;
  const isVideoSlide = currentSlide.mediaType === 'video';
  const mediaFailed = Boolean(failedMediaKeys[currentMediaKey]);

  useEffect(() => {
    if (currentIndex >= activeSlides.length) {
      setCurrentIndex(0);
    }
  }, [activeSlides.length, currentIndex]);

  // Clear stale media failure flags when the device reconnects to the internet
  useEffect(() => {
    const handleOnline = () => setFailedMediaKeys({});
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // Preload next slide image so transitions on Android & mobile web have zero loading flicker
  useEffect(() => {
    if (!hasMultipleSlides) return;
    const nextSlide = activeSlides[(safeIndex + 1) % activeSlides.length];
    if (!nextSlide || nextSlide.mediaType !== 'image' || !nextSlide.mediaUrl) return;

    if (nextSlide.mediaUrl.startsWith(FSMEDIA_PREFIX)) {
      void resolveMediaAssetUrl(nextSlide.mediaUrl);
      return;
    }

    const preloadImg = new Image();
    preloadImg.referrerPolicy = 'no-referrer';
    preloadImg.src = nextSlide.mediaUrl;
  }, [activeSlides, safeIndex, hasMultipleSlides]);

  const goNext = useCallback(() => {
    setCurrentIndex((prev) => (prev + 1) % activeSlides.length);
  }, [activeSlides.length]);

  const goPrev = useCallback(() => {
    setCurrentIndex((prev) => (prev - 1 + activeSlides.length) % activeSlides.length);
  }, [activeSlides.length]);

  // Auto-advance timer for image slides (or failed video slides so slideshow never stalls)
  useEffect(() => {
    if (!isPlaying || !hasMultipleSlides) return;
    if (isVideoSlide && !mediaFailed) return;

    const durationMs = Math.max(3, Math.min(20, currentSlide.durationSeconds || 5)) * 1000;
    const timer = window.setTimeout(() => {
      goNext();
    }, durationMs);

    return () => window.clearTimeout(timer);
  }, [
    isPlaying,
    hasMultipleSlides,
    isVideoSlide,
    mediaFailed,
    currentSlide.id,
    currentSlide.durationSeconds,
    goNext,
  ]);

  // Keep HTML5 video playback synchronized with play/pause and mute toggles
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !isVideoSlide || mediaFailed) return;

    videoEl.muted = isMuted;
    if (isPlaying) {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // If unmuted autoplay is blocked on mobile, fall back to muted autoplay
          videoEl.muted = true;
          setIsMuted(true);
          videoEl.play().catch(() => {});
        });
      }
    } else {
      videoEl.pause();
    }
  }, [isPlaying, isMuted, isVideoSlide, mediaFailed, currentSlide.id]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!hasMultipleSlides || e.touches.length !== 1) return;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchCancel = () => {
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (
      !hasMultipleSlides ||
      touchStartXRef.current === null ||
      touchStartYRef.current === null ||
      e.changedTouches.length !== 1
    ) {
      return;
    }
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;

    if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.35) {
      if (deltaX < 0) {
        goNext();
      } else {
        goPrev();
      }
    }
  };

  const hasCaptionContent = Boolean(
    currentSlide.title.trim() ||
      currentSlide.subtitle.trim() ||
      (currentSlide.ctaLabel.trim() && currentSlide.ctaTarget !== 'none')
  );

  return (
    <section aria-label="Featured promotions and announcements" className="space-y-2.5">
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        className="relative w-full aspect-[16/10] sm:aspect-[16/7] md:aspect-[21/9] min-h-[210px] max-h-[420px] rounded-2xl sm:rounded-3xl overflow-hidden bg-[#141416] select-none touch-manipulation shadow-sm border border-zinc-200/80"
      >
        {/* Active Slide Media Layer */}
        {isVideoSlide ? (
          mediaFailed ? (
            <div className="w-full h-full bg-gradient-to-br from-[#1C1917] via-[#2A1810] to-[#141416] flex flex-col items-center justify-center p-6 text-center text-zinc-200">
              <span className="font-display text-lg sm:text-2xl font-bold text-amber-300">
                Bailen Food Hub
              </span>
              <span className="text-xs text-zinc-400 mt-1">
                {currentSlide.title || 'Featured culinary showcase'}
              </span>
            </div>
          ) : (
            <video
              key={currentSlide.id}
              ref={videoRef}
              src={currentSlide.mediaUrl}
              autoPlay
              muted={isMuted}
              playsInline
              loop={!hasMultipleSlides}
              preload="metadata"
              onEnded={() => {
                if (hasMultipleSlides) goNext();
              }}
              onError={() =>
                setFailedMediaKeys((prev) => ({ ...prev, [currentMediaKey]: true }))
              }
              className="w-full h-full object-cover"
            />
          )
        ) : (
          <AdMediaFrame
            key={currentMediaKey}
            src={currentSlide.mediaUrl}
            alt={currentSlide.title || 'Bailen Food Hub featured advertisement'}
            fitMode={currentSlide.imageFitMode}
            focalPointX={currentSlide.focalPointX}
            focalPointY={currentSlide.focalPointY}
            mediaWidth={currentSlide.mediaWidth}
            mediaHeight={currentSlide.mediaHeight}
            hasArrows={hasMultipleSlides}
            hasBottomCaption={hasCaptionContent}
            priority
            onImageError={() =>
              setFailedMediaKeys((prev) => ({ ...prev, [currentMediaKey]: true }))
            }
          />
        )}

        {/* Measured bottom contrast scrim only when overlay text or CTA is present */}
        {hasCaptionContent && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-[5]"
          />
        )}

        {/* Top Bar: Slide Progress Indicators + Media Controls */}
        <div className="pointer-events-none absolute top-2.5 inset-x-3 sm:top-4 sm:inset-x-4 flex items-center justify-between gap-3 z-10">
          {/* Progress segments */}
          {hasMultipleSlides ? (
            <div className="pointer-events-auto flex-1 flex items-center gap-1.5 max-w-xs sm:max-w-sm">
              {activeSlides.map((slide, idx) => {
                const isCurrent = idx === safeIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    aria-label={`View slide ${idx + 1}${slide.title ? `: ${slide.title}` : ''}`}
                    className="h-7 flex-1 flex items-center group"
                  >
                    <span
                      className={`block w-full h-1 rounded-full transition-all ${
                        isCurrent
                          ? 'bg-amber-400'
                          : idx < safeIndex
                          ? 'bg-white/75 group-hover:bg-white'
                          : 'bg-white/35 group-hover:bg-white/60'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          ) : (
            <div />
          )}

          {/* Media Controls (Video badge, Mute/Unmute, Play/Pause) */}
          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {isVideoSlide && !mediaFailed && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-black/55 backdrop-blur-sm text-[11px] font-semibold text-amber-300 tracking-wide">
                <Film className="w-3 h-3" />
                <span>Video</span>
              </span>
            )}
            {isVideoSlide && !mediaFailed && (
              <button
                type="button"
                onClick={() => setIsMuted((prev) => !prev)}
                aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm text-white flex items-center justify-center transition-colors"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}
            {(hasMultipleSlides || isVideoSlide) && (
              <button
                type="button"
                onClick={() => setIsPlaying((prev) => !prev)}
                aria-label={isPlaying ? 'Pause slideshow' : 'Play slideshow'}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm text-white flex items-center justify-center transition-colors"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
            )}
          </div>
        </div>

        {/* Left / Right Carousel Arrows */}
        {hasMultipleSlides && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous slide"
              className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-sm text-white flex items-center justify-center transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next slide"
              className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-sm text-white flex items-center justify-center transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}

        {/* Bottom Caption & Optional CTA */}
        {hasCaptionContent && (
          <div className="absolute inset-x-0 bottom-0 z-10 p-4 sm:p-6 md:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-3">
            <div className="space-y-1 max-w-xl min-w-0">
              {currentSlide.title.trim() && (
                <h1 className="font-display text-lg sm:text-2xl md:text-3xl font-bold text-white leading-tight drop-shadow-sm line-clamp-2">
                  {currentSlide.title}
                </h1>
              )}
              {currentSlide.subtitle.trim() && (
                <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed line-clamp-2">
                  {currentSlide.subtitle}
                </p>
              )}
            </div>

            {currentSlide.ctaLabel.trim() && currentSlide.ctaTarget !== 'none' && (
              <button
                type="button"
                onClick={() => onNavigateCta(currentSlide.ctaTarget)}
                className="self-start sm:self-auto min-h-[44px] px-4 sm:px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-sm"
              >
                <span>{currentSlide.ctaLabel}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact White Delivery Information Card */}
      <div className="bg-white rounded-2xl border border-zinc-200/85 border-l-[3px] border-l-[#991B1B] shadow-sm px-3 py-3 sm:px-5 sm:py-3.5">
        <div className="grid grid-cols-[minmax(0,1.45fr)_1px_minmax(0,0.82fr)_1px_minmax(0,1fr)] sm:flex sm:items-center sm:justify-between items-stretch gap-x-2.5 sm:gap-x-0">
          {/* Left Section: Location & Active Barangays */}
          <div className="min-w-0 sm:flex-1 sm:pr-5 flex flex-col justify-center gap-1">
            <div className="flex items-start gap-1.5 sm:gap-2 min-w-0">
              <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#991B1B] shrink-0 mt-0.5" />
              <span className="text-[11px] sm:text-[13px] font-semibold text-zinc-900 leading-snug">
                General Emilio Aguinaldo (Bailen), Cavite
              </span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <Users className="w-3.5 h-3.5 sm:w-3.5 sm:h-3.5 text-zinc-400 shrink-0" />
              <span className="text-[10px] sm:text-xs font-medium text-zinc-500 leading-tight truncate">
                {activeDeliveryAreasCount > 0 ? activeDeliveryAreasCount : 14} Active{' '}
                {activeDeliveryAreasCount === 1 ? 'Barangay' : 'Barangays'}
              </span>
            </div>
          </div>

          {/* Vertical Divider 1 */}
          <div aria-hidden="true" className="w-px bg-zinc-200/85 self-stretch sm:h-9 sm:self-center shrink-0" />

          {/* Middle Section: Delivery Only */}
          <div className="min-w-0 sm:shrink-0 sm:px-5 md:px-7 flex flex-col sm:flex-row items-center justify-center text-center sm:text-left gap-1 sm:gap-2">
            <DeliveryMotorcycleIcon className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-[#991B1B] shrink-0" />
            <span className="text-[10px] sm:text-[13px] font-semibold text-zinc-800 leading-tight">
              Delivery Only
            </span>
          </div>

          {/* Vertical Divider 2 */}
          <div aria-hidden="true" className="w-px bg-zinc-200/85 self-stretch sm:h-9 sm:self-center shrink-0" />

          {/* Right Section: Cash on Delivery (COD) */}
          <div className="min-w-0 sm:shrink-0 sm:pl-5 md:pl-7 flex flex-col sm:flex-row items-center justify-center text-center sm:text-left gap-1 sm:gap-2">
            <Banknote className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-emerald-700 shrink-0" />
            <span className="text-[10px] sm:text-[13px] font-semibold text-zinc-800 leading-tight">
              Cash on Delivery (COD)
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
