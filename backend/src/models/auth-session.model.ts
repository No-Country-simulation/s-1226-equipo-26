
import type {
  AppRole,
} from './auth-user.model.js';

export interface AuthSessionRequest {
  buildingId?: string;
}

export interface AuthSession {
  accountId: string;
  personId: string;
  orgId: string;
  appRoles: AppRole[];
  buildingIds: string[];
  activeBuildingId: string | null;
}
