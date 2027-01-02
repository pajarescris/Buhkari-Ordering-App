import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AD_VIDEO_STORAGE_FOLDER,
  buildAdVideoStoragePath,
  extractAdVideoStoragePathFromUrl,
  isRenderableAdMediaUrl,
  MAX_AD_VIDEO_BYTES,
  resolveSelectedAdMediaKind,
  validateAdVideoFile,
} from '../src/lib/adMedia';
import { formatUserFriendlyError } from '../src/lib/firebase';

const STORAGE_RULES_PATH = path.resolve(process.cwd(), 'storage.rules');
const ADMIN_ADS_PATH = path.resolve(process.cwd(), 'src/components/AdminAdsManager.tsx');
const SLIDESHOW_PATH = path.resolve(process.cwd(), 'src/components/AdsSlideshow.tsx');
const CATALOG_SYNC_PATH = path.resolve(process.cwd(), 'src/lib/catalogSync.ts');

test('validateAdVideoFile supports MP4, WebM, MOV, M4V, OGV and mobile empty-MIME video selections', () => {
  const mp4 = validateAdVideoFile({ name: 'promo-banner.mp4', type: 'video/mp4', size: 4_500_000 });
  assert.equal(mp4.ok, true);
  assert.equal(mp4.contentType, 'video/mp4');
  assert.equal(mp4.extension, 'mp4');

  const webm = validateAdVideoFile({ name: 'clip.webm', type: 'video/webm', size: 1_200_000 });
  assert.equal(webm.ok, true);
  assert.equal(webm.contentType, 'video/webm');
  assert.equal(webm.extension, 'webm');

  // Common on Android file pickers: empty MIME type or generic octet-stream with .mp4/.mov filename
  const androidEmptyMime = validateAdVideoFile({ name: 'VID_20261228.mp4', type: '', size: 3_000_000 });
  assert.equal(androidEmptyMime.ok, true);
  assert.equal(androidEmptyMime.contentType, 'video/mp4');
  assert.equal(androidEmptyMime.extension, 'mp4');

  const iosOctetStreamMov = validateAdVideoFile({
    name: 'IMG_1024.mov',
    type: 'application/octet-stream',
    size: 5_000_000,
  });
  assert.equal(iosOctetStreamMov.ok, true);
  assert.equal(iosOctetStreamMov.contentType, 'video/quicktime');
  assert.equal(iosOctetStreamMov.extension, 'mov');
});

test('validateAdVideoFile rejects empty, oversized, and unsupported video files with clear messages', () => {
  const emptyFile = validateAdVideoFile({ name: 'empty.mp4', type: 'video/mp4', size: 0 });
  assert.equal(emptyFile.ok, false);
  assert.match(emptyFile.error || '', /empty|0 bytes/i);

  const oversized = validateAdVideoFile({
    name: 'huge.mp4',
    type: 'video/mp4',
    size: MAX_AD_VIDEO_BYTES + 1024,
  });
  assert.equal(oversized.ok, false);
  assert.match(oversized.error || '', /Maximum allowed video size/i);

  const unsupported = validateAdVideoFile({ name: 'legacy.avi', type: 'video/x-msvideo', size: 1024 });
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.error || '', /Unsupported video format/i);
});

test('resolveSelectedAdMediaKind accurately separates image, video, and unsupported files', () => {
  assert.equal(resolveSelectedAdMediaKind({ name: 'flyer.jpg', type: 'image/jpeg' }), 'image');
  assert.equal(resolveSelectedAdMediaKind({ name: 'flyer.png', type: '' }), 'image');
  assert.equal(resolveSelectedAdMediaKind({ name: 'reel.mp4', type: 'video/mp4' }), 'video');
  assert.equal(resolveSelectedAdMediaKind({ name: 'reel.m4v', type: '' }), 'video');
  assert.equal(resolveSelectedAdMediaKind({ name: 'doc.pdf', type: 'application/pdf' }), 'unsupported');
});

