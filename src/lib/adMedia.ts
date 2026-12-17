import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { saveMediaAssetDataUrl } from './catalogSync';
import { storage } from './firebase';
import type { AdSlideFitMode } from '../types';

export type AdCropPresetId =
  | 'banner'
  | 'mobile'
  | 'wide'
  | 'square'
  | 'portrait'
  | 'original';

export interface AdCropPreset {
  id: AdCropPresetId;
  label: string;
  shortLabel: string;
  ratio: number | null;
  hint: string;
}

export const AD_CROP_PRESETS: AdCropPreset[] = [
  {
    id: 'banner',
    label: 'Customer Banner (16:7)',
    shortLabel: '16:7 Banner',
    ratio: 16 / 7,
    hint: 'Balanced full-width framing across Android phones, tablets, and desktop.',
  },
  {
    id: 'mobile',
    label: 'Mobile Hero (16:10)',
    shortLabel: '16:10 Mobile',
    ratio: 16 / 10,
    hint: 'Tall mobile hero framing with room for Android screens.',
  },
  {
    id: 'wide',
    label: 'Wide Banner (21:9)',
    shortLabel: '21:9 Wide',
    ratio: 21 / 9,
    hint: 'Panoramic landscape crop for wide storefront headers.',
  },
  {
    id: 'square',
    label: 'Square Flyer (1:1)',
    shortLabel: '1:1 Square',
    ratio: 1,
    hint: 'Preserves full square promo graphics with adaptive ambient framing.',
  },
  {
    id: 'portrait',
    label: 'Portrait Poster (3:4)',
    shortLabel: '3:4 Portrait',
    ratio: 3 / 4,
    hint: 'Preserves vertical flyers and posters without cutting off text.',
  },
  {
    id: 'original',
    label: 'Original Ratio (No Crop)',
    shortLabel: 'Original',
    ratio: null,
    hint: 'Keeps 100% of the uploaded image proportions untouched.',
  },
];

export interface CropParams {
  aspectRatio: number | null;
  zoom: number;
  offsetX: number; // 0..1 normalized pan position (0.5 = centered)
  offsetY: number; // 0..1 normalized pan position (0.5 = centered)
  rotationDeg: 0 | 90 | 180 | 270;
}

export interface RenderedAdImage {
  dataUrl: string;
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  byteSize: number;
  sourceWidth: number;
  sourceHeight: number;
  isLowResolution: boolean;
}

export interface OriginalStorageResult {
  url: string | null;
  archivedInStorage: boolean;
  errorNote?: string;
}

export interface ComputedAdFrameLayout {
  resolvedMode: 'cover' | 'contain-ambient';
  objectPosition: string;
  maxWidthPx?: number;
  maxHeightPx?: number;
  isLowResProtected: boolean;
}

const MAX_OUTPUT_LONG_EDGE = 1600;
const MAX_FIRESTORE_DATA_URL_LENGTH = 680_000;

export function getRotatedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotationDeg: 0 | 90 | 180 | 270
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(naturalWidth || 1));
  const safeH = Math.max(1, Math.round(naturalHeight || 1));
  if (rotationDeg === 90 || rotationDeg === 270) {
    return { width: safeH, height: safeW };
  }
  return { width: safeW, height: safeH };
}

export function computeCropWindow(
  rotWidth: number,
  rotHeight: number,
  params: Pick<CropParams, 'aspectRatio' | 'zoom' | 'offsetX' | 'offsetY'>
): { sx: number; sy: number; sw: number; sh: number } {
  const safeW = Math.max(1, rotWidth);
  const safeH = Math.max(1, rotHeight);
  const targetRatio =
    params.aspectRatio && params.aspectRatio > 0 ? params.aspectRatio : safeW / safeH;
  const imgRatio = safeW / safeH;

  let baseW: number;
  let baseH: number;
  if (imgRatio > targetRatio) {
    baseH = safeH;
    baseW = safeH * targetRatio;
  } else {
    baseW = safeW;
    baseH = safeW / targetRatio;
  }

  const safeZoom = Math.min(4, Math.max(1, params.zoom || 1));
  const sw = Math.max(1, baseW / safeZoom);
  const sh = Math.max(1, baseH / safeZoom);

  const maxShiftX = Math.max(0, safeW - sw);
  const maxShiftY = Math.max(0, safeH - sh);
  const clampedX = Math.min(1, Math.max(0, Number.isFinite(params.offsetX) ? params.offsetX : 0.5));
  const clampedY = Math.min(1, Math.max(0, Number.isFinite(params.offsetY) ? params.offsetY : 0.5));

  return {
    sx: maxShiftX * clampedX,
    sy: maxShiftY * clampedY,
    sw,
    sh,
  };
}

export function loadImageElement(src: string, useCors = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors && !src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected image.'));
    img.src = src;
  });
}

