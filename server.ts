import 'dotenv/config';
import crypto from 'crypto';
import express, { type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  emailToId,
  hasCustomerEmail,
  hasVerifiedEmail,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  adminUpdateOrder,
  ApiBusinessError,
  checkRegistrationAvailability,
  createServerValidatedOrder,
  customerCancelPendingOrder,
  deleteAdSlideById,
  deleteDeliveryAreaById,
  deleteMenuItemById,
  deleteUserAddress,
  dispatchPushNotification,
  getOrCreateUser,
  getRiderByEmailAndLinkUid,
  isAdminAccount,
  listAdSlides,
  listAllOrders,
  listCustomersForAdmin,
  listDeliveryAreas,
  listMenuItems,
  listOrdersForCustomer,
  listOrdersForRider,
  listPushDispatchLogs,
  listRiders,
  listUserAddresses,
  registerFcmToken,
  registerOrUpdateCustomerProfile,
  riderUpdateOrder,
  seedMenuItems,
  unregisterFcmToken,
  updateRiderAvailability,
  updateUserContact,
  upsertAdSlide,
  upsertDeliveryArea,
  upsertMenuItem,
  upsertNotificationPreferences,
  upsertRider,
  upsertUserAddress,
} from './src/db/repository.ts';
import {
  invalidateSharedDeliveryAreasCache,
  invalidateSharedDeliveryCoverageCache,
  syncCustomerOrderToSharedFirestore,
} from './src/db/firestoreShared.ts';
import {
  calculateAuthoritativeDeliveryQuote,
  computeServerLiveRoute,
  computeServerRoadDistance,
  DeliveryPricingError,
} from './src/db/deliveryPricing.ts';
import { assertOfficialLaunchModeBackend } from './src/db/launchModeBackend.ts';
import { processVerifiedSellerWithdrawalRequest } from './src/db/sellerWithdrawalBackend.ts';
import { calculateRiderDeliveryFeeCommission } from './src/lib/riderCommissionMath.ts';
import { AiServiceError, generateBailenAiReply } from './src/db/aiAssistantBackend.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function handleRouteError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof ApiBusinessError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  if (error instanceof DeliveryPricingError) {
    return res.status(error.status).json({ error: error.code, message: error.message });
  }
  console.error(fallbackMessage, error);
  const message =
    error instanceof Error && error.message
      ? error.message
      : fallbackMessage;
  return res.status(500).json({ error: message });
}

async function ensureAdmin(req: AuthRequest, res: Response): Promise<boolean> {
  if (!req.user?.uid || !hasVerifiedEmail(req.user)) {
    res.status(403).json({ error: 'Admin access requires a verified Google admin account.' });
    return false;
  }
  const ok = await isAdminAccount(req.user.uid, req.user.email!);
  if (!ok) {
    res.status(403).json({ error: 'Admin access required.' });
    return false;
  }
  return true;
}

async function ensureActiveRider(req: AuthRequest, res: Response) {
  if (!req.user?.uid || !hasCustomerEmail(req.user)) {
    res.status(403).json({ error: 'Rider access requires a registered rider account.' });
    return null;
  }
  const rider = await getRiderByEmailAndLinkUid(req.user.email!, req.user.uid);
  if (!rider || !rider.isActive) {
    res.status(403).json({ error: 'Your rider account is currently inactive. Please contact Bailen Food Hub administration.' });
    return null;
  }
  return rider;
}

const ORDER_PUSH_COPY: Record<string, { title: string; body: string }> = {
  placed: {
    title: 'Order Received!',
    body: 'Your Bailen Food Hub order has been successfully placed. Please wait for confirmation.',
  },
  confirmed: {
    title: 'Order Confirmed!',
    body: 'Good news! Bailen Food Hub has confirmed your order.',
  },
  preparing: {
    title: 'Your Food Is Being Prepared!',
    body: 'Our kitchen is now preparing your delicious order.',
  },
  ready_for_delivery: {
    title: 'Your Order Is Ready!',
    body: 'Your order is ready for delivery and waiting for rider pickup.',
  },
  rider_assigned: {
    title: 'Your Order Is Ready!',
    body: 'Your order is ready for delivery and waiting for rider pickup.',
  },
  out_for_delivery: {
    title: 'Your Order Is On Its Way!',
    body: 'Your Bailen Food Hub order is now out for delivery. Please get ready to receive it.',
  },
  delivered: {
    title: 'Order Successfully Delivered!',
    body: 'Your order has been delivered. Thank you for choosing Bailen Food Hub!',
  },
  cancelled: {
    title: 'Order Cancelled',
    body: 'Your order has been cancelled. Please check your order details for more information.',
  },
};

