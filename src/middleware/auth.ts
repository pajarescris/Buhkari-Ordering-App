import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'pajareschristopher@gmail.com';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export function emailToId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function hasVerifiedEmail(user?: DecodedIdToken): boolean {
  return Boolean(user?.email && user.email_verified === true);
}

export function hasCustomerEmail(user?: DecodedIdToken): boolean {
  return typeof user?.email === 'string' && user.email.trim().length >= 3 && user.email.includes('@');
}

export function hasLegacyPhone(user?: DecodedIdToken): boolean {
  return typeof user?.phone_number === 'string' && user.phone_number.trim().length >= 10;
}

export function hasFacebookSession(user?: DecodedIdToken): boolean {
  const provider = user?.firebase?.sign_in_provider;
  const identities = user?.firebase?.identities;
  return Boolean(
    user?.uid &&
      (provider === 'facebook.com' ||
        (identities && Array.isArray(identities['facebook.com']) && identities['facebook.com'].length > 0))
  );
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    const provider = decodedToken.firebase?.sign_in_provider;
    if (provider === 'anonymous') {
      return res.status(403).json({
        error: 'Forbidden: Valid customer account credentials required',
      });
    }
    if (
      !hasCustomerEmail(decodedToken) &&
      !hasLegacyPhone(decodedToken) &&
      !hasFacebookSession(decodedToken)
    ) {
      return res.status(403).json({
        error: 'Forbidden: Valid customer account credentials required',
      });
    }
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};
