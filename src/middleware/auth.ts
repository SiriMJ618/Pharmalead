import { eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';
import { ensureDatabaseSeeded } from '../db/seed.ts';
import { representatives, roles, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifySessionToken } from '../lib/security.ts';

export type UserRoleCode = 'lead' | 'sales_rep' | 'manager';

export interface AuthenticatedUser {
  id: number;
  email: string;
  fullName: string;
  role: UserRoleCode;
  organisationId: number | null;
  representativeId: number | null;
  isDemo: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is missing.' });
    return;
  }

  try {
    await ensureDatabaseSeeded();

    let userRecord:
      | {
          id: number;
          email: string;
          fullName: string;
          organisationId: number | null;
          isActive: boolean;
          isDemo: boolean;
          roleCode: string;
        }
      | undefined;

    const sessionPayload = verifySessionToken(token);
    if (sessionPayload) {
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          organisationId: users.organisationId,
          isActive: users.isActive,
          isDemo: users.isDemo,
          roleCode: roles.code,
        })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(eq(users.id, sessionPayload.userId));
      userRecord = rows[0];
    } else {
      // Fallback: verify Firebase ID token if sent by Firebase client sign-in
      const decoded = await adminAuth.verifyIdToken(token);
      if (decoded?.uid) {
        const rows = await db
          .select({
            id: users.id,
            email: users.email,
            fullName: users.fullName,
            organisationId: users.organisationId,
            isActive: users.isActive,
            isDemo: users.isDemo,
            roleCode: roles.code,
          })
          .from(users)
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(eq(users.uid, decoded.uid));
        userRecord = rows[0];
      }
    }

    if (!userRecord || !userRecord.isActive) {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    let representativeId: number | null = null;
    if (userRecord.roleCode === 'sales_rep') {
      const repRows = await db
        .select({ id: representatives.id })
        .from(representatives)
        .where(eq(representatives.userId, userRecord.id));
      representativeId = repRows[0]?.id ?? null;
    }

    req.authUser = {
      id: userRecord.id,
      email: userRecord.email,
      fullName: userRecord.fullName,
      role: userRecord.roleCode as UserRoleCode,
      organisationId: userRecord.organisationId,
      representativeId,
      isDemo: userRecord.isDemo,
    };
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

export function requireRole(...allowedRoles: UserRoleCode[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Access denied. You do not have permission to access this resource.',
      });
      return;
    }
    next();
  };
}
