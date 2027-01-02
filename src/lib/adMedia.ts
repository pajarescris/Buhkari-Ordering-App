import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
  uploadBytesResumable,
  type UploadTask,
} from 'firebase/storage';
import { saveMediaAssetDataUrl } from './catalogSync';
import { auth, storage } from './firebase';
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

export const MAX_AD_VIDEO_BYTES = 50 * 1024 * 1024;
export const AD_VIDEO_STORAGE_FOLDER = 'advertisements/videos';
export const SUPPORTED_AD_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
] as const;
export const SUPPORTED_AD_VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v', 'ogv'] as const;

export type SupportedAdVideoExtension = (typeof SUPPORTED_AD_VIDEO_EXTENSIONS)[number];

export interface AdVideoValidationResult {
  ok: boolean;
  error?: string;
  contentType: string;
  extension: SupportedAdVideoExtension;
  cleanFileName: string;
  sizeBytes: number;
}

export interface UploadedAdVideoResult {
  downloadUrl: string;
  storagePath: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAtIso: string;
}

export function formatAdMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function extractFileExtension(fileName?: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(String(fileName || '').trim());
  return match ? match[1].toLowerCase() : '';
}

function matchVideoFormat(
  mimeRaw: string,
  extRaw: string
): { contentType: string; extension: SupportedAdVideoExtension } | null {
  const mime = mimeRaw.trim().toLowerCase();
  const ext = extRaw.trim().toLowerCase();

  if (
    mime === 'video/mp4' ||
    mime === 'video/mp4v-es' ||
    mime === 'application/mp4' ||
    (!mime && ext === 'mp4')
  ) {
    return { contentType: 'video/mp4', extension: 'mp4' };
  }
  if (mime === 'video/x-m4v' || mime === 'video/m4v' || (!mime && ext === 'm4v')) {
    return { contentType: 'video/x-m4v', extension: 'm4v' };
  }
  if (mime === 'video/webm' || (!mime && ext === 'webm')) {
    return { contentType: 'video/webm', extension: 'webm' };
  }
  if (mime === 'video/quicktime' || (!mime && ext === 'mov')) {
    return { contentType: 'video/quicktime', extension: 'mov' };
  }
  if (mime === 'video/ogg' || mime === 'application/ogg' || (!mime && ext === 'ogv')) {
    return { contentType: 'video/ogg', extension: 'ogv' };
  }

  // Mobile Android/iOS pickers sometimes emit generic application/octet-stream for valid video files
  if (mime === 'application/octet-stream') {
    if (ext === 'mp4') return { contentType: 'video/mp4', extension: 'mp4' };
    if (ext === 'm4v') return { contentType: 'video/x-m4v', extension: 'm4v' };
    if (ext === 'webm') return { contentType: 'video/webm', extension: 'webm' };
    if (ext === 'mov') return { contentType: 'video/quicktime', extension: 'mov' };
    if (ext === 'ogv') return { contentType: 'video/ogg', extension: 'ogv' };
  }

  return null;
}

export function resolveSelectedAdMediaKind(file: {
  name?: string;
  type?: string;
}): 'image' | 'video' | 'unsupported' {
  const mime = String(file.type || '').trim().toLowerCase();
  const ext = extractFileExtension(file.name);

  if (
    ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime) ||
    (!mime && ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) ||
    (mime === 'application/octet-stream' && ['jpg', 'jpeg', 'png', 'webp'].includes(ext))
  ) {
    return 'image';
  }

  if (matchVideoFormat(mime, ext)) {
    return 'video';
  }

  return 'unsupported';
}

export function validateAdVideoFile(
  file: { name?: string; type?: string; size?: number } | null | undefined
): AdVideoValidationResult {
  if (!file) {
    return {
      ok: false,
      error: 'Please select a video file first.',
      contentType: 'video/mp4',
      extension: 'mp4',
      cleanFileName: 'video.mp4',
      sizeBytes: 0,
    };
  }

  const mime = String(file.type || '').trim().toLowerCase();
  const ext = extractFileExtension(file.name);
  const matched = matchVideoFormat(mime, ext);

  if (!matched) {
    return {
      ok: false,
      error:
        'Unsupported video format. Please select an MP4, WebM, MOV, or M4V video file for reliable Android and web playback.',
      contentType: mime || 'video/mp4',
      extension: 'mp4',
      cleanFileName: String(file.name || 'video.mp4'),
      sizeBytes: Number(file.size || 0),
    };
  }

  const sizeBytes = Number(file.size || 0);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      error: 'The selected video file is empty (0 bytes) or unreadable. Please choose another video.',
      contentType: matched.contentType,
      extension: matched.extension,
      cleanFileName: String(file.name || `ad_video.${matched.extension}`),
      sizeBytes: 0,
    };
  }

  if (sizeBytes > MAX_AD_VIDEO_BYTES) {
    return {
      ok: false,
      error: `Selected video is ${formatAdMediaBytes(sizeBytes)}. Maximum allowed video size is ${formatAdMediaBytes(MAX_AD_VIDEO_BYTES)}.`,
      contentType: matched.contentType,
      extension: matched.extension,
      cleanFileName: String(file.name || `ad_video.${matched.extension}`),
      sizeBytes,
    };
  }

  const rawBase = String(file.name || `ad_video.${matched.extension}`).trim();
  const cleanFileName = rawBase.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || `ad_video.${matched.extension}`;

  return {
    ok: true,
    contentType: matched.contentType,
    extension: matched.extension,
    cleanFileName,
    sizeBytes,
  };
}

