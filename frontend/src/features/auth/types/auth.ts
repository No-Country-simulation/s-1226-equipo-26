import type { User, Session } from '@supabase/supabase-js';

export type AppRole = 'admin' | 'porter' | 'resident';

export interface UserContextData {
  user: User | null;
  session: Session | null;
  roles: AppRole[];
  primaryRole: AppRole | null;
  orgId: string | null;
  orgName?: string | null;
  accountId?: string | null;
  personId?: string | null;
  buildingIds?: string[];
  activeBuildingId?: string | null;
}

export interface AuthState extends UserContextData {
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<{ success: boolean; role?: AppRole | null; error?: string }>;
  signOut: () => Promise<void>;
  switchRole?: (role: AppRole) => void;
  refreshSession: () => Promise<void>;
  selectBuilding?: (buildingId: string) => Promise<void>;
}
