'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/shared/lib/supabase/client';
import type { AppRole, AuthState, UserContextData } from '../types/auth';

const AuthContext = createContext<AuthState | undefined>(undefined);

function normalizeRoles(rawRoles: unknown, email?: string | null): AppRole[] {
  const result = new Set<AppRole>();

  const processRole = (val: unknown) => {
    if (typeof val !== 'string') return;
    const lower = val.toLowerCase().trim();
    if (lower === 'admin') result.add('admin');
    else if (lower === 'porter' || lower === 'porteria' || lower === 'portero') result.add('porter');
    else if (lower === 'resident' || lower === 'residente' || lower === 'owner' || lower === 'tenant') result.add('resident');
  };

  if (Array.isArray(rawRoles)) {
    rawRoles.forEach(processRole);
  } else if (typeof rawRoles === 'string') {
    processRole(rawRoles);
  }

  // Fallback heurístico si no hay roles explícitos en metadata
  if (result.size === 0 && email) {
    const lowerEmail = email.toLowerCase();
    if (lowerEmail.includes('admin') || lowerEmail.includes('administracion')) {
      result.add('admin');
    } else if (lowerEmail.includes('porter') || lowerEmail.includes('recepcion')) {
      result.add('porter');
    } else {
      result.add('resident');
    }
  }

  return Array.from(result);
}

function extractUserData(session: Session | null): UserContextData {
  if (!session || !session.user) {
    return {
      user: null,
      session: null,
      roles: [],
      primaryRole: null,
      orgId: null,
      orgName: null,
      activeBuildingId: null,
      personId: null,
    };
  }

  const user = session.user;
  const appMeta = user.app_metadata || {};
  const userMeta = user.user_metadata || {};

  const rawRoles =
    appMeta.roles ??
    appMeta.role ??
    appMeta.app_roles ??
    appMeta.appRoles ??
    userMeta.roles ??
    userMeta.role ??
    userMeta.app_roles;

  const roles = normalizeRoles(rawRoles, user.email);
  const primaryRole = roles[0] || 'resident';

  const orgId =
    appMeta.org_id ??
    appMeta.orgId ??
    userMeta.org_id ??
    userMeta.orgId ??
    'ORG-AU-09';

  const orgName =
    appMeta.org_name ??
    appMeta.orgName ??
    userMeta.org_name ??
    userMeta.orgName ??
    'Grupo Inmobiliario Austral';

  const activeBuildingId =
    appMeta.active_building_id ??
    appMeta.activeBuildingId ??
    userMeta.active_building_id ??
    userMeta.activeBuildingId ??
    null;

  const personId =
    appMeta.person_id ??
    appMeta.personId ??
    userMeta.person_id ??
    userMeta.personId ??
    null;

  return {
    user,
    session,
    roles,
    primaryRole,
    orgId,
    orgName,
    activeBuildingId,
    personId,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRoleOverride, setActiveRoleOverride] = useState<AppRole | null>(null);

  useEffect(() => {
    let mounted = true;

    async function initializeAuth() {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          console.error('Error fetching Supabase session:', sessionError);
        }
        if (mounted) {
          setSession(data.session);
        }
      } catch (err) {
        console.error('Unexpected error during auth init:', err);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    }

    initializeAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (mounted) {
        setSession(newSession);
        setIsLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInError) {
        setError(signInError.message);
        return { success: false, error: signInError.message };
      }

      setSession(data.session);
      const userContext = extractUserData(data.session);
      return { success: true, role: userContext.primaryRole || 'resident' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error desconocido de autenticación';
      setError(message);
      return { success: false, error: message };
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error('Error signing out:', err);
    } finally {
      setSession(null);
      setActiveRoleOverride(null);
      setError(null);
    }
  }, []);

  const switchRole = useCallback((role: AppRole) => {
    setActiveRoleOverride(role);
  }, []);

  const userData = useMemo(() => extractUserData(session), [session]);

  const value: AuthState = useMemo(() => {
    const effectivePrimaryRole = activeRoleOverride || userData.primaryRole;
    const effectiveRoles = activeRoleOverride ? [activeRoleOverride] : userData.roles;

    return {
      ...userData,
      roles: effectiveRoles,
      primaryRole: effectivePrimaryRole,
      isLoading,
      isAuthenticated: Boolean(session?.user),
      error,
      signIn,
      signOut,
      switchRole,
    };
  }, [userData, activeRoleOverride, isLoading, session, error, signIn, signOut, switchRole]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
