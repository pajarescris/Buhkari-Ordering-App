import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import { formatCompleteDeliveryAddress } from './bailen';
import { getTimestampMs, sanitizeStr } from './catalog';
import { groupSelectedOptionsForDisplay } from './customization';
import { formatCoordinates, getOrderCoordinates } from './maps';
import { normalizeOrderStatus } from './ordersSync';
import type {
  CustomizationGroupCategory,
  Order,
  OrderLineItem,
  OrderReceipt,
  SelectedCustomizationOptionSnapshot,
} from '../types';

let receiptIssuanceQueue: Promise<unknown> = Promise.resolve();

function enqueueReceiptOperation<T>(task: () => Promise<T>): Promise<T> {
  const next = receiptIssuanceQueue.then(task, task);
  receiptIssuanceQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export const RECEIPT_BUSINESS_INFO = {
  name: 'Bailen Food Hub',
  tagline: 'Order • Enjoy • Be Happy',
  location: 'General Emilio Aguinaldo (Bailen), Cavite',
  facebookPage: 'Facebook: Bailen Food Hub',
  supportNote: 'Message us anytime via the Bailen Food Hub App',
  footerPrimary: 'Thank you for ordering at Bailen Food Hub!',
  footerSecondary: 'We appreciate your support. Enjoy your meal!',
} as const;

export interface ReceiptFinancialBreakdown {
  itemsBaseSubtotal: number;
  addOnCharges: number;
  subtotal: number;
  deliveryFee: number;
  discountAmount: number;
  otherCharges: number;
  totalAmount: number;
}

export interface CategorizedReceiptItemDetails {
  rice: SelectedCustomizationOptionSnapshot[];
  drinks: SelectedCustomizationOptionSnapshot[];
  sauce: SelectedCustomizationOptionSnapshot[];
  utensils: SelectedCustomizationOptionSnapshot[];
  addons: SelectedCustomizationOptionSnapshot[];
  legacyAddOns: string[];
  groupedAll: Array<{
    groupName: string;
    categoryType: CustomizationGroupCategory;
    items: SelectedCustomizationOptionSnapshot[];
  }>;
  specialInstructions: string;
  baseUnitPrice: number;
  addOnUnitTotal: number;
  effectiveUnitPrice: number;
  lineTotal: number;
}

export function formatReceiptNumber(sequenceNumber: number): string {
  const safeSeq = Math.max(1, Math.floor(Number(sequenceNumber) || 1));
  return `BH-RCP-${String(safeSeq).padStart(6, '0')}`;
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

export function extractLineItemDetails(item: OrderLineItem): CategorizedReceiptItemDetails {
  const effectiveUnitPrice = roundMoney(
    typeof item.customizedUnitPrice === 'number' && item.customizedUnitPrice > 0
      ? item.customizedUnitPrice
      : Number(item.unitPrice || 0)
  );
  const selectedOptions = Array.isArray(item.selectedOptions) ? item.selectedOptions : [];
  const optionsAddOnSum = roundMoney(
    selectedOptions.reduce((sum, opt) => sum + Number(opt.totalPrice || 0), 0)
  );

  const addOnUnitTotal = roundMoney(
    typeof item.addOnTotal === 'number' && item.addOnTotal >= 0
      ? item.addOnTotal
      : typeof item.basePrice === 'number' && item.basePrice >= 0
        ? Math.max(0, effectiveUnitPrice - item.basePrice)
        : optionsAddOnSum
  );

  const baseUnitPrice = roundMoney(
    typeof item.basePrice === 'number' && item.basePrice >= 0
      ? item.basePrice
      : Math.max(0, effectiveUnitPrice - addOnUnitTotal)
  );

  const lineTotal = roundMoney(
    typeof item.lineTotal === 'number' && item.lineTotal >= 0
      ? item.lineTotal
      : effectiveUnitPrice * Math.max(1, Number(item.quantity || 1))
  );

  const rice: SelectedCustomizationOptionSnapshot[] = [];
  const drinks: SelectedCustomizationOptionSnapshot[] = [];
  const sauce: SelectedCustomizationOptionSnapshot[] = [];
  const utensils: SelectedCustomizationOptionSnapshot[] = [];
  const addons: SelectedCustomizationOptionSnapshot[] = [];

  for (const opt of selectedOptions) {
    switch (opt.categoryType) {
      case 'rice':
        rice.push(opt);
        break;
      case 'drinks':
        drinks.push(opt);
        break;
      case 'sauce':
        sauce.push(opt);
        break;
      case 'utensils':
        utensils.push(opt);
        break;
      default:
        addons.push(opt);
        break;
    }
  }

  const legacyAddOns =
    selectedOptions.length === 0 && Array.isArray(item.addOns)
      ? item.addOns.map((a) => String(a || '').trim()).filter(Boolean)
      : [];

  return {
    rice,
    drinks,
    sauce,
    utensils,
    addons,
    legacyAddOns,
    groupedAll: groupSelectedOptionsForDisplay(selectedOptions),
    specialInstructions: String(item.specialInstructions || '').trim(),
    baseUnitPrice,
    addOnUnitTotal,
    effectiveUnitPrice,
    lineTotal,
  };
}

/**
 * Computes an exact, auditable financial breakdown strictly synchronized with the
 * authoritative Firebase order totals (`subtotal`, `deliveryFee`, `totalAmount`).
 */
export function computeReceiptFinancials(order: Order): ReceiptFinancialBreakdown {
  const items = Array.isArray(order.items) ? order.items : [];
  let rawAddOnCharges = 0;

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity || 1));
    const details = extractLineItemDetails(item);
    rawAddOnCharges += details.addOnUnitTotal * qty;
  }

  const subtotal = roundMoney(Math.max(0, Number(order.subtotal || 0)));
  const addOnCharges = roundMoney(Math.min(subtotal, Math.max(0, rawAddOnCharges)));
  const itemsBaseSubtotal = roundMoney(Math.max(0, subtotal - addOnCharges));
  const deliveryFee = roundMoney(Math.max(0, Number(order.deliveryFee || 0)));
  const totalAmount = roundMoney(Math.max(0, Number(order.totalAmount || 0)));

  const expectedBeforeAdjustments = roundMoney(subtotal + deliveryFee);
  const delta = roundMoney(totalAmount - expectedBeforeAdjustments);
  const discountAmount = delta < -0.005 ? roundMoney(Math.abs(delta)) : 0;
  const otherCharges = delta > 0.005 ? roundMoney(delta) : 0;

  return {
    itemsBaseSubtotal,
    addOnCharges,
    subtotal,
    deliveryFee,
    discountAmount,
    otherCharges,
    totalAmount,
  };
}