function fireOrderPush(order: { id: string; orderNumber: string; customerId: string; status: string }) {
  const canonicalStatus =
    order.status === 'rider_assigned' ? 'ready_for_delivery' : order.status;
  const copy = ORDER_PUSH_COPY[canonicalStatus];
  if (!copy) return;
  void dispatchPushNotification({
    dedupeKey: `ord_${order.id}_${canonicalStatus}`,
    notificationType: 'order',
    targetUserIds: [order.customerId],
    title: copy.title,
    body: copy.body,
    data: {
      actionTarget: 'orders',
      relatedOrderId: order.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: canonicalStatus,
    },
  }).catch((err) => console.warn('Order push background note:', err));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const uploadsDir = path.resolve(__dirname, 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir, { maxAge: '1h', etag: true }));

  // Ensure dynamic API data is never served stale by browsers or PWA service workers
  // and allow authenticated API requests from bundled Capacitor Android APKs when configured
  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    if (
      origin &&
      (origin === 'https://localhost' ||
        origin === 'http://localhost' ||
        origin === 'capacitor://localhost' ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('https://localhost:'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.get('/api/ai/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      model: 'gemini-3.5-flash-lite',
    });
  });

  // === Public Catalog & Delivery Areas ===

  app.get('/api/menu', async (_req, res) => {
    try {
      const items = await listMenuItems();
      res.json(items);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load menu items.');
    }
  });

  app.get('/api/delivery-areas', async (_req, res) => {
    try {
      const areas = await listDeliveryAreas();
      res.json(areas);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load delivery areas.');
    }
  });

  app.get('/api/ads', async (_req, res) => {
    try {
      const slides = await listAdSlides(true);
      res.json(slides);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load slideshow ads.');
    }
  });

  // === Manual Registration Availability Check (Rate-Limited) ===

  const availabilityRateMap = new Map<string, number[]>();

  app.post('/api/auth/check-availability', async (req, res) => {
    try {
      const clientKey =
        String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
          .split(',')[0]
          .trim()
          .slice(0, 80) || 'unknown';
      const now = Date.now();
      const windowMs = 5 * 60 * 1000;
      const recent = (availabilityRateMap.get(clientKey) || []).filter((ts) => now - ts < windowMs);
      if (recent.length >= 40) {
        return res.status(429).json({
          error: 'Too many registration checks. Please wait a few minutes and try again.',
        });
      }
      recent.push(now);
      availabilityRateMap.set(clientKey, recent);

      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const mobileNumber =
        typeof req.body?.mobileNumber === 'string' ? req.body.mobileNumber.trim() : '';
      const result = await checkRegistrationAvailability(email, mobileNumber);
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to check account availability.');
    }
  });

  // === Authenticated Session & Profile ===

  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      const profile = await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const emailVerified = hasVerifiedEmail(req.user);
      const hasEmail = hasCustomerEmail(req.user);
      const [isAdmin, riderProfile] = await Promise.all([
        emailVerified ? isAdminAccount(uid, email) : Promise.resolve(false),
        hasEmail ? getRiderByEmailAndLinkUid(email, uid).catch(() => null) : Promise.resolve(null),
      ]);
      res.json({
        profile,
        isAdmin,
        riderProfile,
      });
    } catch (error) {
      handleRouteError(res, error, 'Failed to load user profile.');
    }
  });

  app.post('/api/me/register', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '' } = req.user!;
      const profile = await registerOrUpdateCustomerProfile(
        uid,
        email,
        String(req.body?.displayName ?? ''),
        String(req.body?.mobileNumber ?? '')
      );
      const emailVerified = hasVerifiedEmail(req.user);
      const hasEmail = hasCustomerEmail(req.user);
      const [isAdmin, riderProfile] = await Promise.all([
        emailVerified ? isAdminAccount(uid, email) : Promise.resolve(false),
        hasEmail ? getRiderByEmailAndLinkUid(email, uid).catch(() => null) : Promise.resolve(null),
      ]);
      res.status(201).json({
        profile,
        isAdmin,
        riderProfile,
      });
    } catch (error) {
      handleRouteError(res, error, 'Failed to complete customer registration.');
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const updated = await updateUserContact(
        uid,
        String(req.body?.displayName ?? ''),
        String(req.body?.mobileNumber ?? '')
      );
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update contact profile.');
    }
  });

  // === Google Maps Server-Side Reverse Geocoding Proxy ===

  app.get('/api/maps/reverse-geocode', requireAuth, async (req: AuthRequest, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
        return;
      }

      const apiKey = (
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        ''
      ).trim();

      if (!apiKey) {
        res.json({
          formattedAddress: '',
          barangay: '',
          locality: '',
          province: '',
          components: [],
          geocodingUnavailable: true,
        });
        return;
      }

      type NormalizedGeoComponent = { longText: string; shortText?: string; types: string[] };
      const extractFields = (
        formattedAddress: string,
        components: NormalizedGeoComponent[]
      ) => {
        const findByTypes = (candidateTypes: string[]) => {
          for (const type of candidateTypes) {
            const match = components.find((c) => c.types.includes(type) && c.longText);
            if (match) return match.longText;
          }
          return '';
        };
        const barangay = findByTypes([
          'sublocality_level_2',
          'sublocality_level_1',
          'sublocality',
          'neighborhood',
          'administrative_area_level_3',
        ]);
        const locality = findByTypes(['locality', 'administrative_area_level_3']);
        const province = findByTypes([
          'administrative_area_level_2',
          'administrative_area_level_1',
        ]);
        return {
          formattedAddress: formattedAddress.slice(0, 240),
          barangay,
          locality,
          province,
          components,
        };
      };

      // Primary: Geocoding API v4 (modern endpoint with field mask and solution attribution header)
      const v4Url = new URL('https://geocode.googleapis.com/v4/geocode/location');
      v4Url.searchParams.set('location.latitude', lat.toFixed(6));
      v4Url.searchParams.set('location.longitude', lng.toFixed(6));
      v4Url.searchParams.set('languageCode', 'en');
      v4Url.searchParams.set('regionCode', 'PH');

      const v4Res = await fetch(v4Url.toString(), {
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'results.formattedAddress,results.addressComponents,results.granularity',
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
      });

      if (v4Res.status === 429) {
        res.status(429).json({
          error: 'QUOTA_EXCEEDED',
          message: 'Google Maps geocoding quota exceeded.',
        });
        return;
      }

      if (v4Res.ok) {
        const v4Data = (await v4Res.json()) as {
          results?: Array<{
            formattedAddress?: string;
            addressComponents?: Array<{
              longText?: string;
              shortText?: string;
              types?: string[];
            }>;
          }>;
        };
        const first = v4Data.results?.[0];
        const components: NormalizedGeoComponent[] = (first?.addressComponents || []).map((c) => ({
          longText: String(c.longText || ''),
          shortText: String(c.shortText || ''),
          types: Array.isArray(c.types) ? c.types : [],
        }));
        res.json(extractFields(String(first?.formattedAddress || ''), components));
        return;
      }

      // Secondary fallback: standard Geocoding REST API (for keys without v4 enabled)
      const v3Url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      v3Url.searchParams.set('latlng', `${lat.toFixed(6)},${lng.toFixed(6)}`);
      v3Url.searchParams.set('language', 'en');
      v3Url.searchParams.set('region', 'ph');
      v3Url.searchParams.set('key', apiKey);

      const v3Res = await fetch(v3Url.toString(), {
        headers: {
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
      });

      if (v3Res.status === 429) {
        res.status(429).json({
          error: 'QUOTA_EXCEEDED',
          message: 'Google Maps geocoding quota exceeded.',
        });
        return;
      }

      if (v3Res.ok) {
        const v3Data = (await v3Res.json()) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            address_components?: Array<{
              long_name?: string;
              short_name?: string;
              types?: string[];
            }>;
          }>;
        };
        if (v3Data.status === 'OVER_QUERY_LIMIT' || v3Data.status === 'OVER_DAILY_LIMIT') {
          res.status(429).json({
            error: 'QUOTA_EXCEEDED',
            message: 'Google Maps geocoding quota exceeded.',
          });
          return;
        }
        if (v3Data.status === 'OK' && v3Data.results?.[0]) {
          const first = v3Data.results[0];
          const components: NormalizedGeoComponent[] = (first.address_components || []).map(
            (c) => ({
              longText: String(c.long_name || ''),
              shortText: String(c.short_name || ''),
              types: Array.isArray(c.types) ? c.types : [],
            })
          );
          res.json(extractFields(String(first.formatted_address || ''), components));
          return;
        }
      }

      res.json({
        formattedAddress: '',
        barangay: '',
        locality: '',
        province: '',
        components: [],
        geocodingUnavailable: true,
      });
    } catch (error) {
      handleRouteError(res, error, 'Reverse geocoding lookup failed.');
    }
  });

  // === Real Road-Distance Routing Proxy (Google Routes API v2 + OSRM Road Fallback) ===

  app.post('/api/maps/route-distance', requireAuth, async (req: AuthRequest, res) => {
    try {
      const route = await computeServerRoadDistance(
        { lat: Number(req.body?.originLat), lng: Number(req.body?.originLng) },
        { lat: Number(req.body?.destLat), lng: Number(req.body?.destLng) }
      );
      res.json(route);
    } catch (error) {
      handleRouteError(res, error, 'Road distance calculation failed.');
    }
  });

  app.post('/api/maps/live-route', requireAuth, async (req: AuthRequest, res) => {
    try {
      const route = await computeServerLiveRoute(
        { lat: Number(req.body?.originLat), lng: Number(req.body?.originLng) },
        { lat: Number(req.body?.destLat), lng: Number(req.body?.destLng) }
      );
      res.json(route);
    } catch (error) {
      handleRouteError(res, error, 'Live delivery route calculation failed.');
    }
  });

  // === Authoritative Server-Side Delivery Fee Calculation (ONLY Active Pricing Engine) ===

  app.post('/api/delivery/calculate-fee', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storeId = String(req.body?.storeId || 'buhkari_house').trim() || 'buhkari_house';
      const customerLat = Number(req.body?.customerLat);
      const customerLng = Number(req.body?.customerLng);
      const barangay = String(req.body?.barangay || '').trim();

      if (!Number.isFinite(customerLat) || !Number.isFinite(customerLng) || !barangay) {
        res.status(400).json({
          error: 'INVALID_REQUEST',
          message: 'Verified customer GPS pin and official Bailen barangay are required.',
        });
        return;
      }

      const quote = await calculateAuthoritativeDeliveryQuote({
        storeId,
        customerLat,
        customerLng,
        barangay,
      });

      res.json(quote);
    } catch (error) {
      handleRouteError(res, error, 'Delivery fee calculation failed.');
    }
  });

  // === Customer Saved Delivery Addresses ===

  app.get('/api/addresses', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const list = await listUserAddresses(uid);
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load saved delivery addresses.');
    }
  });

  app.post('/api/addresses', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const saved = await upsertUserAddress(uid, req.body);
      res.status(201).json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to save delivery address.');
    }
  });

  app.put('/api/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid } = req.user!;
      const saved = await upsertUserAddress(uid, {
        ...req.body,
        id: String(req.params.id),
      });
      res.json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update delivery address.');
    }
  });

  app.delete('/api/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteUserAddress(req.user!.uid, String(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      handleRouteError(res, error, 'Failed to delete delivery address.');
    }
  });

  // === Customer Orders (Delivery-Only, COD-Only, Server-Validated) ===

  app.get('/api/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await listOrdersForCustomer(req.user!.uid);
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load your orders.');
    }
  });

  app.post('/api/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Placing delivery orders');
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const created = await createServerValidatedOrder({
        customerId: uid,
        customerEmail: email,
        idempotencyKey: String(req.body?.idempotencyKey ?? ''),
        addressId: String(req.body?.addressId ?? ''),
        items: Array.isArray(req.body?.items) ? req.body.items : [],
      });

      // Immediately mirror the validated order into shared Firestore `/orders/{orderId}` using
      // the customer's own verified Firebase ID token so Admin Live Delivery Queue receives it
      // instantly across all environments even if the client tab closes or has a token race.
      const authHeader = String(req.headers.authorization || '');
      const customerIdToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      const syncResult = customerIdToken
        ? await syncCustomerOrderToSharedFirestore(created, customerIdToken)
        : { synced: false, error: 'Missing token' };

      fireOrderPush(created);
      res.status(201).json({
        ...created,
        firestoreSynced: syncResult.synced,
      });
    } catch (error) {
      handleRouteError(res, error, 'Failed to place delivery order.');
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Cancelling delivery orders');
      const updated = await customerCancelPendingOrder({
        orderId: String(req.params.id),
        customerId: req.user!.uid,
        cancelReason: typeof req.body?.cancelReason === 'string' ? req.body.cancelReason : undefined,
      });
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to cancel pending order.');
    }
  });

  // === Rider Portal API (Active Assigned Riders Only) ===

  app.get('/api/rider/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rider = await ensureActiveRider(req, res);
      if (!rider) return;
      const list = await listOrdersForRider(rider.id);
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load assigned rider orders.');
    }
  });

  app.patch('/api/rider/orders/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Rider delivery operations');
      const rider = await ensureActiveRider(req, res);
      if (!rider) return;
      const updated = await riderUpdateOrder({
        orderId: String(req.params.id),
        rider,
        riderUid: req.user!.uid,
        action: req.body?.action,
      });
      if (req.body?.action === 'pickup' || req.body?.action === 'deliver') {
        fireOrderPush(updated);
      }
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update delivery status.');
    }
  });

  app.patch('/api/rider/availability', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rider = await ensureActiveRider(req, res);
      if (!rider) return;
      const updated = await updateRiderAvailability(rider.id, Boolean(req.body?.isAvailable));
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update rider availability.');
    }
  });

  app.post('/api/rider/delivery-fee-commission/calculate', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Delivery fee commission settlements');
      const uid = req.user?.uid || '';
      const email = req.user?.email || '';
      const isAuthorizedAdmin =
        Boolean(uid && hasVerifiedEmail(req.user)) && (await isAdminAccount(uid, email));
      let isAuthorizedRider = false;
      if (!isAuthorizedAdmin && uid && hasCustomerEmail(req.user)) {
        const rider = await getRiderByEmailAndLinkUid(email, uid);
        isAuthorizedRider = Boolean(rider && rider.isActive);
      }

      if (!isAuthorizedAdmin && !isAuthorizedRider) {
        return res.status(403).json({
          error: 'Only authorized admins or active riders can calculate delivery fee commissions.',
        });
      }

      const rawDeliveryFee = Number(req.body?.deliveryFee);
      if (!Number.isFinite(rawDeliveryFee) || rawDeliveryFee < 0 || rawDeliveryFee > 10000) {
        return res.status(400).json({ error: 'Delivery fee must be a valid amount between 0 and 10,000.' });
      }

      const rawMethod = req.body?.commissionMethod === 'fixed' ? 'fixed' : 'percentage';
      const rawRateSource = req.body?.rateSource === 'rider_override' ? 'rider_override' : 'default';
      const rawRiderPercent = Number(req.body?.riderCommissionPercent);
      const rawFixedAmount = Number(req.body?.fixedRiderCommission);

      if (
        rawMethod === 'percentage' &&
        (!Number.isFinite(rawRiderPercent) || rawRiderPercent < 0 || rawRiderPercent > 100)
      ) {
        return res.status(400).json({ error: 'Rider commission percentage must be between 0 and 100.' });
      }
      if (
        rawMethod === 'fixed' &&
        (!Number.isFinite(rawFixedAmount) || rawFixedAmount < 0 || rawFixedAmount > 10000)
      ) {
        return res.status(400).json({ error: 'Fixed rider commission must be between 0 and 10,000.' });
      }

      const calculated = calculateRiderDeliveryFeeCommission({
        deliveryFee: rawDeliveryFee,
        commissionMethod: rawMethod,
        riderCommissionPercent: Number.isFinite(rawRiderPercent) ? rawRiderPercent : undefined,
        fixedRiderCommission: Number.isFinite(rawFixedAmount) ? rawFixedAmount : undefined,
        rateSource: rawRateSource,
        calculatedBy: 'backend',
      });

      return res.json(calculated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to calculate delivery fee commission.');
    }
  });

  // === Seller Wallet — Mandatory KYC & Secure Withdrawal Endpoint ===
  app.post('/api/seller/withdrawals', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Seller withdrawal requests');
      const uid = req.user?.uid;
      if (!uid) {
        return res.status(401).json({ error: 'Authentication is required.' });
      }
      const authHeader = String(req.headers.authorization || '');
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        return res.status(401).json({ error: 'Missing authentication token.' });
      }

      const result = await processVerifiedSellerWithdrawalRequest({
        sellerUid: uid,
        idToken,
        requestedAmount: req.body?.requestedAmount,
        withdrawalMethod: req.body?.withdrawalMethod,
        idempotencyKey: req.body?.idempotencyKey,
      });

      return res.status(201).json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to submit withdrawal request.');
    }
  });

  // === Admin Dashboard API ===

  app.get('/api/admin/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const list = await listAllOrders();
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load all delivery orders.');
    }
  });

  app.patch('/api/admin/orders/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await assertOfficialLaunchModeBackend('Order management actions');
      if (!(await ensureAdmin(req, res))) return;
      const updated = await adminUpdateOrder({
        orderId: String(req.params.id),
        adminUid: req.user!.uid,
        action: req.body?.action,
        status: req.body?.status,
        note: req.body?.note,
        riderId: req.body?.riderId,
        cancelReason: req.body?.cancelReason,
      });
      if (req.body?.action !== 'collect_cod') {
        fireOrderPush(updated);
      }
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update order.');
    }
  });

  app.post('/api/admin/delivery-areas', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const created = await upsertDeliveryArea(req.body);
      invalidateSharedDeliveryAreasCache();
      invalidateSharedDeliveryCoverageCache();
      res.status(201).json(created);
    } catch (error) {
      handleRouteError(res, error, 'Failed to create delivery area.');
    }
  });

  app.put('/api/admin/delivery-areas/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const updated = await upsertDeliveryArea({
        ...req.body,
        id: String(req.params.id),
      });
      invalidateSharedDeliveryAreasCache();
      invalidateSharedDeliveryCoverageCache();
      res.json(updated);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update delivery area.');
    }
  });

  app.delete('/api/admin/delivery-areas/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const result = await deleteDeliveryAreaById(String(req.params.id));
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to delete delivery area.');
    }
  });

  app.get('/api/admin/riders', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const list = await listRiders();
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load riders.');
    }
  });

  app.post('/api/admin/riders', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertRider(req.body);
      res.status(201).json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to register rider.');
    }
  });

  app.put('/api/admin/riders/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertRider({
        ...req.body,
        id: String(req.params.id),
      });
      res.json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update rider.');
    }
  });

  app.post('/api/admin/menu', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertMenuItem(req.body);
      res.status(201).json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to save menu item.');
    }
  });

  app.post('/api/admin/menu/seed', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const created = await seedMenuItems(items);
      res.status(201).json({ count: created.length });
    } catch (error) {
      handleRouteError(res, error, 'Failed to publish signature menu.');
    }
  });

  app.put('/api/admin/menu/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertMenuItem({
        ...req.body,
        id: String(req.params.id),
      });
      res.json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update menu item.');
    }
  });

  app.delete('/api/admin/menu/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      await deleteMenuItemById(String(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      handleRouteError(res, error, 'Failed to delete menu item.');
    }
  });

  app.post('/api/admin/menu/upload-image', express.json({ limit: '8mb' }), requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const dataUrl = String(req.body?.dataUrl ?? '');
      const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!match) {
        return res
          .status(400)
          .json({ error: 'Only JPG, PNG, or WebP dish photos are supported.' });
      }
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.byteLength < 100 || buffer.byteLength > 5 * 1024 * 1024) {
        return res
          .status(400)
          .json({ error: 'Dish photo must be smaller than 5 MB.' });
      }
      const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      const isPng =
        buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      const isWebp =
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP';
      if ((ext === 'jpg' && !isJpg) || (ext === 'png' && !isPng) || (ext === 'webp' && !isWebp)) {
        return res.status(400).json({ error: 'Uploaded file content does not match image format.' });
      }

      const filename = `dish_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
      const resolvedPath = path.resolve(uploadsDir, filename);
      if (!resolvedPath.startsWith(uploadsDir + path.sep)) {
        return res.status(400).json({ error: 'Invalid upload path.' });
      }
      await fs.promises.writeFile(resolvedPath, buffer);
      res.status(201).json({ imageUrl: `/uploads/${filename}?v=${Date.now()}` });
    } catch (error) {
      handleRouteError(res, error, 'Failed to upload dish photo.');
    }
  });

  // === FCM Push Tokens, Notification Preferences, Customer Directory & Campaigns ===

  app.post('/api/push/token', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const isAdmin = hasVerifiedEmail(req.user) ? await isAdminAccount(uid, email) : false;
      const role = isAdmin ? 'admin' : 'customer';
      const platform = req.body?.platform === 'android' ? 'android' : 'web';
      const result = await registerFcmToken(uid, String(req.body?.token ?? ''), role, platform);
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to register push notification token.');
    }
  });

  app.delete('/api/push/token', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await unregisterFcmToken(req.user!.uid, String(req.body?.token ?? ''));
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to remove push notification token.');
    }
  });

  app.put('/api/notification-settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '', name, picture, phone_number: phoneNumber = '' } = req.user!;
      await getOrCreateUser(uid, email, name, picture, phoneNumber);
      const saved = await upsertNotificationPreferences(uid, {
        orderNotifications: req.body?.orderNotifications,
        messageNotifications: req.body?.messageNotifications,
        promotionalNotifications: req.body?.promotionalNotifications,
        generalAnnouncements: req.body?.generalAnnouncements,
      });
      res.json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to save notification preferences.');
    }
  });

  app.get('/api/admin/customers', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const list = await listCustomersForAdmin();
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load customer directory.');
    }
  });

  app.get('/api/admin/notification-history', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const list = await listPushDispatchLogs(80);
      res.json(list);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load notification history.');
    }
  });

  app.post('/api/admin/promotions/upload-banner', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const dataUrl = String(req.body?.dataUrl ?? '');
      const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!match) {
        return res
          .status(400)
          .json({ error: 'Only JPEG, PNG, or WebP promotional images are supported.' });
      }
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.byteLength < 100 || buffer.byteLength > 3 * 1024 * 1024) {
        return res
          .status(400)
          .json({ error: 'Promotional image must be smaller than 3 MB.' });
      }
      // Verify file signature magic bytes
      const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      const isPng =
        buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      const isWebp =
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP';
      if ((ext === 'jpg' && !isJpg) || (ext === 'png' && !isPng) || (ext === 'webp' && !isWebp)) {
        return res.status(400).json({ error: 'Uploaded file content does not match image format.' });
      }

      const filename = `promo_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
      const resolvedPath = path.resolve(uploadsDir, filename);
      if (!resolvedPath.startsWith(uploadsDir + path.sep)) {
        return res.status(400).json({ error: 'Invalid upload path.' });
      }
      await fs.promises.writeFile(resolvedPath, buffer);
      res.status(201).json({ imageUrl: `/uploads/${filename}` });
    } catch (error) {
      handleRouteError(res, error, 'Failed to upload promotional banner.');
    }
  });

  // === Admin Homepage Ads Slideshow (Images & Videos) ===

  app.get('/api/admin/ads', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const slides = await listAdSlides(false);
      res.json(slides);
    } catch (error) {
      handleRouteError(res, error, 'Failed to load ad slides.');
    }
  });

  app.post('/api/admin/ads', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertAdSlide(req.body || {});
      res.status(201).json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to save ad slide.');
    }
  });

  app.put('/api/admin/ads/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const saved = await upsertAdSlide({
        ...(req.body || {}),
        id: String(req.params.id),
      });
      res.json(saved);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update ad slide.');
    }
  });

  app.delete('/api/admin/ads/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;
      const result = await deleteAdSlideById(String(req.params.id));
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to delete ad slide.');
    }
  });

  app.post(
    '/api/admin/ads/upload-media',
    express.json({ limit: '28mb' }),
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        if (!(await ensureAdmin(req, res))) return;
        const dataUrl = String(req.body?.dataUrl ?? '');
        const match =
          /^data:(image\/(jpeg|jpg|png|webp)|video\/(mp4|webm));base64,([A-Za-z0-9+/=]+)$/.exec(
            dataUrl
          );
        if (!match) {
          return res.status(400).json({
            error: 'Only JPG, PNG, WebP images or MP4, WebM videos are supported.',
          });
        }

        const isVideo = match[1].startsWith('video/');
        const rawExt = isVideo ? match[3] : match[2];
        const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
        const buffer = Buffer.from(match[4], 'base64');

        const maxBytes = isVideo ? 20 * 1024 * 1024 : 5 * 1024 * 1024;
        if (buffer.byteLength < 100 || buffer.byteLength > maxBytes) {
          return res.status(400).json({
            error: isVideo
              ? 'Ad video must be smaller than 20 MB.'
              : 'Ad image must be smaller than 5 MB.',
          });
        }

        // Verify binary magic bytes for both images and videos
        const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const isPng =
          buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
        const isWebp =
          buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buffer.subarray(8, 12).toString('ascii') === 'WEBP';
        const isMp4 = buffer.subarray(4, 8).toString('ascii') === 'ftyp';
        const isWebm =
          buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;

        if (
          (ext === 'jpg' && !isJpg) ||
          (ext === 'png' && !isPng) ||
          (ext === 'webp' && !isWebp) ||
          (ext === 'mp4' && !isMp4) ||
          (ext === 'webm' && !isWebm)
        ) {
          return res.status(400).json({
            error: 'Uploaded file header does not match the declared media type.',
          });
        }

        const filename = `ad_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
        const resolvedPath = path.resolve(uploadsDir, filename);
        if (!resolvedPath.startsWith(uploadsDir + path.sep)) {
          return res.status(400).json({ error: 'Invalid upload path.' });
        }

        await fs.promises.writeFile(resolvedPath, buffer);
        res.status(201).json({
          mediaUrl: `/uploads/${filename}`,
          mediaType: isVideo ? 'video' : 'image',
        });
      } catch (error) {
        handleRouteError(res, error, 'Failed to upload ad media.');
      }
    }
  );

  app.post('/api/push/send', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { uid, email = '' } = req.user!;
      const callerIsAdmin = hasVerifiedEmail(req.user) ? await isAdminAccount(uid, email) : false;
      const kind = String(req.body?.kind ?? '');
      const dedupeKey = String(req.body?.dedupeKey ?? '');
      const title = String(req.body?.title ?? '');
      const body = String(req.body?.body ?? '');

      if (!dedupeKey || !title || !body) {
        return res.status(400).json({ error: 'Notification dedupeKey, title, and body are required.' });
      }

      // New customer registration notifications are completely disabled across all portals
      const lowerKind = kind.toLowerCase();
      const lowerText = `${dedupeKey} ${title} ${body}`.toLowerCase();
      if (
        lowerKind === 'new_customer' ||
        lowerKind === 'customer_registered' ||
        lowerKind === 'customer_registration' ||
        lowerKind === 'customer_signup' ||
        lowerText.includes('new customer registered') ||
        lowerText.includes('new customer signed up')
      ) {
        return res.json({
          deduplicated: false,
          targetCount: 0,
          sentCount: 0,
          failedCount: 0,
          deliveryStatus: 'disabled',
        });
      }

      if (kind === 'admin_new_message') {
        const result = await dispatchPushNotification({
          dedupeKey,
          notificationType: 'message',
          targetAdmins: true,
          title,
          body,
          data: {
            actionTarget: 'admin_messages',
            customerId: uid,
          },
        });
        return res.json(result);
      }

      if (kind === 'order_status' || kind === 'rider_delivery_issue') {
        const sqlRider = !callerIsAdmin && hasCustomerEmail(req.user)
          ? await getRiderByEmailAndLinkUid(email, uid).catch(() => null)
          : null;
        let callerIsActiveRider = Boolean(sqlRider && sqlRider.isActive);

        // If rider exists in shared Firestore (e.g. created from another preview host), verify server-side
        // using the caller's own verified Firebase Bearer token against Firestore Security Rules.
        if (!callerIsAdmin && !callerIsActiveRider && hasCustomerEmail(req.user)) {
          const authHeader = req.headers.authorization || '';
          const riderDocId = emailToId(email);
          try {
            const fsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
              firebaseConfig.projectId
            )}/databases/${encodeURIComponent(
              firebaseConfig.firestoreDatabaseId || '(default)'
            )}/documents/riders/${encodeURIComponent(riderDocId)}`;
            const fsRes = await fetch(fsUrl, {
              headers: { Authorization: authHeader },
            });
            if (fsRes.ok) {
              const fsJson = (await fsRes.json()) as {
                fields?: {
                  isActive?: { booleanValue?: boolean };
                  accountStatus?: { stringValue?: string };
                };
              };
              const activeBool = fsJson.fields?.isActive?.booleanValue === true;
              const statusStr = fsJson.fields?.accountStatus?.stringValue;
              callerIsActiveRider = activeBool && (!statusStr || statusStr === 'active');
            }
          } catch {
            // Leave false on error
          }
        }

        if (kind === 'rider_delivery_issue') {
          if (!callerIsAdmin && !callerIsActiveRider) {
            return res.status(403).json({
              error: 'Only authorized active riders can report delivery issues.',
            });
          }
          const result = await dispatchPushNotification({
            dedupeKey,
            notificationType: 'order',
            targetAdmins: true,
            title,
            body,
            data: {
              actionTarget: 'admin_orders',
              relatedOrderId: String(req.body?.orderId ?? ''),
              orderNumber: String(req.body?.orderNumber ?? ''),
            },
          });
          return res.json(result);
        }

        if (!callerIsAdmin && !callerIsActiveRider) {
          return res.status(403).json({
            error: 'Only authorized admins or active riders can dispatch order status alerts.',
          });
        }

        const targetCustomerId = String(req.body?.customerId ?? '');
        const orderId = String(req.body?.orderId ?? '');
        const orderNumber = String(req.body?.orderNumber ?? '');
        const rawStatus = String(req.body?.orderStatus ?? '');
        const canonicalStatus =
          rawStatus === 'rider_assigned' ? 'ready_for_delivery' : rawStatus;

        if (
          !callerIsAdmin &&
          !['ready_for_delivery', 'out_for_delivery', 'delivered'].includes(canonicalStatus)
        ) {
          return res.status(403).json({
            error: 'Riders can only trigger Ready for Pickup, Out for Delivery, or Delivered notifications.',
          });
        }

        const copy = ORDER_PUSH_COPY[canonicalStatus];
        if (!targetCustomerId || !orderId || !copy) {
          return res.status(400).json({ error: 'Valid customerId, orderId, and orderStatus are required.' });
        }

        const safeStageTitle = title && title.length <= 140 ? title : copy.title;
        const safeStageBody = body && body.length <= 600 ? body : copy.body;
        const safeDedupeKey =
          dedupeKey && dedupeKey.startsWith(`ord_${orderId}_`)
            ? dedupeKey
            : `ord_${orderId}_${canonicalStatus}`;

        const result = await dispatchPushNotification({
          dedupeKey: safeDedupeKey,
          notificationType: 'order',
          targetUserIds: [targetCustomerId],
          title: safeStageTitle,
          body: safeStageBody,
          data: {
            actionTarget: 'orders',
            relatedOrderId: orderId,
            orderId,
            orderNumber,
            orderStatus: canonicalStatus,
          },
        });
        return res.json(result);
      }

      if (!callerIsAdmin) {
        return res.status(403).json({ error: 'Only authorized admins can dispatch customer notifications.' });
      }

      if (kind === 'rider_assignment') {
        const targetRiderAuthUid = String(req.body?.riderAuthUid ?? '');
        if (!targetRiderAuthUid) {
          return res.json({ sent: 0, skipped: true });
        }
        const result = await dispatchPushNotification({
          dedupeKey,
          notificationType: 'order',
          targetUserIds: [targetRiderAuthUid],
          title,
          body,
          data: {
            actionTarget: 'rider_orders',
            relatedOrderId: String(req.body?.orderId ?? ''),
            orderNumber: String(req.body?.orderNumber ?? ''),
          },
        });
        return res.json(result);
      }

      if (kind === 'message_reply') {
        const targetCustomerId = String(
          req.body?.customerId ??
            (Array.isArray(req.body?.targetUserIds) ? req.body.targetUserIds[0] : '') ??
            ''
        );
        if (!targetCustomerId) {
          return res.status(400).json({ error: 'Target customerId is required.' });
        }
        const result = await dispatchPushNotification({
          dedupeKey,
          notificationType: 'message',
          targetUserIds: [targetCustomerId],
          title,
          body,
          data: {
            actionTarget: 'messages',
          },
        });
        return res.json(result);
      }

      if (kind === 'promotion') {
        const rawTargetIds = Array.isArray(req.body?.targetCustomerIds)
          ? req.body.targetCustomerIds
          : Array.isArray(req.body?.targetUserIds)
          ? req.body.targetUserIds
          : [];
        const targetCustomerIds = rawTargetIds.map(String).filter(Boolean);
        const targetAudience =
          req.body?.targetAudience === 'selected' ||
          (req.body?.broadcastToAllCustomers === false && targetCustomerIds.length > 0)
            ? 'selected'
            : 'all';
        const result = await dispatchPushNotification({
          dedupeKey,
          notificationType: 'promotion',
          broadcastToAllCustomers: targetAudience === 'all',
          targetUserIds: targetAudience === 'selected' ? targetCustomerIds : undefined,
          title,
          body,
          data: {
            actionTarget: 'promotions',
            relatedPromotionId: String(req.body?.promotionId ?? req.body?.relatedPromotionId ?? ''),
          },
        });
        return res.json(result);
      }

      if (kind === 'announcement') {
        const rawTargetIds = Array.isArray(req.body?.targetCustomerIds)
          ? req.body.targetCustomerIds
          : Array.isArray(req.body?.targetUserIds)
          ? req.body.targetUserIds
          : [];
        const targetCustomerIds = rawTargetIds.map(String).filter(Boolean);
        const targetAudience =
          req.body?.targetAudience === 'selected' ||
          (req.body?.broadcastToAllCustomers === false && targetCustomerIds.length > 0)
            ? 'selected'
            : 'all';
        const result = await dispatchPushNotification({
          dedupeKey,
          notificationType: 'account',
          broadcastToAllCustomers: targetAudience === 'all',
          targetUserIds: targetAudience === 'selected' ? targetCustomerIds : undefined,
          title,
          body,
          data: {
            actionTarget: 'notifications',
          },
        });
        return res.json(result);
      }

      return res.status(400).json({ error: 'Unsupported notification dispatch kind.' });
    } catch (error) {
      handleRouteError(res, error, 'Failed to send push notification.');
    }
  });

  // === Bailen AI Assistant (Authenticated Customer & Seller Support) ===
  app.post('/api/ai/assistant', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const role = req.body?.role === 'seller' ? 'seller' : 'customer';
      const userName =
        typeof req.body?.userName === 'string' && req.body.userName.trim()
          ? req.body.userName.trim()
          : req.user?.name || req.user?.email || 'Bailen User';
      const message = typeof req.body?.message === 'string' ? req.body.message : '';
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const knowledgeArticles = Array.isArray(req.body?.knowledgeArticles)
        ? req.body.knowledgeArticles
        : [];
      const contextSummary =
        typeof req.body?.contextSummary === 'string' ? req.body.contextSummary : '';

      const payload = await generateBailenAiReply({
        uid,
        role,
        userName,
        message,
        history,
        knowledgeArticles,
        contextSummary,
      });

      return res.json(payload);
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          error: error.message,
          rateLimited: error.rateLimited || undefined,
        });
      }
      handleRouteError(res, error, 'Bailen AI Assistant could not process your request.');
    }
  });

  // === Dedicated Rider Portal PWA Manifest ===
  const isRiderRoutePath = (pathname: string) =>
    pathname === '/rider' || pathname.startsWith('/rider/');

  const rewriteHtmlForRiderPortal = (html: string): string => {
    let out = html
      .replace(
        /<title>[\s\S]*?<\/title>/i,
        '<title>Bailen Food Hub Rider Portal</title>'
      )
      .replace(
        /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
        '<meta name="apple-mobile-web-app-title" content="BFH Rider" />'
      )
      .replace(
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
        '<meta property="og:title" content="Bailen Food Hub Rider Portal" />'
      );

    if (/<link\s+[^>]*rel="manifest"[^>]*>/i.test(out)) {
      out = out.replace(
        /<link\s+[^>]*rel="manifest"[^>]*>/i,
        '<link rel="manifest" href="/rider-manifest.webmanifest" />'
      );
    } else {
      out = out.replace(
        '</head>',
        '    <link rel="manifest" href="/rider-manifest.webmanifest" />\n  </head>'
      );
    }
    return out;
  };

  app.get('/rider-manifest.webmanifest', (_req, res) => {
    const manifestPath = IS_PROD
      ? path.resolve(__dirname, 'dist', 'rider-manifest.webmanifest')
      : path.resolve(__dirname, 'public', 'rider-manifest.webmanifest');
    if (fs.existsSync(manifestPath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(manifestPath);
    }
    return res.status(404).json({ error: 'Rider manifest not found.' });
  });

  // === Frontend Vite Middleware (Dev) or Static Assets (Prod) ===
  let useViteDev = !IS_PROD;
  let createViteServerFn: typeof import('vite').createServer | null = null;
  if (useViteDev) {
    try {
      ({ createServer: createViteServerFn } = await import('vite'));
    } catch {
      useViteDev = false;
    }
  }

  if (useViteDev && createViteServerFn) {
    const vite = await createViteServerFn({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // HMR is disabled in preview; replace the WebSocket transport in /@vite/client
    // with a connected no-op transport so neither WebSocket errors nor
    // SendBeforeConnectError (e.g. from vite-plugin-pwa dev SW hooks) can occur,
    // while keeping updateStyle/removeStyle intact for CSS/Tailwind.
    let cachedNoHmrClient: string | null = null;
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        if (!cachedNoHmrClient) {
          const transformed = await vite.transformRequest('/@vite/client');
          if (transformed?.code) {
            cachedNoHmrClient = transformed.code
              .replace(
                /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
                'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
              )
              .replace(
                /setupForwardConsoleHandler\(transport,\s*forwardConsole\);?/g,
                '/* console forwarding disabled */'
              );
          }
        }
        if (cachedNoHmrClient) {
          res.type('application/javascript; charset=utf-8').send(cachedNoHmrClient);
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    });

    // Serve Rider Portal routes with the dedicated Rider PWA manifest on initial HTML load
    app.get(/^\/rider(?:\/.*)?$/, async (req, res, next) => {
      const accept = String(req.headers.accept ?? '');
      if (!accept.includes('text/html') && accept !== '*/*') {
        return next();
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const rawHtml = fs.readFileSync(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        const riderHtml = rewriteHtmlForRiderPortal(transformed);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(riderHtml);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const cachedCustomerHtml = fs.existsSync(distIndexPath)
      ? fs.readFileSync(distIndexPath, 'utf-8')
      : null;
    const cachedRiderHtml = cachedCustomerHtml
      ? rewriteHtmlForRiderPortal(cachedCustomerHtml)
      : null;

    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (isRiderRoutePath(req.path) && cachedRiderHtml) {
        return res
          .status(200)
          .setHeader('Content-Type', 'text/html; charset=utf-8')
          .send(cachedRiderHtml);
      }
      res.sendFile(distIndexPath);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bailen Food Hub server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