function createRotatedSourceCanvas(
  img: HTMLImageElement,
  rotationDeg: 0 | 90 | 180 | 270
): HTMLCanvasElement | HTMLImageElement {
  if (rotationDeg === 0) return img;
  const natW = Math.max(1, img.naturalWidth || 1);
  const natH = Math.max(1, img.naturalHeight || 1);
  const { width: rotW, height: rotH } = getRotatedDimensions(natW, natH, rotationDeg);
  const canvas = document.createElement('canvas');
  canvas.width = rotW;
  canvas.height = rotH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return img;

  ctx.translate(rotW / 2, rotH / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
  return canvas;
}

function downscaleRegionMultiStep(
  source: HTMLCanvasElement | HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number,
  fillBackdropColor: string | null
): HTMLCanvasElement {
  let curW = Math.max(1, Math.round(sw));
  let curH = Math.max(1, Math.round(sh));

  let curCanvas = document.createElement('canvas');
  curCanvas.width = curW;
  curCanvas.height = curH;
  const initCtx = curCanvas.getContext('2d');
  if (!initCtx) throw new Error('Image processing is unavailable in this browser.');

  initCtx.imageSmoothingEnabled = true;
  initCtx.imageSmoothingQuality = 'high';
  initCtx.drawImage(source, sx, sy, sw, sh, 0, 0, curW, curH);

  // Halve step-by-step for sharp, non-pixelated downscaling when shrinking > 2x
  while (curW * 0.5 >= targetW && curH * 0.5 >= targetH && curW > targetW * 2) {
    const nextW = Math.max(targetW, Math.round(curW * 0.5));
    const nextH = Math.max(targetH, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
    curCanvas = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Image processing is unavailable in this browser.');

  if (fillBackdropColor) {
    outCtx.fillStyle = fillBackdropColor;
    outCtx.fillRect(0, 0, targetW, targetH);
  }
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, targetW, targetH);
  return outCanvas;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = /data:([^;]+);base64/.exec(parts[0] || '');
  const mime = mimeMatch?.[1] || 'image/jpeg';
  const binary = atob(parts[1] || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function renderCroppedOptimizedAdImage(
  img: HTMLImageElement,
  params: CropParams
): Promise<RenderedAdImage> {
  const sourceWidth = Math.max(1, img.naturalWidth || 1);
  const sourceHeight = Math.max(1, img.naturalHeight || 1);
  const { width: rotW, height: rotH } = getRotatedDimensions(
    sourceWidth,
    sourceHeight,
    params.rotationDeg
  );
  const { sx, sy, sw, sh } = computeCropWindow(rotW, rotH, params);

  const rotatedSource = createRotatedSourceCanvas(img, params.rotationDeg);

  // Never artificially upscale small images (keeps natural sharpness without pixel blur)
  const baseScale = Math.min(1, MAX_OUTPUT_LONG_EDGE / Math.max(sw, sh));
  const baseOutW = Math.max(1, Math.round(sw * baseScale));
  const baseOutH = Math.max(1, Math.round(sh * baseScale));

  const scalePassSteps = [1, 0.85, 0.72];
  const qualitySteps = [0.9, 0.84, 0.78, 0.72, 0.66];

  for (const dimFactor of scalePassSteps) {
    const outW = Math.max(1, Math.round(baseOutW * dimFactor));
    const outH = Math.max(1, Math.round(baseOutH * dimFactor));

    const webpCanvas = downscaleRegionMultiStep(
      rotatedSource,
      sx,
      sy,
      sw,
      sh,
      outW,
      outH,
      null
    );
    const jpegCanvas = downscaleRegionMultiStep(
      rotatedSource,
      sx,
      sy,
      sw,
      sh,
      outW,
      outH,
      '#141416'
    );

    for (const q of qualitySteps) {
      const webpUrl = webpCanvas.toDataURL('image/webp', q);
      const jpegUrl = jpegCanvas.toDataURL('image/jpeg', q);

      const webpSupported = webpUrl.startsWith('data:image/webp');
      const chosenUrl =
        webpSupported && webpUrl.length <= jpegUrl.length + 12_000 ? webpUrl : jpegUrl;
      const chosenMime: 'image/webp' | 'image/jpeg' =
        chosenUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';

      if (chosenUrl.length <= MAX_FIRESTORE_DATA_URL_LENGTH) {
        const blob = dataUrlToBlob(chosenUrl);
        return {
          dataUrl: chosenUrl,
          blob,
          mimeType: chosenMime,
          width: outW,
          height: outH,
          byteSize: blob.size,
          sourceWidth,
          sourceHeight,
          isLowResolution: Math.max(sw, sh) < 520,
        };
      }
    }
  }

  throw new Error('Image is too complex to optimize under the mobile size limit. Try cropping tighter or choosing a different image.');
}

function getFileExtensionForMime(file: Blob): string {
  const type = (file.type || '').toLowerCase();
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  return 'jpg';
}

/**
 * Preserves the original uncropped ad image in Firebase Storage under /ads_originals/.
 * Non-blocking: if Firebase Storage rules/CORS aren't deployed yet in the environment,
 * returns archivedInStorage=false with a diagnostic note so ad publishing still succeeds.
 */
export async function uploadOriginalAdToFirebaseStorage(
  file: File | Blob,
  slideHint = 'ad'
): Promise<OriginalStorageResult> {
  try {
    const safeHint =
      slideHint.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'ad';
    const ext = getFileExtensionForMime(file);
    const fileName = `orig_${safeHint}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 7)}.${ext}`;
    const objectRef = storageRef(storage, `ads_originals/${fileName}`);

    const uploadPromise = (async () => {
      await uploadBytes(objectRef, file, {
        contentType: file.type || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'),
        cacheControl: 'public,max-age=31536000',
      });
      return getDownloadURL(objectRef);
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error('Firebase Storage archival timed out.')), 15000);
    });

    const url = await Promise.race([uploadPromise, timeoutPromise]);
    return {
      url,
      archivedInStorage: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('Firebase Storage original ad archival note:', msg);
    return {
      url: null,
      archivedInStorage: false,
      errorNote: msg,
    };
  }
}

export async function uploadOptimizedAdAssetToFirestore(
  rendered: RenderedAdImage
): Promise<string> {
  return saveMediaAssetDataUrl('adimg', rendered.dataUrl, rendered.mimeType);
}

/**
 * Pure responsive fitting calculator for the Customer App Ads Display Box & Admin Previews.
 * - Prevents image stretching, distortion, clipping of portrait/square ads, and pixelation on tiny images.
 */
export function computeAdFrameLayout(params: {
  naturalWidth: number;
  naturalHeight: number;
  boxWidth: number;
  boxHeight: number;
  fitMode?: AdSlideFitMode;
  focalPointX?: number;
  focalPointY?: number;
}): ComputedAdFrameLayout {
  const natW = Math.max(1, params.naturalWidth || 1);
  const natH = Math.max(1, params.naturalHeight || 1);
  const boxW = Math.max(1, params.boxWidth || 16);
  const boxH = Math.max(1, params.boxHeight || 9);

  const focalX = Number.isFinite(Number(params.focalPointX))
    ? Math.min(100, Math.max(0, Number(params.focalPointX)))
    : 50;
  const focalY = Number.isFinite(Number(params.focalPointY))
    ? Math.min(100, Math.max(0, Number(params.focalPointY)))
    : 50;
  const objectPosition = `${focalX}% ${focalY}%`;

  const imgRatio = natW / natH;
  const boxRatio = boxW / boxH;
  const ratioMismatch = Math.max(imgRatio / boxRatio, boxRatio / imgRatio);

  // Protect small/low-resolution images from excessive upscaling & pixelation
  const upscaleFactor = Math.max(boxW / natW, boxH / natH);
  const isTinyImage = natW < 480 || natH < 280;
  const isLowResProtected =
    (isTinyImage && upscaleFactor > 1.15) || (natW < 720 && boxW / natW > 2.0);

  const requestedMode: AdSlideFitMode =
    params.fitMode === 'cover' || params.fitMode === 'contain' ? params.fitMode : 'auto';

  let resolvedMode: 'cover' | 'contain-ambient';
  if (requestedMode === 'contain') {
    resolvedMode = 'contain-ambient';
  } else if (requestedMode === 'cover') {
    resolvedMode = isLowResProtected && natW < 340 ? 'contain-ambient' : 'cover';
  } else {
    // 'auto' smart fitting:
    // - Portrait (< 1.02) or Square-ish (<= 1.15) flyers render in 'contain-ambient'
    //   so headlines, prices, and subjects are never sliced off inside wide landscape Ads Boxes.
    // - Extreme aspect ratio mismatches (> 2.25x) or low-res images also use 'contain-ambient'.
    // - Matching landscape banners (16:10, 16:9, 16:7, 21:9) render full-bleed 'cover' centered on focal point.
    if (imgRatio <= 1.15 || ratioMismatch > 2.25 || isLowResProtected) {
      resolvedMode = 'contain-ambient';
    } else {
      resolvedMode = 'cover';
    }
  }

  if (resolvedMode === 'contain-ambient' && isLowResProtected) {
    // Cap upscaling of tiny images to at most 1.35x natural pixels for crisp readability
    return {
      resolvedMode,
      objectPosition,
      maxWidthPx: Math.max(120, Math.round(natW * 1.35)),
      maxHeightPx: Math.max(100, Math.round(natH * 1.35)),
      isLowResProtected: true,
    };
  }

  return {
    resolvedMode,
    objectPosition,
    isLowResProtected,
  };
}
