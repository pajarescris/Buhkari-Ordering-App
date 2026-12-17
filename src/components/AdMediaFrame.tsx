import { useEffect, useMemo, useRef, useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { computeAdFrameLayout } from '../lib/adMedia';
import {
  FSMEDIA_PREFIX,
  getCachedMediaDataUrl,
  resolveMediaAssetUrl,
} from '../lib/catalogSync';
import type { AdSlideFitMode } from '../types';

interface AdMediaFrameProps {
  src?: string;
  alt: string;
  fitMode?: AdSlideFitMode;
  focalPointX?: number;
  focalPointY?: number;
  mediaWidth?: number;
  mediaHeight?: number;
  className?: string;
  compact?: boolean;
  hasArrows?: boolean;
  hasBottomCaption?: boolean;
  priority?: boolean;
  onImageLoad?: (dims: { width: number; height: number }) => void;
  onImageError?: () => void;
}

export function AdMediaFrame({
  src,
  alt,
  fitMode = 'auto',
  focalPointX = 50,
  focalPointY = 50,
  mediaWidth,
  mediaHeight,
  className = '',
  compact = false,
  hasArrows = false,
  hasBottomCaption = false,
  priority = false,
  onImageLoad,
  onImageError,
}: AdMediaFrameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: compact ? 160 : 800,
    height: compact ? 100 : 340,
  });

  const isFirestoreMedia = Boolean(src && src.startsWith(FSMEDIA_PREFIX));
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!src) return null;
    if (isFirestoreMedia) return getCachedMediaDataUrl(src);
    return src;
  });
  const [resolvingMedia, setResolvingMedia] = useState<boolean>(() =>
    Boolean(isFirestoreMedia && !getCachedMediaDataUrl(src))
  );
  const [imgLoaded, setImgLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(() =>
    mediaWidth && mediaHeight && mediaWidth > 0 && mediaHeight > 0
      ? { width: mediaWidth, height: mediaHeight }
      : null
  );

  // Measure actual Ads Display Box dimensions dynamically across mobile/tablet/desktop viewports
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      setBoxSize((prev) => {
        if (Math.abs(prev.width - width) < 2 && Math.abs(prev.height - height) < 2) {
          return prev;
        }
        return { width, height };
      });
    };

    const rect = el.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Resolve fsmedia:// URLs and reset loading/error state whenever src changes
  useEffect(() => {
    setFailed(false);
    setImgLoaded(false);
    if (mediaWidth && mediaHeight && mediaWidth > 0 && mediaHeight > 0) {
      setNaturalSize({ width: mediaWidth, height: mediaHeight });
    } else {
      setNaturalSize(null);
    }

    if (!src || !src.trim()) {
      setResolvedSrc(null);
      setResolvingMedia(false);
      return;
    }

    if (!src.startsWith(FSMEDIA_PREFIX)) {
      setResolvedSrc(src);
      setResolvingMedia(false);
      return;
    }

    const cached = getCachedMediaDataUrl(src);
    if (cached) {
      setResolvedSrc(cached);
      setResolvingMedia(false);
      return;
    }

    let cancelled = false;
    setResolvingMedia(true);
    setResolvedSrc(null);

    void resolveMediaAssetUrl(src).then((url) => {
      if (cancelled) return;
      if (url) {
        setResolvedSrc(url);
        setFailed(false);
      } else {
        setFailed(true);
        onImageError?.();
      }
      setResolvingMedia(false);
    });

    return () => {
      cancelled = true;
    };
  }, [src, mediaWidth, mediaHeight]); // eslint-disable-line react-hooks/exhaustive-deps

  const layout = useMemo(() => {
    const natW = naturalSize?.width || mediaWidth || 1600;
    const natH = naturalSize?.height || mediaHeight || 900;
    return computeAdFrameLayout({
      naturalWidth: natW,
      naturalHeight: natH,
      boxWidth: boxSize.width,
      boxHeight: boxSize.height,
      fitMode,
      focalPointX,
      focalPointY,
    });
  }, [naturalSize, mediaWidth, mediaHeight, boxSize.width, boxSize.height, fitMode, focalPointX, focalPointY]);

  const showShimmer = resolvingMedia || (Boolean(resolvedSrc) && !imgLoaded && !failed);

  // Safe inset padding inside 'contain-ambient' mode so overlay arrows & caption never cover flyer edges
  const safePaddingClass = compact
    ? 'p-1.5'
    : [
        hasArrows ? 'px-12 sm:px-14' : 'px-3 sm:px-5',
        hasBottomCaption ? 'pt-7 pb-16 sm:pt-9 sm:pb-20' : 'pt-7 pb-3 sm:pt-8 sm:pb-4',
      ].join(' ');

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-hidden bg-[#141416] select-none ${className}`}
    >
      {/* Loading Shimmer */}
      {showShimmer && (
        <div
          aria-label={`Loading ${alt}`}
          className="absolute inset-0 z-0 bg-gradient-to-r from-[#19191D] via-[#27272C] to-[#19191D] animate-pulse"
        />
      )}

      {/* Fallback when missing or failed to load */}
      {(!src || (!resolvingMedia && !resolvedSrc) || failed) && (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C1917] via-[#2A1810] to-[#141416] flex flex-col items-center justify-center p-4 text-center">
          <UtensilsCrossed className={`${compact ? 'w-5 h-5 mb-1' : 'w-8 h-8 mb-2'} text-amber-400/85`} />
          <span className={`${compact ? 'text-[10px]' : 'text-xs sm:text-sm'} font-semibold text-zinc-200 line-clamp-2 max-w-xs`}>
            {alt || 'Bailen Food Hub'}
          </span>
        </div>
      )}

      {/* Render active image */}
      {resolvedSrc && !failed && (
        layout.resolvedMode === 'contain-ambient' ? (
          <>
            {/* Ambient blurred backdrop prevents harsh letterbox bars on portrait/square ads */}
            <img
              src={resolvedSrc}
              alt=""
              aria-hidden="true"
              draggable={false}
              referrerPolicy="no-referrer"
              style={{ objectPosition: layout.objectPosition }}
              className={`absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none transition-opacity duration-300 ${
                imgLoaded ? 'opacity-45' : 'opacity-0'
              }`}
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-black/35 pointer-events-none"
            />
            <div className={`relative z-[1] w-full h-full flex items-center justify-center ${safePaddingClass}`}>
              <img
                key={resolvedSrc}
                src={resolvedSrc}
                alt={alt}
                loading={priority ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={priority ? 'high' : 'auto'}
                draggable={false}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    const dims = { width: el.naturalWidth, height: el.naturalHeight };
                    setNaturalSize(dims);
                    onImageLoad?.(dims);
                  }
                  setImgLoaded(true);
                }}
                onError={() => {
                  setFailed(true);
                  onImageError?.();
                }}
                style={{
                  maxWidth: layout.maxWidthPx ? `min(100%, ${layout.maxWidthPx}px)` : '100%',
                  maxHeight: layout.maxHeightPx ? `min(100%, ${layout.maxHeightPx}px)` : '100%',
                  objectPosition: layout.objectPosition,
                }}
                className={`w-full h-full object-contain rounded-lg shadow-lg transition-opacity duration-300 ${
                  imgLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </div>
          </>
        ) : (
          <img
            key={resolvedSrc}
            src={resolvedSrc}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={priority ? 'high' : 'auto'}
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                const dims = { width: el.naturalWidth, height: el.naturalHeight };
                setNaturalSize(dims);
                onImageLoad?.(dims);
              }
              setImgLoaded(true);
            }}
            onError={() => {
              setFailed(true);
              onImageError?.();
            }}
            style={{ objectPosition: layout.objectPosition }}
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      )}
    </div>
  );
}
