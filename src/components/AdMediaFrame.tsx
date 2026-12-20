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
  const mainImgRef = useRef<HTMLImageElement | null>(null);
  const lastLoadedSrcRef = useRef<string | null>(null);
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

  // Keep naturalSize aligned when slide metadata updates without resetting rendered image visibility
  useEffect(() => {
    if (mediaWidth && mediaHeight && mediaWidth > 0 && mediaHeight > 0) {
      setNaturalSize((prev) =>
        prev && prev.width === mediaWidth && prev.height === mediaHeight
          ? prev
          : { width: mediaWidth, height: mediaHeight }
      );
    } else if (!src) {
      setNaturalSize(null);
    }
  }, [src, mediaWidth, mediaHeight]);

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

  // Resolve fsmedia:// URLs whenever src changes (never wipe loaded state on metadata-only updates)
  useEffect(() => {
    setFailed(false);

    if (!src || !src.trim()) {
      lastLoadedSrcRef.current = null;
      setResolvedSrc(null);
      setResolvingMedia(false);
      setImgLoaded(false);
      return;
    }

    if (!src.startsWith(FSMEDIA_PREFIX)) {
      if (lastLoadedSrcRef.current !== src) {
        setImgLoaded(false);
      }
      setResolvedSrc(src);
      setResolvingMedia(false);
      return;
    }

    const cached = getCachedMediaDataUrl(src);
    if (cached) {
      if (lastLoadedSrcRef.current !== cached) {
        setImgLoaded(false);
      }
      setResolvedSrc(cached);
      setResolvingMedia(false);
      return;
    }

    let cancelled = false;
    setResolvingMedia(true);
    setResolvedSrc(null);
    setImgLoaded(false);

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
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // If the browser already decoded a cached/data URL before React attached onLoad, reveal it immediately
  useEffect(() => {
    const el = mainImgRef.current;
    if (!el || !resolvedSrc || failed) return;
    if (el.complete && el.naturalWidth > 0) {
      lastLoadedSrcRef.current = resolvedSrc;
      const dims = { width: el.naturalWidth, height: el.naturalHeight };
      setNaturalSize((prev) =>
        prev && prev.width === dims.width && prev.height === dims.height ? prev : dims
      );
      setImgLoaded(true);
    }
  }, [resolvedSrc, failed, layout.resolvedMode]);

  const handleMainImgLoad = (el: HTMLImageElement) => {
    if (resolvedSrc) {
      lastLoadedSrcRef.current = resolvedSrc;
    }
    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
      const dims = { width: el.naturalWidth, height: el.naturalHeight };
      setNaturalSize((prev) =>
        prev && prev.width === dims.width && prev.height === dims.height ? prev : dims
      );
      onImageLoad?.(dims);
    }
    setImgLoaded(true);
  };

  const isDataUri = Boolean(resolvedSrc && resolvedSrc.startsWith('data:'));
  const showShimmer = resolvingMedia;
  const imgKey = src && src.length <= 256 ? src : 'ad-img';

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
      className={`absolute inset-0 w-full h-full overflow-hidden bg-[#141416] select-none ${className}`}
    >
      {/* Loading Shimmer while resolving Firestore media asset */}
      {(showShimmer || (Boolean(resolvedSrc) && !imgLoaded && !failed && !isDataUri)) && (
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
              decoding="sync"
              {...(!isDataUri ? { referrerPolicy: 'no-referrer' as const } : {})}
              style={{ objectPosition: layout.objectPosition }}
              className={`absolute inset-0 w-full h-full object-cover scale-110 blur-2xl pointer-events-none transition-opacity duration-300 ${
                imgLoaded || isDataUri ? 'opacity-45' : 'opacity-0'
              }`}
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-black/35 pointer-events-none"
            />
            <div className={`relative z-[1] w-full h-full flex items-center justify-center ${safePaddingClass}`}>
              <img
                ref={mainImgRef}
                key={`${imgKey}:contain`}
                src={resolvedSrc}
                alt={alt}
                loading={priority ? 'eager' : 'lazy'}
                decoding="sync"
                draggable={false}
                {...(!isDataUri ? { referrerPolicy: 'no-referrer' as const } : {})}
                onLoad={(e) => handleMainImgLoad(e.currentTarget)}
                onError={() => {
                  setFailed(true);
                  onImageError?.();
                }}
                style={{
                  maxWidth: layout.maxWidthPx ? `min(100%, ${layout.maxWidthPx}px)` : '100%',
                  maxHeight: layout.maxHeightPx ? `min(100%, ${layout.maxHeightPx}px)` : '100%',
                  objectPosition: layout.objectPosition,
                }}
                className={`w-full h-full object-contain rounded-lg shadow-lg transition-opacity duration-200 ${
                  imgLoaded || isDataUri ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </div>
          </>
        ) : (
          <img
            ref={mainImgRef}
            key={`${imgKey}:cover`}
            src={resolvedSrc}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding="sync"
            draggable={false}
            {...(!isDataUri ? { referrerPolicy: 'no-referrer' as const } : {})}
            onLoad={(e) => handleMainImgLoad(e.currentTarget)}
            onError={() => {
              setFailed(true);
              onImageError?.();
            }}
            style={{ objectPosition: layout.objectPosition }}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
              imgLoaded || isDataUri ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      )}
    </div>
  );
}
