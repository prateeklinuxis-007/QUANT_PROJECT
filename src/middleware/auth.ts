import type { NextFunction, Request, Response } from 'express';
import { getOrCreateUser, getUserByUid } from '../db/workspaceStore.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  parseCookies,
  resolveRoleForEmail,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../lib/security.ts';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  name?: string;
  role: 'admin' | 'user';
  dbUserId?: number;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

function isSameOriginMutation(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (!origin) return true; // non-browser clients (curl)
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

  // 1. Check HMAC session token (via Bearer or HttpOnly cookie)
  const sessionCandidate = bearerToken || cookieToken;
  if (sessionCandidate && !bearerToken.includes('eyJhbGciOiJSUzI1Ni')) {
    const session = verifySessionToken(sessionCandidate);
    if (session) {
      if (!bearerToken && cookieToken && !isSameOriginMutation(req)) {
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
      try {
        const dbUser = await getUserByUid(session.uid);
        if (!dbUser || !dbUser.isActive) {
          res.status(403).json({ error: 'Account is disabled or unavailable.' });
          return;
        }
        req.user = {
          uid: dbUser.uid,
          email: dbUser.email,
          name: dbUser.fullName || dbUser.displayName || undefined,
          role: resolveRoleForEmail(dbUser.email),
          dbUserId: dbUser.id,
        };
        next();
        return;
      } catch (err) {
        console.error('Database lookup error for session user:', err);
        res.status(500).json({ error: 'Authentication verification failed.' });
        return;
      }
    }
  }

  // 2. Fallback to Firebase ID Token verification
  if (!bearerToken) {
    res.status(401).json({ error: 'Unauthorized: Please sign in to access this resource.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(bearerToken);
    const email = decoded.email ?? '';
    const displayName = typeof decoded.name === 'string' ? decoded.name : null;
    const dbUser = await getOrCreateUser(decoded.uid, email, displayName);
    if (!dbUser.isActive) {
      res.status(403).json({ error: 'Account is suspended by administrator.' });
      return;
    }
    // Use DB canonical uid so linked email/google accounts share one workspace seamlessly
    req.user = {
      uid: dbUser.uid,
      email: dbUser.email,
      name: dbUser.fullName || dbUser.displayName || displayName || undefined,
      role: resolveRoleForEmail(dbUser.email),
      dbUserId: dbUser.id,
    };
    next();
  } catch (error) {
    console.error('Auth verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: Administrator privileges required.' });
    return;
  }
  next();
};
