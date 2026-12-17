import 'dotenv/config';
import AdmZip from 'adm-zip';
import crypto from 'crypto';
import express, { type Response } from 'express';
import { getDownloadURL } from 'firebase-admin/storage';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { adminStorage } from './src/lib/firebase-admin.ts';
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
import { syncCustomerOrderToSharedFirestore } from './src/db/firestoreShared.ts';
import { processVerifiedSellerWithdrawalRequest } from './src/db/sellerWithdrawalBackend.ts';
import { calculateRiderDeliveryFeeCommission } from './src/lib/riderCommissionMath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function handleRouteError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof ApiBusinessError) {
    return res.status(error.statusCode).json({ error: error.message });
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
  const email = req.user.email!;
  const ok = await isAdminAccount(req.user.uid, email).catch(() => false);
  if (ok) return true;

  // Fallback check against shared Firestore /admins/{emailId} using the caller's verified token
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const adminDocId = emailToId(email);
      const fsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${encodeURIComponent(
        firebaseConfig.firestoreDatabaseId || '(default)'
      )}/documents/admins/${encodeURIComponent(adminDocId)}`;
      const fsRes = await fetch(fsUrl, {
        headers: { Authorization: authHeader },
      });
      if (fsRes.ok) {
        return true;
      }
    } catch {
      // Ignore network fallback failure
    }
  }

  res.status(403).json({ error: 'Admin access required.' });
  return false;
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

  const uploadsDir = path.resolve(__dirname, 'public', 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use(
    '/uploads',
    express.static(uploadsDir, {
      maxAge: '1h',
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.toLowerCase().endsWith('.apk')) {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    })
  );

  // Ensure dynamic API data is never served stale by browsers or PWA service workers
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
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

  // === Admin Android APK Upload & GitHub Releases / Actions Sync ===

  type AndroidTarget = 'customer' | 'rider' | 'admin';

  const ANDROID_TARGET_PREFIXES: Record<AndroidTarget, string> = {
    customer: 'bailen-food-hub',
    rider: 'bailen-rider',
    admin: 'bailen-admin',
  };

  function isValidAndroidTarget(raw: string): raw is AndroidTarget {
    return raw === 'customer' || raw === 'rider' || raw === 'admin';
  }

  function resolvePublicHttpsOrigin(req: AuthRequest): string {
    const envOrigin = String(process.env.APP_URL || '')
      .trim()
      .replace(/\/+$/, '');
    if (
      envOrigin &&
      envOrigin.startsWith('https://') &&
      !envOrigin.includes('MY_APP_URL')
    ) {
      return envOrigin;
    }
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim();
    const host = forwardedHost || String(req.get('host') || '').trim();
    if (!host) {
      return `https://localhost:${PORT}`;
    }
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    const proto = isLocal ? (protoHeader === 'https' ? 'https' : 'http') : 'https';
    return `${proto}://${host}`;
  }

  function sanitizeApkFileName(rawName: string, target: AndroidTarget): string {
    const base = path.basename(String(rawName || '').trim() || `${ANDROID_TARGET_PREFIXES[target]}.apk`);
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
    const withExt = cleaned.toLowerCase().endsWith('.apk') ? cleaned : `${cleaned}.apk`;
    return `${Date.now()}_${withExt.slice(-110)}`;
  }

  async function publishApkToGithubRelease(params: {
    repo: string;
    token: string;
    target: AndroidTarget;
    originalFileName: string;
    buffer: Buffer;
    sha256: string;
  }): Promise<{
    downloadUrl: string;
    fileName: string;
    sizeBytes: number;
    sha256: string;
    storageProvider: 'github_release';
  }> {
    const { repo, token, target, originalFileName, buffer, sha256 } = params;
    const baseName = path
      .basename(String(originalFileName || '').trim() || `${ANDROID_TARGET_PREFIXES[target]}.apk`)
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalName = baseName.toLowerCase().endsWith('.apk') ? baseName : `${baseName}.apk`;
    const parsedVer = parseApkVersionTuple(finalName, 1);
    const tag = `${target}-v${parsedVer.versionName}`;

    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'BailenFoodHub-AppUpdater',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    // Reuse or create release for tag
    let releaseId: number | null = null;
    const existingRes = await fetch(
      `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
      { headers: ghHeaders }
    );
    if (existingRes.ok) {
      const rel = (await existingRes.json()) as {
        id: number;
        assets?: Array<{ id: number; name?: string }>;
      };
      releaseId = rel.id;
      const dupAsset = (rel.assets || []).find(
        (a) => String(a.name || '').toLowerCase() === finalName.toLowerCase()
      );
      if (dupAsset?.id) {
        await fetch(`https://api.github.com/repos/${repo}/releases/assets/${dupAsset.id}`, {
          method: 'DELETE',
          headers: ghHeaders,
        });
      }
    } else {
      const createRes = await fetch(`https://api.github.com/repos/${repo}/releases`, {
        method: 'POST',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tag_name: tag,
          name: `Bailen Food Hub (${target}) v${parsedVer.versionName}`,
          body: `Uploaded via Bailen Food Hub Admin Dashboard (SHA-256: ${sha256}).`,
          draft: false,
          prerelease: false,
        }),
      });
      if (!createRes.ok) {
        throw new ApiBusinessError(
          createRes.status === 401 || createRes.status === 403 ? 403 : 502,
          `Unable to create GitHub Release "${tag}" (HTTP ${createRes.status}). Verify your GitHub Token has Contents write access.`
        );
      }
      const created = (await createRes.json()) as { id: number };
      releaseId = created.id;
    }

    const uploadRes = await fetch(
      `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(
        finalName
      )}`,
      {
        method: 'POST',
        headers: {
          ...ghHeaders,
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Length': String(buffer.byteLength),
        },
        body: new Uint8Array(buffer),
      }
    );
    if (!uploadRes.ok) {
      throw new ApiBusinessError(
        502,
        `GitHub Release asset upload failed (HTTP ${uploadRes.status}).`
      );
    }
    const uploadedAsset = (await uploadRes.json()) as { browser_download_url?: string };
    if (!uploadedAsset.browser_download_url) {
      throw new ApiBusinessError(502, 'GitHub Release upload did not return a download URL.');
    }

    return {
      downloadUrl: uploadedAsset.browser_download_url,
      fileName: finalName,
      sizeBytes: buffer.byteLength,
      sha256,
      storageProvider: 'github_release',
    };
  }

  async function storeApkBuffer(params: {
    req: AuthRequest;
    target: AndroidTarget;
    originalFileName: string;
    buffer: Buffer;
    githubRepo?: string;
    githubToken?: string;
  }): Promise<{
    downloadUrl: string;
    fileName: string;
    sizeBytes: number;
    sha256: string;
    storageProvider: 'firebase_storage' | 'server_uploads' | 'github_release';
  }> {
    const { req, target, originalFileName, buffer, githubRepo, githubToken } = params;
    const maxApkBytes = 150 * 1024 * 1024;
    if (!Buffer.isBuffer(buffer) || buffer.byteLength < 1024 || buffer.byteLength > maxApkBytes) {
      throw new ApiBusinessError(400, 'APK file size must be between 1 KB and 150 MB.');
    }

    // Android APKs are ZIP archives starting with PK\x03\x04
    const hasZipMagic =
      buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
    if (!hasZipMagic) {
      throw new ApiBusinessError(
        400,
        'The uploaded file is not a valid Android .apk package.'
      );
    }

    const finalName = sanitizeApkFileName(originalFileName, target);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    // Primary: Upload via Firebase Admin Storage (bypasses browser CORS and un-deployed client storage.rules)
    if (firebaseConfig.storageBucket) {
      try {
        const objectPath = `apk_releases/${target}/${finalName}`;
        const bucket = adminStorage.bucket(firebaseConfig.storageBucket);
        const fileRef = bucket.file(objectPath);
        const downloadToken = crypto.randomUUID();

        await fileRef.save(buffer, {
          resumable: false,
          contentType: 'application/vnd.android.package-archive',
          metadata: {
            cacheControl: 'public,max-age=3600',
            metadata: {
              firebaseStorageDownloadTokens: downloadToken,
            },
          },
        });

        let downloadUrl = '';
        try {
          downloadUrl = await getDownloadURL(fileRef);
        } catch {
          downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
            bucket.name
          )}/o/${encodeURIComponent(objectPath)}?alt=media&token=${downloadToken}`;
        }

        return {
          downloadUrl,
          fileName: finalName,
          sizeBytes: buffer.byteLength,
          sha256,
          storageProvider: 'firebase_storage',
        };
      } catch (storageErr) {
        console.warn(
          'Firebase Admin Storage APK upload unavailable:',
          storageErr instanceof Error ? storageErr.message : storageErr
        );
      }
    }

    // Secondary: If Firebase Storage isn't provisioned yet and GitHub Repo + Token are supplied,
    // publish the APK directly as a public GitHub Release asset.
    const cleanRepo = githubRepo ? sanitizeStrictGithubRepo(githubRepo) : null;
    const effectiveToken = String(githubToken || process.env.GITHUB_TOKEN || '').trim();
    if (cleanRepo && effectiveToken) {
      return await publishApkToGithubRelease({
        repo: cleanRepo,
        token: effectiveToken,
        target,
        originalFileName,
        buffer,
        sha256,
      });
    }

    // Tertiary Fallback: Only serve from /uploads/apk/ if the host is publicly accessible without
    // AI Studio's __cookie_check.html login gate (ais-dev-* / ais-pre-* break Android downloads).
    const publicOrigin = resolvePublicHttpsOrigin(req);
    const isAiStudioGatedPreview = /^https?:\/\/ais-(dev|pre)-[^/]+\.run\.app$/i.test(publicOrigin);
    if (isAiStudioGatedPreview) {
      throw new ApiBusinessError(
        422,
        'Firebase Storage is not enabled on this project yet, and AI Studio preview URLs require Google sign-in cookies (which causes SHA-256 verification failures on phones). Use "Sync from GitHub Releases" instead (recommended), or paste a GitHub Token to upload your APK straight to a GitHub Release.'
      );
    }

    const targetApkDir = path.resolve(uploadsDir, 'apk', target);
    if (!targetApkDir.startsWith(uploadsDir + path.sep)) {
      throw new ApiBusinessError(400, 'Invalid APK storage directory.');
    }
    await fs.promises.mkdir(targetApkDir, { recursive: true });
    const resolvedPath = path.resolve(targetApkDir, finalName);
    if (!resolvedPath.startsWith(targetApkDir + path.sep)) {
      throw new ApiBusinessError(400, 'Invalid APK upload path.');
    }

    await fs.promises.writeFile(resolvedPath, buffer);
    return {
      downloadUrl: `${publicOrigin}/uploads/apk/${target}/${encodeURIComponent(finalName)}`,
      fileName: finalName,
      sizeBytes: buffer.byteLength,
      sha256,
      storageProvider: 'server_uploads',
    };
  }

  function sanitizeStrictGithubRepo(raw: string): string | null {
    let cleaned = String(raw || '').trim();
    if (!cleaned) return null;
    cleaned = cleaned
      .replace(/^git@github\.com:/i, '')
      .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
      .replace(/^github\.com\//i, '')
      .split(/[?#]/)[0]
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');

    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repoName = parts[1];
    const segmentOk = /^[A-Za-z0-9_.-]{1,100}$/;
    if (
      !segmentOk.test(owner) ||
      !segmentOk.test(repoName) ||
      owner === '.' ||
      owner === '..' ||
      repoName === '.' ||
      repoName === '..'
    ) {
      return null;
    }
    return `${owner}/${repoName}`;
  }

  function parseApkVersionTuple(
    text: string,
    fallbackCode = 1
  ): { versionCode: number; versionName: string } {
    const match = String(text || '').match(/v?(\d+)\.(\d+)\.(\d+)/i);
    if (match) {
      const code = Math.max(1, Number.parseInt(match[3], 10));
      return {
        versionCode: code,
        versionName: `${match[1]}.${match[2]}.${match[3]}`,
      };
    }
    const safeFallback = Math.max(1, Math.round(fallbackCode || 1));
    return {
      versionCode: safeFallback,
      versionName: `1.0.${safeFallback}`,
    };
  }

  function isAllowedGithubDownloadHost(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return (
      h === 'github.com' ||
      h === 'api.github.com' ||
      h.endsWith('.github.com') ||
      h.endsWith('.githubusercontent.com') ||
      h.endsWith('.blob.core.windows.net')
    );
  }

  async function fetchGithubBinaryWithSafeRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    maxBytes = 160 * 1024 * 1024
  ): Promise<Buffer> {
    let currentUrl = initialUrl;
    let sendAuthHeaders = true;

    for (let hop = 0; hop < 4; hop++) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:' || !isAllowedGithubDownloadHost(parsed.hostname)) {
        throw new ApiBusinessError(400, 'Blocked unexpected GitHub download redirect host.');
      }

      const reqHeaders: Record<string, string> = sendAuthHeaders
        ? headers
        : { 'User-Agent': 'BailenFoodHub-AppUpdater' };

      const resp = await fetch(currentUrl, {
        headers: reqHeaders,
        redirect: 'manual',
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          throw new ApiBusinessError(502, 'GitHub download redirect missing Location header.');
        }
        currentUrl = new URL(location, currentUrl).toString();
        sendAuthHeaders = false; // Do not send GitHub Bearer token to presigned S3/Azure CDN URLs
        continue;
      }

      if (!resp.ok) {
        throw new ApiBusinessError(
          resp.status === 401 || resp.status === 403 ? 403 : 502,
          `GitHub file download failed with HTTP ${resp.status}.`
        );
      }

      const contentLen = Number(resp.headers.get('content-length') || 0);
      if (contentLen > maxBytes) {
        throw new ApiBusinessError(400, 'GitHub APK archive exceeds the 160 MB safety limit.');
      }

      const arrayBuf = await resp.arrayBuffer();
      if (arrayBuf.byteLength > maxBytes) {
        throw new ApiBusinessError(400, 'GitHub APK archive exceeds the 160 MB safety limit.');
      }
      return Buffer.from(arrayBuf);
    }

    throw new ApiBusinessError(502, 'Too many redirects while downloading APK from GitHub.');
  }

  interface GithubReleaseApiAsset {
    name?: string;
    url?: string;
    browser_download_url?: string;
    size?: number;
    digest?: string | null;
  }

  interface GithubReleaseApiItem {
    tag_name?: string;
    name?: string;
    draft?: boolean;
    prerelease?: boolean;
    body?: string;
    published_at?: string;
    assets?: GithubReleaseApiAsset[];
  }

  function matchReleaseAssetForTarget(
    target: AndroidTarget,
    rel: GithubReleaseApiItem
  ): GithubReleaseApiAsset | undefined {
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const apkAssets = assets.filter((a) => String(a.name || '').toLowerCase().endsWith('.apk'));
    if (!apkAssets.length) return undefined;

    const prefix = ANDROID_TARGET_PREFIXES[target];
    const exactPrefix = apkAssets.find((a) =>
      String(a.name || '').toLowerCase().startsWith(prefix)
    );
    if (exactPrefix) return exactPrefix;

    const targetKeyword = apkAssets.find((a) =>
      String(a.name || '').toLowerCase().includes(target)
    );
    if (targetKeyword) return targetKeyword;

    const relHint = `${rel.tag_name || ''} ${rel.name || ''}`.toLowerCase();
    if (target === 'rider' && relHint.includes('rider')) return apkAssets[0];
    if (target === 'admin' && relHint.includes('admin')) return apkAssets[0];
    if (
      target === 'customer' &&
      !relHint.includes('rider') &&
      !relHint.includes('admin')
    ) {
      return apkAssets.find((a) => {
        const lower = String(a.name || '').toLowerCase();
        return !lower.includes('rider') && !lower.includes('admin');
      });
    }
    return undefined;
  }

  function matchArtifactNameForTarget(target: AndroidTarget, artifactName: string): boolean {
    const lower = artifactName.toLowerCase();
    if (target === 'rider') {
      return lower.includes('rider');
    }
    if (target === 'admin') {
      return lower.includes('admin');
    }
    return (
      (lower.includes('customer') || lower.includes('food-hub') || lower.includes('apk')) &&
      !lower.includes('rider') &&
      !lower.includes('admin')
    );
  }

  const rawApkUploadMiddleware = express.raw({
    limit: '155mb',
    type: () => true,
  });

  app.post(
    '/api/admin/android/upload-apk',
    requireAuth,
    async (req: AuthRequest, res, next) => {
      try {
        if (!(await ensureAdmin(req, res))) return;
        next();
      } catch (err) {
        handleRouteError(res, err, 'Failed to verify admin permissions.');
      }
    },
    (req, res, next) => {
      rawApkUploadMiddleware(req, res, (err) => {
        if (err) {
          const status = (err as { status?: number })?.status === 413 ? 413 : 400;
          return res.status(status).json({
            error:
              status === 413
                ? 'APK file exceeds the 150 MB upload limit.'
                : err.message || 'Invalid APK upload payload.',
          });
        }
        next();
      });
    },
    async (req: AuthRequest, res) => {
      try {
        const targetRaw = String(req.headers['x-apk-target'] || '')
          .trim()
          .toLowerCase();
        if (!isValidAndroidTarget(targetRaw)) {
          return res.status(400).json({ error: 'Invalid Android target. Expected customer, rider, or admin.' });
        }
        const rawFileName = String(req.headers['x-apk-filename'] || '');
        const rawGithubRepo = String(req.headers['x-github-repo'] || '').trim();
        const rawGithubToken = String(req.headers['x-github-token'] || '').trim();
        const buffer = req.body as Buffer;
        const stored = await storeApkBuffer({
          req,
          target: targetRaw,
          originalFileName: rawFileName,
          buffer,
          githubRepo: rawGithubRepo || undefined,
          githubToken: rawGithubToken || undefined,
        });
        return res.status(201).json(stored);
      } catch (error) {
        handleRouteError(res, error, 'Failed to upload Android APK.');
      }
    }
  );

  app.post('/api/admin/android/github-sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!(await ensureAdmin(req, res))) return;

      const targetRaw = String(req.body?.target || '')
        .trim()
        .toLowerCase();
      if (!isValidAndroidTarget(targetRaw)) {
        return res.status(400).json({ error: 'Invalid Android app target.' });
      }

      const repo = sanitizeStrictGithubRepo(String(req.body?.repo || ''));
      if (!repo) {
        return res.status(400).json({
          error: 'Enter a valid GitHub repository (owner/repo or https://github.com/owner/repo).',
        });
      }

      const userToken = String(req.body?.githubToken || '').trim();
      const envToken = String(process.env.GITHUB_TOKEN || '').trim();
      const ghToken = userToken || envToken;

      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'BailenFoodHub-AppUpdater',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (ghToken) {
        ghHeaders.Authorization = `Bearer ${ghToken}`;
      }

      // 1. Check repository accessibility & privacy status
      const repoRes = await fetch(`https://api.github.com/repos/${repo}`, {
        headers: ghHeaders,
      });
      if (repoRes.status === 404) {
        return res.status(404).json({
          error: ghToken
            ? `GitHub repository "${repo}" was not found or your token lacks Contents/Actions read permission.`
            : `GitHub repository "${repo}" was not found or is private. If your repository is private, paste a GitHub Personal Access Token above and try again.`,
        });
      }
      if (repoRes.status === 401) {
        return res.status(401).json({
          error: 'GitHub rejected the Personal Access Token (401 Unauthorized). Please verify your token.',
        });
      }
      if (repoRes.status === 403) {
        const remaining = repoRes.headers.get('x-ratelimit-remaining');
        return res.status(403).json({
          error:
            remaining === '0'
              ? 'GitHub API rate limit reached on this server. Paste a GitHub Personal Access Token above to continue syncing immediately.'
              : 'GitHub access denied (403). Ensure your token has Contents and Actions read permissions.',
        });
      }

      let isPrivateRepo = false;
      if (repoRes.ok) {
        const repoJson = (await repoRes.json().catch(() => null)) as { private?: boolean } | null;
        isPrivateRepo = Boolean(repoJson?.private);
      }

      // 2. Check GitHub Releases first
      const releasesRes = await fetch(
        `https://api.github.com/repos/${repo}/releases?per_page=25`,
        { headers: ghHeaders }
      );
      if (releasesRes.ok) {
        const releases = (await releasesRes.json().catch(() => [])) as GithubReleaseApiItem[];
        if (Array.isArray(releases)) {
          for (const rel of releases) {
            if (!rel || rel.draft) continue;
            const matchedAsset = matchReleaseAssetForTarget(targetRaw, rel);
            if (!matchedAsset || !matchedAsset.browser_download_url) continue;

            const assetName = String(matchedAsset.name || '');
            const tagName = String(rel.tag_name || '');
            const parsedVer = parseApkVersionTuple(
              assetName.match(/\d+\.\d+\.\d+/) ? assetName : tagName,
              1
            );
            const rawDigest = String(matchedAsset.digest || '').trim();
            let apkSha256 = rawDigest.toLowerCase().startsWith('sha256:')
              ? rawDigest.slice(7).trim().toLowerCase()
              : '';
            let apkUrl = String(matchedAsset.browser_download_url);
            let apkFileName = assetName;
            let apkSizeBytes = Math.max(0, Math.round(Number(matchedAsset.size || 0)));
            let storageProvider: 'github_release' | 'firebase_storage' | 'server_uploads' =
              'github_release';

            // Private repository release URLs cannot be downloaded directly by user phones;
            // mirror the release APK to Firebase Storage / server uploads so updates work seamlessly.
            if (isPrivateRepo && matchedAsset.url && ghToken) {
              const assetBuffer = await fetchGithubBinaryWithSafeRedirects(matchedAsset.url, {
                ...ghHeaders,
                Accept: 'application/octet-stream',
              });
              const stored = await storeApkBuffer({
                req,
                target: targetRaw,
                originalFileName: assetName,
                buffer: assetBuffer,
              });
              apkUrl = stored.downloadUrl;
              apkFileName = stored.fileName;
              apkSizeBytes = stored.sizeBytes;
              apkSha256 = stored.sha256;
              storageProvider = stored.storageProvider;
            }

            return res.json({
              tagName: tagName || `${targetRaw}-v${parsedVer.versionName}`,
              versionCode: parsedVer.versionCode,
              versionName: parsedVer.versionName,
              apkUrl,
              apkFileName,
              apkSizeBytes,
              apkSha256,
              releaseNotes: String(rel.body || '').trim().slice(0, 1500),
              publishedAtMs: rel.published_at ? Date.parse(rel.published_at) || Date.now() : Date.now(),
              source: 'github_release',
              storageProvider,
            });
          }
        }
      }

      // 3. Fallback: Check recent successful GitHub Actions workflow artifacts
      const runsRes = await fetch(
        `https://api.github.com/repos/${repo}/actions/runs?status=success&per_page=20`,
        { headers: ghHeaders }
      );
      if (runsRes.ok) {
        const runsJson = (await runsRes.json().catch(() => null)) as {
          workflow_runs?: Array<{
            id: number;
            run_number?: number;
            name?: string;
            created_at?: string;
            head_commit?: { message?: string };
          }>;
        } | null;
        const runs = Array.isArray(runsJson?.workflow_runs) ? runsJson!.workflow_runs : [];

        for (const run of runs.slice(0, 8)) {
          const artifactsRes = await fetch(
            `https://api.github.com/repos/${repo}/actions/runs/${run.id}/artifacts`,
            { headers: ghHeaders }
          );
          if (!artifactsRes.ok) continue;

          const artifactsJson = (await artifactsRes.json().catch(() => null)) as {
            artifacts?: Array<{
              id: number;
              name?: string;
              expired?: boolean;
              size_in_bytes?: number;
              archive_download_url?: string;
            }>;
          } | null;

          const matchedArtifact = (artifactsJson?.artifacts || []).find(
            (art) =>
              !art.expired &&
              art.archive_download_url &&
              matchArtifactNameForTarget(targetRaw, String(art.name || ''))
          );
          if (!matchedArtifact || !matchedArtifact.archive_download_url) continue;

          if (!ghToken) {
            return res.status(422).json({
              error: `Found "${matchedArtifact.name}" in GitHub Actions (Build #${
                run.run_number || run.id
              }), but no GitHub Release exists yet. Paste a GitHub Personal Access Token (with Actions read permission) above to import it automatically, or re-run your GitHub workflow to publish a Release.`,
            });
          }

          // Download artifact ZIP, extract the .apk, and host it on Firebase Storage / Server
          const zipBuffer = await fetchGithubBinaryWithSafeRedirects(
            matchedArtifact.archive_download_url,
            ghHeaders
          );
          const zip = new AdmZip(zipBuffer);
          const apkEntries = zip
            .getEntries()
            .filter((entry) => !entry.isDirectory && entry.entryName.toLowerCase().endsWith('.apk'));

          if (!apkEntries.length) {
            continue;
          }

          const preferredEntry =
            apkEntries.find((e) =>
              e.entryName.toLowerCase().includes(ANDROID_TARGET_PREFIXES[targetRaw])
            ) || apkEntries[0];

          if (preferredEntry.header.size > 150 * 1024 * 1024) {
            throw new ApiBusinessError(400, 'Extracted APK exceeds the 150 MB limit.');
          }
          const apkBuffer = preferredEntry.getData();
          const entryBaseName = path.basename(preferredEntry.entryName);
          const stored = await storeApkBuffer({
            req,
            target: targetRaw,
            originalFileName: entryBaseName,
            buffer: apkBuffer,
          });

          const parsedVer = parseApkVersionTuple(
            entryBaseName,
            Number(run.run_number || 1)
          );
          const commitSubject = String(run.head_commit?.message || '').split('\n')[0].trim();

          return res.json({
            tagName: `${targetRaw}-v${parsedVer.versionName}`,
            versionCode: parsedVer.versionCode,
            versionName: parsedVer.versionName,
            apkUrl: stored.downloadUrl,
            apkFileName: stored.fileName,
            apkSizeBytes: stored.sizeBytes,
            apkSha256: stored.sha256,
            releaseNotes:
              commitSubject ||
              `Imported from GitHub Actions build #${parsedVer.versionCode}. Existing data, settings, and login sessions remain intact.`,
            publishedAtMs: run.created_at ? Date.parse(run.created_at) || Date.now() : Date.now(),
            source: 'github_actions_artifact',
            storageProvider: stored.storageProvider,
          });
        }
      }

      return res.status(404).json({
        error: `No ${targetRaw} .apk found in GitHub Releases or recent Actions artifacts for "${repo}". Run the ${
          targetRaw === 'customer'
            ? 'build-android-apk.yml'
            : targetRaw === 'rider'
            ? 'build-rider-apk.yml'
            : 'build-admin-apk.yml'
        } workflow first.`,
      });
    } catch (error) {
      handleRouteError(res, error, 'Failed to sync Android release from GitHub.');
    }
  });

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

        if (!callerIsAdmin && !['out_for_delivery', 'delivered'].includes(canonicalStatus)) {
          return res.status(403).json({
            error: 'Riders can only trigger Out for Delivery or Delivered notifications.',
          });
        }

        const copy = ORDER_PUSH_COPY[canonicalStatus];
        if (!targetCustomerId || !orderId || !copy) {
          return res.status(400).json({ error: 'Valid customerId, orderId, and orderStatus are required.' });
        }

        const result = await dispatchPushNotification({
          dedupeKey: `ord_${orderId}_${canonicalStatus}`,
          notificationType: 'order',
          targetUserIds: [targetCustomerId],
          title: copy.title,
          body: copy.body,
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
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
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
