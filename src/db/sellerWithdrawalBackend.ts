import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ApiBusinessError } from './repository.ts';
import { assertOfficialLaunchModeBackend } from './launchModeBackend.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type WithdrawalMethod = 'gcash' | 'bank_transfer';
type KycStatus = 'not_submitted' | 'pending' | 'verified' | 'rejected';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

type FirestoreRestValue =
  | { stringValue: string }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

interface FirestoreRestDocument {
  name: string;
  fields?: Record<string, FirestoreRestValue>;
}

let cachedConfig: FirebaseAppletConfig | null = null;

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new ApiBusinessError(503, 'Firebase configuration is unavailable on the server.');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  if (!parsed?.projectId || !parsed?.apiKey) {
    throw new ApiBusinessError(503, 'Incomplete Firebase configuration on the server.');
  }
  cachedConfig = parsed;
  return cachedConfig;
}

function getFirestoreDocumentsBaseUrl(config: FirebaseAppletConfig): string {
  const databaseId = config.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
}

function fromFirestoreRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((item) => fromFirestoreRestValue(item))
      : [];
  }
  if ('mapValue' in val) {
    return fromFirestoreRestFields(val.mapValue?.fields);
  }
  return undefined;
}

function fromFirestoreRestFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [key, value] of Object.entries(fields)) {
    out[key] = fromFirestoreRestValue(value);
  }
  return out;
}