test('buildAdVideoStoragePath creates rule-compliant paths under advertisements/videos/ and extracts them from URLs', () => {
  const storagePath = buildAdVideoStoragePath('My Promo Video (HD).mp4', 'mp4');
  assert.ok(storagePath.startsWith(`${AD_VIDEO_STORAGE_FOLDER}/`));
  const fileName = storagePath.slice(`${AD_VIDEO_STORAGE_FOLDER}/`.length);
  assert.match(fileName, /^[a-zA-Z0-9._-]{4,160}\.(mp4|webm|mov|m4v|ogv)$/);

  const encoded = encodeURIComponent(storagePath);
  const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/dogwood-incline-dxjsq.firebasestorage.app/o/${encoded}?alt=media&token=12345`;
  assert.equal(extractAdVideoStoragePathFromUrl(downloadUrl), storagePath);
  assert.equal(extractAdVideoStoragePathFromUrl(storagePath), storagePath);
  assert.equal(
    extractAdVideoStoragePathFromUrl('https://example.com/unrelated/video.mp4'),
    null
  );
});

test('isRenderableAdMediaUrl prevents broken /uploads/ links in standalone Android APK while allowing Firebase Storage URLs', () => {
  const firebaseVideoUrl =
    'https://firebasestorage.googleapis.com/v0/b/dogwood-incline-dxjsq.firebasestorage.app/o/advertisements%2Fvideos%2Fpromo.mp4?alt=media';
  assert.equal(isRenderableAdMediaUrl(firebaseVideoUrl, false), true);
  assert.equal(isRenderableAdMediaUrl(firebaseVideoUrl, true), true);

  assert.equal(isRenderableAdMediaUrl('/uploads/ad_old.mp4', false), true);
  assert.equal(isRenderableAdMediaUrl('/uploads/ad_old.mp4', true), false);
  assert.equal(isRenderableAdMediaUrl('blob:http://localhost:3000/123', false), false);
});

test('formatUserFriendlyError provides clear guidance for Firebase Storage error codes', () => {
  assert.match(
    formatUserFriendlyError({ code: 'storage/unauthorized', message: 'User does not have permission' }),
    /permission denied by firebase storage/i
  );
  assert.match(
    formatUserFriendlyError({ code: 'storage/unauthenticated', message: 'Unauthenticated' }),
    /sign in again/i
  );
  assert.match(
    formatUserFriendlyError({ code: 'storage/canceled', message: 'Canceled' }),
    /cancelled/i
  );
  assert.match(
    formatUserFriendlyError({ code: 'storage/retry-limit-exceeded', message: 'Retry limit exceeded' }),
    /timed out/i
  );
});

test('storage.rules enforces admin-only write/delete and public read for advertisements/videos/', () => {
  const rules = fs.readFileSync(STORAGE_RULES_PATH, 'utf8');
  assert.ok(rules.includes('function isValidAdVideo()'));
  assert.ok(rules.includes('match /advertisements/videos/{fileName}'));
  assert.ok(rules.includes('allow read: if true;'));
  assert.ok(rules.includes('allow create, update: if isAdmin()'));
  assert.ok(rules.includes('allow delete: if isAdmin();'));
  assert.ok(rules.includes('50 * 1024 * 1024'));
});

test('AdminAdsManager integrates Firebase Storage video upload, duplicate-click guard, progress %, preview controls, and cleanup while keeping image cropper intact', () => {
  const adminSrc = fs.readFileSync(ADMIN_ADS_PATH, 'utf8');
  assert.ok(adminSrc.includes('uploadAdVideoToFirebaseStorage'));
  assert.ok(adminSrc.includes('deleteAdVideoFromFirebaseStorage'));
  assert.ok(adminSrc.includes('uploadInFlightRef'));
  assert.ok(adminSrc.includes('role="progressbar"'));
  assert.ok(adminSrc.includes('Replace Video'));
  assert.ok(adminSrc.includes('handleTogglePreviewVideoPlayback'));
  assert.ok(adminSrc.includes('AdImageCropperModal'));
  assert.ok(adminSrc.includes('IMAGE_PRESETS'));
  assert.equal(adminSrc.includes('/api/admin/ads/upload-media'), false);
});

test('AdsSlideshow and catalogSync properly support video ads on customer web and Android APK', () => {
  const slideshowSrc = fs.readFileSync(SLIDESHOW_PATH, 'utf8');
  assert.ok(slideshowSrc.includes('isRenderableAdMediaUrl(s.mediaUrl, nativeApp)'));
  assert.ok(slideshowSrc.includes('key={currentMediaKey}'));
  assert.ok(slideshowSrc.includes('playsInline'));
  assert.ok(slideshowSrc.includes('controlsList="nodownload"'));

  const syncSrc = fs.readFileSync(CATALOG_SYNC_PATH, 'utf8');
  assert.ok(syncSrc.includes('storagePath'));
  assert.ok(syncSrc.includes('videoMimeType'));
  assert.ok(syncSrc.includes('videoFileName'));
  assert.ok(syncSrc.includes('videoSizeBytes'));
});