export function buildAdVideoStoragePath(
  originalName: string,
  extension: SupportedAdVideoExtension
): string {
  const safeStem =
    String(originalName || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'ad_video';
  const rand = Math.random().toString(36).slice(2, 8);
  const fileName = `ad_vid_${safeStem}_${Date.now().toString(36)}_${rand}.${extension}`;
  return `${AD_VIDEO_STORAGE_FOLDER}/${fileName}`;
}

export function extractAdVideoStoragePathFromUrl(urlOrPath?: string | null): string | null {
  const trimmed = String(urlOrPath || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(`${AD_VIDEO_STORAGE_FOLDER}/`)) {
    return trimmed.split(/[?#]/)[0];
  }

  try {
    const parsed = new URL(trimmed);
    const objectMarker = '/o/';
    const markerIndex = parsed.pathname.indexOf(objectMarker);
    if (markerIndex !== -1) {
      const encodedObjectPath = parsed.pathname.slice(markerIndex + objectMarker.length);
      const decodedPath = decodeURIComponent(encodedObjectPath);
      if (decodedPath.startsWith(`${AD_VIDEO_STORAGE_FOLDER}/`)) {
        return decodedPath;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function isRenderableAdMediaUrl(url: string, isNativeApp = false): boolean {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return false;
  if (/^fsmedia:\/\/[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    // Relative Express /uploads/ paths do not exist inside standalone Capacitor Android APKs
    if (isNativeApp && trimmed.startsWith('/uploads/')) {
      return false;
    }
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function uploadAdVideoToFirebaseStorage(
  file: File,
  options?: {
    onProgress?: (percent: number) => void;
    onTaskCreated?: (task: UploadTask) => void;
  }
): Promise<UploadedAdVideoResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    const authErr = new Error(
      'Your Admin session is not signed in to Firebase. Please sign in again before uploading videos.'
    ) as Error & { code?: string };
    authErr.code = 'storage/unauthenticated';
    throw authErr;
  }

  const validation = validateAdVideoFile(file);
  if (!validation.ok) {
    throw new Error(validation.error || 'Invalid video file.');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error(
      'You are offline. Please connect to the internet and try uploading the video again.'
    ) as Error & { code?: string };
    offlineErr.code = 'storage/retry-limit-exceeded';
    throw offlineErr;
  }

  const storagePath = buildAdVideoStoragePath(validation.cleanFileName, validation.extension);
  const objectRef = storageRef(storage, storagePath);

  options?.onProgress?.(0);

  const task = uploadBytesResumable(objectRef, file, {
    contentType: validation.contentType,
    cacheControl: 'public,max-age=31536000',
    customMetadata: {
      originalFileName: validation.cleanFileName,
      uploadedByUid: currentUser.uid,
    },
  });

  options?.onTaskCreated?.(task);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let lastBytesTransferred = -1;
    let lastProgressAt = Date.now();
    const STALL_TIMEOUT_MS = 60_000;

    const cleanup = () => {
      globalThis.clearInterval(watchdogId);
    };

    const failWith = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const watchdogId = globalThis.setInterval(() => {
      if (settled) return;
      if (Date.now() - lastProgressAt >= STALL_TIMEOUT_MS) {
        try {
          task.cancel();
        } catch {
          // Ignore cancel error after timeout
        }
        const timeoutErr = new Error(
          'Video upload timed out because no upload progress was received for 60 seconds. Please check your connection and try again.'
        ) as Error & { code?: string };
        timeoutErr.code = 'storage/retry-limit-exceeded';
        failWith(timeoutErr);
      }
    }, 5_000);

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.bytesTransferred !== lastBytesTransferred) {
          lastBytesTransferred = snapshot.bytesTransferred;
          lastProgressAt = Date.now();
        }
        if (snapshot.totalBytes > 0) {
          const pct = Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          options?.onProgress?.(pct);
        }
      },
      (err) => {
        failWith(err);
      },
      () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      }
    );
  });

  const downloadUrl = String(await getDownloadURL(task.snapshot.ref)).trim();
  if (!downloadUrl) {
    throw new Error('Firebase Storage completed the upload but did not return a download URL.');
  }

  options?.onProgress?.(100);
  return {
    downloadUrl,
    storagePath,
    fileName: validation.cleanFileName,
    contentType: validation.contentType,
    sizeBytes: validation.sizeBytes,
    uploadedAtIso: new Date().toISOString(),
  };
}

export async function deleteAdVideoFromFirebaseStorage(pathOrUrl?: string | null): Promise<boolean> {
  const storagePath = extractAdVideoStoragePathFromUrl(pathOrUrl);
  if (!storagePath) return false;
  try {
    await deleteObject(storageRef(storage, storagePath));
    return true;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'storage/object-not-found') {
      return false;
    }
    console.warn('Firebase Storage ad video cleanup note:', err);
    return false;
  }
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