function toFirestoreRestValue(val: unknown): FirestoreRestValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreRestValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFirestoreRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function roundPeso(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function formatPhp(value: number): string {
  return `₱${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

function normalizeKycStatus(raw: unknown): KycStatus {
  const str = String(raw || '').trim();
  if (str === 'pending' || str === 'verified' || str === 'rejected') return str;
  return 'not_submitted';
}

export function getMandatoryKycErrorMessage(status: KycStatus): string {
  switch (status) {
    case 'pending':
      return 'Your KYC application is under review. Please wait for admin approval.';
    case 'rejected':
      return "Your KYC application was rejected. Please review the admin's remarks and resubmit your documents.";
    case 'verified':
      return 'Your account is verified. You can now withdraw your available earnings.';
    case 'not_submitted':
    default:
      return 'Complete your KYC verification to withdraw your earnings.';
  }
}

async function fetchAuthedFirestoreDoc(
  config: FirebaseAppletConfig,
  relativePath: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  const url = `${getFirestoreDocumentsBaseUrl(config)}/${relativePath}?key=${encodeURIComponent(
    config.apiKey
  )}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) {
    throw new ApiBusinessError(
      403,
      'You do not have permission to access this seller account record.'
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiBusinessError(
      502,
      `Failed to verify account record with database (HTTP ${res.status}): ${body.slice(0, 160)}`
    );
  }
  const doc = (await res.json()) as FirestoreRestDocument;
  return fromFirestoreRestFields(doc.fields);
}

async function querySellerWithdrawalRequests(
  config: FirebaseAppletConfig,
  sellerUid: string,
  idToken: string
): Promise<Array<Record<string, unknown>>> {
  const url = `${getFirestoreDocumentsBaseUrl(config)}:runQuery?key=${encodeURIComponent(
    config.apiKey
  )}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'withdrawalRequests' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'sellerUid' },
            op: 'EQUAL',
            value: { stringValue: sellerUid },
          },
        },
        limit: 100,
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new ApiBusinessError(
      403,
      'Unable to verify existing withdrawal requests for this account.'
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiBusinessError(
      502,
      `Failed to inspect existing withdrawal requests (HTTP ${res.status}): ${body.slice(0, 160)}`
    );
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
  if (!Array.isArray(rows)) return [];
  const results: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    if (row?.document?.fields) {
      results.push(fromFirestoreRestFields(row.document.fields));
    }
  }
  return results;
}

// Per-seller serialization mutex to eliminate concurrent double-submission race conditions
const sellerWithdrawalLocks = new Map<string, Promise<void>>();

async function withSellerLock<T>(sellerUid: string, task: () => Promise<T>): Promise<T> {
  const prev = sellerWithdrawalLocks.get(sellerUid) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  sellerWithdrawalLocks.set(sellerUid, tail);
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (sellerWithdrawalLocks.get(sellerUid) === tail) {
      sellerWithdrawalLocks.delete(sellerUid);
    }
  }
}

export interface ProcessSellerWithdrawalParams {
  sellerUid: string;
  idToken: string;
  requestedAmount: unknown;
  withdrawalMethod: unknown;
  idempotencyKey?: unknown;
}

export interface ProcessSellerWithdrawalResult {
  ok: true;
  requestId: string;
  requestedAmount: number;
  withdrawalMethod: WithdrawalMethod;
  accountNumber: string;
  accountHolderName: string;
  bankName: string;
  status: 'pending';
  kycStatusSnapshot: 'verified';
}

/**
 * Trusted server-side Seller Withdrawal validation and atomic creation.
 * - Verifies mandatory KYC status === 'verified' directly from Firestore `sellerPayoutAccounts/{uid}`
 * - Validates Earning Balance (`availableBalance` only; NEVER includes `topUpBalance`)
 * - Validates min/max platform limits, active store/wallet status, and payout account fields
 * - Prevents duplicate / concurrent withdrawal submissions via per-seller mutex + atomic idempotency key
 * - Executes Firestore `:commit` with caller's verified Firebase ID token so `firestore.rules`
 *   provides independent second-layer backend enforcement.
 */
export async function processVerifiedSellerWithdrawalRequest(
  params: ProcessSellerWithdrawalParams
): Promise<ProcessSellerWithdrawalResult> {
  await assertOfficialLaunchModeBackend('Seller withdrawal requests');

  const sellerUid = clampString(params.sellerUid, 128);
  const idToken = String(params.idToken || '').trim();
  if (!sellerUid || !idToken) {
    throw new ApiBusinessError(401, 'Authentication is required to submit a withdrawal request.');
  }

  const rawMethod = String(params.withdrawalMethod || '').trim();
  if (rawMethod !== 'gcash' && rawMethod !== 'bank_transfer') {
    throw new ApiBusinessError(400, 'Withdrawal method must be either GCash or Bank Transfer.');
  }
  const withdrawalMethod: WithdrawalMethod = rawMethod;

  const parsedAmount = Number(params.requestedAmount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new ApiBusinessError(400, 'Please enter a valid withdrawal amount greater than ₱0.');
  }
  const requestedAmount = roundPeso(parsedAmount);
  if (requestedAmount <= 0) {
    throw new ApiBusinessError(400, 'Please enter a valid withdrawal amount greater than ₱0.');
  }

  const rawKey = clampString(params.idempotencyKey, 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const requestId = rawKey
    ? `wdr_${rawKey}`.slice(0, 128)
    : `wdr_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;

  return withSellerLock(sellerUid, async () => {
    const config = loadFirebaseAppletConfig();

    // 1. Fetch trusted Firestore records for this seller in parallel
    const [payoutDoc, walletDoc, settingsDoc] = await Promise.all([
      fetchAuthedFirestoreDoc(
        config,
        `sellerPayoutAccounts/${encodeURIComponent(sellerUid)}`,
        idToken
      ),
      fetchAuthedFirestoreDoc(config, `sellerWallets/${encodeURIComponent(sellerUid)}`, idToken),
      fetchAuthedFirestoreDoc(config, 'walletSettings/default', idToken).catch(() => null),
    ]);

    // 2. MANDATORY KYC VERIFICATION CHECK (unconditional — cannot be bypassed)
    if (!payoutDoc) {
      throw new ApiBusinessError(403, getMandatoryKycErrorMessage('not_submitted'));
    }
    const kycStatus = normalizeKycStatus(payoutDoc.kycStatus);
    if (kycStatus !== 'verified') {
      throw new ApiBusinessError(403, getMandatoryKycErrorMessage(kycStatus));
    }

    // 3. Validate seller wallet ownership and active status
    if (!walletDoc) {
      throw new ApiBusinessError(
        400,
        'Your seller wallet is not initialized yet. Complete a COD order to earn withdrawable balance.'
      );
    }
    if (clampString(walletDoc.sellerUid, 128) !== sellerUid) {
      throw new ApiBusinessError(403, 'Seller wallet ownership mismatch.');
    }
    if (clampString(walletDoc.walletStatus, 30) !== 'active') {
      const suspensionReason = clampString(walletDoc.suspensionReason, 240);
      throw new ApiBusinessError(
        403,
        `Your wallet is currently ${clampString(walletDoc.walletStatus, 30) || 'inactive'}.${suspensionReason ? ` ${suspensionReason}` : ''}`
      );
    }

    const storeId = clampString(walletDoc.storeId, 128);
    if (!storeId) {
      throw new ApiBusinessError(403, 'Seller wallet is not linked to an approved store.');
    }
    const payoutStoreId = clampString(payoutDoc.storeId, 128);
    if (payoutStoreId && payoutStoreId !== storeId) {
      throw new ApiBusinessError(403, 'Payout account store binding mismatch.');
    }

    // 4. Verify approved or suspended store ownership (suspended sellers retain legitimate withdrawal access unless walletStatus != active)
    const storeDoc = await fetchAuthedFirestoreDoc(
      config,
      `stores/${encodeURIComponent(storeId)}`,
      idToken
    );
    const storeStatus = clampString(storeDoc?.approvalStatus, 30);
    const isEligibleStore =
      (storeStatus === 'APPROVED' && storeDoc?.isActive === true) ||
      storeStatus === 'SUSPENDED';
    if (
      !storeDoc ||
      clampString(storeDoc.ownerUid, 128) !== sellerUid ||
      !isEligibleStore
    ) {
      throw new ApiBusinessError(
        403,
        'Only approved or temporarily suspended partner stores with an active verified wallet can submit withdrawal requests.'
      );
    }

    // 5. Validate platform withdrawal limits (default ₱100.00 - ₱50,000.00)
    const minWithdrawalAmount = Math.max(
      1,
      roundPeso(Number(settingsDoc?.minWithdrawalAmount ?? 100))
    );
    const maxWithdrawalAmount = Math.max(
      minWithdrawalAmount,
      roundPeso(Number(settingsDoc?.maxWithdrawalAmount ?? 50000))
    );

    if (requestedAmount < minWithdrawalAmount) {
      throw new ApiBusinessError(
        400,
        `Minimum withdrawal amount is ${formatPhp(minWithdrawalAmount)}.`
      );
    }
    if (requestedAmount > maxWithdrawalAmount) {
      throw new ApiBusinessError(
        400,
        `Maximum withdrawal amount per request is ${formatPhp(maxWithdrawalAmount)}.`
      );
    }

    // 6. Validate payout destination details directly from trusted Firestore payout account
    const accountNumber =
      withdrawalMethod === 'gcash'
        ? clampString(payoutDoc.gcashNumber, 40)
        : clampString(payoutDoc.bankAccountNumber, 40);
    const accountHolderName =
      withdrawalMethod === 'gcash'
        ? clampString(payoutDoc.gcashAccountName, 100)
        : clampString(payoutDoc.bankAccountName, 100);
    const bankName =
      withdrawalMethod === 'gcash' ? 'GCash' : clampString(payoutDoc.bankName, 80);

    if (withdrawalMethod === 'gcash') {
      if (accountNumber.length < 7 || accountHolderName.length < 2) {
        throw new ApiBusinessError(
          400,
          'Please complete your GCash mobile number and account name in Payout Accounts first.'
        );
      }
    } else {
      if (bankName.length < 2 || accountNumber.length < 4 || accountHolderName.length < 2) {
        throw new ApiBusinessError(
          400,
          'Please complete your Bank name, account number, and account holder name first.'
        );
      }
    }

    // 7. Inspect existing pending requests & enforce strict Earning Balance (NEVER Top-Up Balance)
    const existingRequests = await querySellerWithdrawalRequests(config, sellerUid, idToken);
    const nowMs = Date.now();
    let pendingSum = 0;

    for (const existing of existingRequests) {
      const existingId = clampString(existing.requestId, 128);
      if (existingId === requestId) {
        throw new ApiBusinessError(
          409,
          'This withdrawal request was already submitted. Please check your withdrawal history.'
        );
      }
      if (clampString(existing.status, 20) === 'pending') {
        const existingAmt = roundPeso(Number(existing.requestedAmount || 0));
        pendingSum = roundPeso(pendingSum + existingAmt);

        const existingMethod = clampString(existing.withdrawalMethod, 30);
        const existingAtMs = Number(existing.requestedAtMs || 0);
        if (
          existingAmt === requestedAmount &&
          existingMethod === withdrawalMethod &&
          existingAtMs > 0 &&
          Math.abs(nowMs - existingAtMs) < 15_000
        ) {
          throw new ApiBusinessError(
            409,
            'A matching withdrawal request was just submitted. Please wait a moment before trying again.'
          );
        }
      }
    }

    const availableEarningBalance = roundPeso(Number(walletDoc.availableBalance || 0));
    const withdrawableNow = roundPeso(Math.max(0, availableEarningBalance - pendingSum));
    if (requestedAmount > withdrawableNow) {
      throw new ApiBusinessError(
        400,
        pendingSum > 0
          ? `Insufficient Earning Balance after existing pending requests (${formatPhp(withdrawableNow)} withdrawable now).`
          : `Requested amount exceeds your available Earning Balance (${formatPhp(availableEarningBalance)}). Top-Up Balance is non-withdrawable.`
      );
    }

    // 8. Commit withdrawal request atomically via Firestore REST API (:commit with exists: false)
    const databaseId = config.firestoreDatabaseId || '(default)';
    const docName = `projects/${config.projectId}/databases/${databaseId}/documents/withdrawalRequests/${requestId}`;
    const commitUrl = `${getFirestoreDocumentsBaseUrl(config)}:commit?key=${encodeURIComponent(
      config.apiKey
    )}`;

    const sellerName =
      clampString(storeDoc.ownerName || walletDoc.sellerName, 100) || 'Partner Seller';
    const sellerEmail = clampString(storeDoc.ownerEmail || walletDoc.sellerEmail, 160);
    const storeName =
      clampString(storeDoc.name || walletDoc.storeName, 100) || 'Partner Store';

    const docData: Record<string, unknown> = {
      requestId,
      sellerUid,
      sellerName,
      sellerEmail,
      storeId,
      storeName,
      requestedAmount,
      withdrawalMethod,
      accountNumber,
      accountHolderName,
      bankName,
      kycStatusSnapshot: 'verified',
      status: 'pending',
      payoutReference: '',
      rejectionReason: '',
      adminNote: '',
      processedByAdminUid: '',
      paidByAdminUid: '',
      requestedAtMs: nowMs,
    };

    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(docData)) {
      fields[k] = toFirestoreRestValue(v);
    }

    const commitRes = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docName,
              fields,
            },
            currentDocument: { exists: false },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!commitRes.ok) {
      const errText = await commitRes.text().catch(() => '');
      const lower = errText.toLowerCase();
      if (
        commitRes.status === 409 ||
        lower.includes('already_exists') ||
        lower.includes('already exists') ||
        (commitRes.status === 400 && lower.includes('failed_precondition'))
      ) {
        throw new ApiBusinessError(
          409,
          'This withdrawal request was already submitted. Please check your withdrawal history.'
        );
      }
      if (commitRes.status === 403 || lower.includes('permission_denied')) {
        throw new ApiBusinessError(
          403,
          'Withdrawal rejected by security rules. Ensure your KYC is verified, your wallet is active, and your Earning Balance is sufficient.'
        );
      }
      throw new ApiBusinessError(
        502,
        `Failed to record withdrawal request (HTTP ${commitRes.status}). Please try again.`
      );
    }

    return {
      ok: true,
      requestId,
      requestedAmount,
      withdrawalMethod,
      accountNumber,
      accountHolderName,
      bankName,
      status: 'pending',
      kycStatusSnapshot: 'verified',
    };
  });
}
