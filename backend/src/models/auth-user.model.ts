
import type { Request } from 'express';

export const APP_ROLES = [
  'admin',
  'porter',
  'resident',
] as const;

export type AppRole = (typeof APP_ROLES)[number];

export function isAppRole(value: unknown): value is AppRole {
  return (
    value === 'admin' ||
    value === 'porter' ||
    value === 'resident'
  );
}

export interface AuthenticatedUser {
  authUserId: string;
  accountId: string;
  personId: string;
  orgId: string;
  roles: AppRole[];
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}
