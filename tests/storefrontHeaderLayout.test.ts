import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const STOREFRONT_PATH = path.resolve(process.cwd(), 'src/components/StorefrontPage.tsx');

test('StorefrontPage separates cover photo container and store information container with zero negative overlap', () => {
  const src = fs.readFileSync(STOREFRONT_PATH, 'utf8');

  // Must not contain negative vertical margin overlap (-mt-10 or any -mt-*) pulling store info over the cover photo
  assert.equal(/\B-mt-\d+/.test(src), false, 'Found forbidden negative top margin overlap (-mt-*)');

  // Cover photo container must be a separate fixed-height responsive block with z-0 & overflow-hidden
  assert.ok(
    src.includes('relative z-0 w-full h-44 sm:h-60 md:h-64 overflow-hidden bg-zinc-900'),
    'Cover photo must occupy its own fixed-height responsive section with z-0 and overflow-hidden'
  );

  // Store information container must sit cleanly below cover photo with positive top padding & z-10
  assert.ok(
    src.includes('relative z-10 bg-white px-4 sm:px-7 pt-5 sm:pt-6 pb-6 border-t border-zinc-100'),
    'Store information container must sit cleanly below cover photo with padding and z-10'
  );
});

test('StorefrontPage renders store logo lower-left alongside non-truncated responsive wrapping store name', () => {
  const src = fs.readFileSync(STOREFRONT_PATH, 'utf8');

  // Logo positioned at lower-left area using flex items-end with shrink-0 so it never covers store name
  assert.ok(src.includes('flex items-end gap-3.5 sm:gap-4 min-w-0 flex-1'));
  assert.ok(src.includes('alt={`${store.name} logo`}'));

  // Complete store name wraps cleanly without truncation or single-line clipping (supports "Ihaw Ihaw ni Berto" & longer names)
  const h1Match = src.match(/<h1 className="([^"]+)">/);
  assert.ok(h1Match, 'Expected <h1> store name element');
  const h1Classes = h1Match[1];
  assert.ok(h1Classes.includes('break-words'));
  assert.ok(h1Classes.includes('[overflow-wrap:anywhere]'));
  assert.equal(h1Classes.includes('truncate'), false, 'Store name must never be truncated');
  assert.equal(h1Classes.includes('whitespace-nowrap'), false, 'Store name must wrap on narrow mobile screens');
  assert.equal(h1Classes.includes('line-clamp'), false, 'Store name must never be line-clamped');
});

test('StorefrontPage preserves OPEN NOW / CLOSED badge inside cover photo and all core store header elements', () => {
  const src = fs.readFileSync(STOREFRONT_PATH, 'utf8');

  // Status badge remains positioned inside the cover photo section
  const coverSectionStart = src.indexOf('Separate Fixed-Height Responsive Cover Photo Section');
  const infoSectionStart = src.indexOf('Separate Store Information Section Below Cover Photo');
  assert.ok(coverSectionStart !== -1 && infoSectionStart !== -1 && coverSectionStart < infoSectionStart);

  const coverSectionSlice = src.slice(coverSectionStart, infoSectionStart);
  assert.ok(coverSectionSlice.includes("'Open Now'"));
  assert.ok(coverSectionSlice.includes("'Closed'"));
  assert.ok(coverSectionSlice.includes("'Temporarily Closed'"));
  assert.ok(coverSectionSlice.includes('absolute top-3.5 right-3.5'));

  // Essential store info elements preserved in the Store Information container
  const infoSectionSlice = src.slice(infoSectionStart);
  assert.ok(infoSectionSlice.includes('{store.name}'));
  assert.ok(infoSectionSlice.includes('{store.category}'));
  assert.ok(infoSectionSlice.includes('Brgy. {store.barangay}, Bailen'));
  assert.ok(infoSectionSlice.includes('{store.operatingHours}'));
  assert.ok(infoSectionSlice.includes("isOwnStore ? 'Store Messages' : 'Message Store'"));
  assert.ok(infoSectionSlice.includes('store.ratingAverage.toFixed(1)'));
});