export function getReceiptCustomerName(order: Order): string {
  return (
    sanitizeStr(order.customerName || '', 100) ||
    sanitizeStr(order.deliveryAddress?.fullName || '', 100) ||
    sanitizeStr(order.customerEmail || '', 100) ||
    'Customer'
  );
}

export function getReceiptCustomerPhone(order: Order): string {
  return (
    sanitizeStr(order.customerPhone || '', 30) ||
    sanitizeStr(order.deliveryAddress?.mobileNumber || '', 30) ||
    ''
  );
}

export function getReceiptAddressSummary(order: Order): string {
  if (!order.deliveryAddress) return sanitizeStr(order.barangay || '', 320);
  return sanitizeStr(formatCompleteDeliveryAddress(order.deliveryAddress), 320);
}

export function getReceiptDeliveryLocationText(order: Order): string {
  const coords = getOrderCoordinates(order);
  const mapAddress = sanitizeStr(order.mapAddress || order.deliveryAddress?.mapAddress || '', 220);
  if (mapAddress && coords) {
    return sanitizeStr(`${mapAddress} (${formatCoordinates(coords.lat, coords.lng)})`, 320);
  }
  if (mapAddress) return mapAddress;
  if (coords) return `GPS: ${formatCoordinates(coords.lat, coords.lng)}`;
  return '';
}

export function formatReceiptPaymentMethod(method: Order['paymentMethod']): string {
  return method === 'COD' ? 'Cash on Delivery (COD)' : String(method || 'COD');
}

export function formatReceiptPaymentStatus(status: Order['paymentStatus']): string {
  return status === 'collected' ? 'Paid (COD Collected)' : 'Pending Collection (COD)';
}

/**
 * Guarantees ONE permanent, globally unique receipt number (`BH-RCP-000001`, ...)
 * per Firebase order using an atomic Firestore transaction against
 * `/receipt_counters/orders` and `/receipts/{orderId}`.
 *
 * Opening or reprinting the same order NEVER allocates a new receipt number.
 */
