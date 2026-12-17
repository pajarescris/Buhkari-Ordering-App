import { useEffect, useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import {
  FSMEDIA_PREFIX,
  getCachedMediaDataUrl,
  resolveMediaAssetUrl,
} from '../lib/catalogSync';

interface FoodImageProps {
  src?: string;
  alt: string;
  className?: string;
  aspectClass?: string;
}

export function FoodImage({
  src,
  alt,
  className = '',
  aspectClass = 'aspect-[4/3]',
}: FoodImageProps) {
  const isFirestoreMedia = Boolean(src && src.startsWith(FSMEDIA_PREFIX));
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!src) return null;
    if (isFirestoreMedia) return getCachedMediaDataUrl(src);
    return src;
  });
  const [loadingMedia, setLoadingMedia] = useState<boolean>(
    () => Boolean(isFirestoreMedia && !getCachedMediaDataUrl(src))
  );
  const [failed, setFailed] = useState(false);

  // Resolve shared Firestore mediaAssets:// URLs and reset failure state whenever src changes
  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedSrc(null);
      setLoadingMedia(false);
      return;
    }
    if (!src.startsWith(FSMEDIA_PREFIX)) {
      setResolvedSrc(src);
      setLoadingMedia(false);
      return;
    }

    const cached = getCachedMediaDataUrl(src);
    if (cached) {
      setResolvedSrc(cached);
      setLoadingMedia(false);
      return;
    }

    let cancelled = false;
    setLoadingMedia(true);
    setResolvedSrc(null);

    void resolveMediaAssetUrl(src).then((url) => {
      if (cancelled) return;
      if (url) {
        setResolvedSrc(url);
        setFailed(false);
      } else {
        setFailed(true);
      }
      setLoadingMedia(false);
    });

    return () => {
      cancelled = true;
    };
  }, [src]);

  if (loadingMedia) {
    return (
      <div
        className={`${aspectClass} ${className} bg-zinc-800/90 animate-pulse`}
        aria-label={`Loading ${alt}`}
      />
    );
  }

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`${aspectClass} ${className} bg-gradient-to-br from-zinc-900 via-zinc-800 to-[#3B1212] flex flex-col items-center justify-center p-4 text-center select-none`}
      >
        <UtensilsCrossed className="w-7 h-7 text-amber-400/80 mb-2" />
        <span className="text-xs font-medium text-zinc-200 line-clamp-2">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <div className={`${aspectClass} overflow-hidden bg-zinc-900 ${className}`}>
      <img
        key={resolvedSrc}
        src={resolvedSrc}
        alt={alt}
        loading="lazy"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover select-none transition-transform duration-300"
      />
    </div>
  );
}