export async function ensureOrderReceipt(order: Order): Promise<OrderReceipt> {
  const orderId = sanitizeStr(order.id || order.orderId || '', 128);
  if (!orderId) {
    throw new Error('Cannot issue a receipt for an order without a valid order ID.');
  }

  const adminUid = auth.currentUser?.uid || '';
  if (!adminUid) {
    throw new Error('Admin authentication is required to issue or view receipts.');
  }

  const receiptRef = doc(db, 'receipts', orderId);
  const counterRef = doc(db, 'receipt_counters', 'orders');
  const financials = computeReceiptFinancials(order);
  const customerName = getReceiptCustomerName(order);
  const customerPhone = getReceiptCustomerPhone(order);
  const deliveryAddressSummary = getReceiptAddressSummary(order);
  const deliveryLocationText = getReceiptDeliveryLocationText(order);
  const rawCreatedMs = getTimestampMs(order.createdAt);
  const orderCreatedAtMs =
    Number.isFinite(rawCreatedMs) && rawCreatedMs > 0 ? Math.floor(rawCreatedMs) : Date.now();
  const safePaymentStatus: Order['paymentStatus'] =
    order.paymentStatus === 'collected' ? 'collected' : 'pending_collection';
  const safeOrderStatus: Order['status'] = normalizeOrderStatus(order.status);
  const safeOrderNumber = sanitizeStr(order.orderNumber || orderId, 40) || orderId.slice(0, 40);

  // Fast-path: if the permanent receipt already exists and statuses match, avoid opening a transaction.
  try {
    const preSnap = await getDoc(receiptRef);
    if (preSnap.exists()) {
      const existing = preSnap.data() as OrderReceipt;
      if (
        existing.paymentStatus === safePaymentStatus &&
        existing.orderStatus === safeOrderStatus
      ) {
        return existing;
      }
      await assertOfficialLaunchModeClient('Updating transaction receipts');
      await updateDoc(receiptRef, {
        paymentStatus: safePaymentStatus,
        orderStatus: safeOrderStatus,
        updatedAt: serverTimestamp(),
      });
      return {
        ...existing,
        paymentStatus: safePaymentStatus,
        orderStatus: safeOrderStatus,
      };
    }
  } catch (preErr) {
    if (preErr instanceof Error && preErr.message.includes('Coming Soon')) {
      throw preErr;
    }
    // Fall through to serialized transaction handler so permission/network errors are reported consistently.
    console.warn('Receipt pre-check note:', preErr);
  }

  await assertOfficialLaunchModeClient('Issuing new transaction receipts');

  return enqueueReceiptOperation(async () => {
    const maxAttempts = 3;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const result = await runTransaction(db, async (tx) => {
          const existingSnap = await tx.get(receiptRef);
          if (existingSnap.exists()) {
            const existing = existingSnap.data() as OrderReceipt;
            if (
              existing.paymentStatus !== safePaymentStatus ||
              existing.orderStatus !== safeOrderStatus
            ) {
              tx.update(receiptRef, {
                paymentStatus: safePaymentStatus,
                orderStatus: safeOrderStatus,
                updatedAt: serverTimestamp(),
              });
              return {
                ...existing,
                paymentStatus: safePaymentStatus,
                orderStatus: safeOrderStatus,
              };
            }
            return existing;
          }

          const counterSnap = await tx.get(counterRef);
          const currentSeq = counterSnap.exists()
            ? Number((counterSnap.data() as { lastSequence?: number }).lastSequence || 0)
            : 0;
          const nextSeq = Math.max(1, Math.floor(currentSeq) + 1);
          const receiptNumber = formatReceiptNumber(nextSeq);

          if (counterSnap.exists()) {
            tx.update(counterRef, {
              lastSequence: nextSeq,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(counterRef, {
              counterId: 'orders',
              lastSequence: nextSeq,
              updatedAt: serverTimestamp(),
            });
          }

          const nowMs = Date.now();
          const newReceiptPayload = {
            receiptId: orderId,
            orderId,
            receiptNumber,
            sequenceNumber: nextSeq,
            orderNumber: safeOrderNumber,
            customerId: sanitizeStr(order.customerId || '', 128),
            customerName,
            customerPhone,
            customerEmail: sanitizeStr(order.customerEmail || '', 160),
            deliveryAddressSummary,
            deliveryLocationText,
            paymentMethod: 'COD' as const,
            paymentStatus: safePaymentStatus,
            orderStatus: safeOrderStatus,
            subtotal: financials.subtotal,
            addOnCharges: financials.addOnCharges,
            deliveryFee: financials.deliveryFee,
            discountAmount: financials.discountAmount,
            otherCharges: financials.otherCharges,
            totalAmount: financials.totalAmount,
            orderCreatedAtMs,
            printCount: 0,
            lastPrintedAtMs: 0,
            issuedByAdminUid: adminUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          tx.set(receiptRef, newReceiptPayload);

          return {
            ...newReceiptPayload,
            createdAt: nowMs,
            updatedAt: nowMs,
          } satisfies OrderReceipt;
        });

        return result;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        const isRetryableContention =
          msg.includes('aborted') ||
          msg.includes('failed-precondition') ||
          msg.includes('transaction');
        if (attempt < maxAttempts && isRetryableContention) {
          await new Promise((resolve) => window.setTimeout(resolve, 120 * attempt));
          continue;
        }
        break;
      }
    }

    handleFirestoreError(lastError, OperationType.WRITE, `receipts/${orderId}`);
    throw lastError;
  });
}

export async function recordReceiptPrint(
  receipt: OrderReceipt,
  order: Order
): Promise<void> {
  if (!receipt.receiptId) return;
  try {
    await updateDoc(doc(db, 'receipts', receipt.receiptId), {
      paymentStatus: order.paymentStatus,
      orderStatus: order.status,
      printCount: Math.max(0, Number(receipt.printCount || 0)) + 1,
      lastPrintedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Receipt print audit update note:', err);
  }
}

export function subscribeToOrderReceipts(
  onUpdate: (receipts: OrderReceipt[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'receipts'), limit(300)),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as OrderReceipt)
        .sort((a, b) => (b.sequenceNumber || 0) - (a.sequenceNumber || 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Admin receipts listener note:', err);
      onError?.(err);
    }
  );
}

export async function fetchOrderByIdForReceipt(orderId: string): Promise<Order | null> {
  if (!orderId) return null;
  try {
    const snap = await getDoc(doc(db, 'orders', orderId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Order;
    return {
      ...raw,
      id: raw.id || snap.id,
      orderId: raw.orderId || raw.id || snap.id,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `orders/${orderId}`);
    return null;
  }
}
