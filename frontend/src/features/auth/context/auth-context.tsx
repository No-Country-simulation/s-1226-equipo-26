'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
import { supabase } from '@/shared/lib/supabase/client';
import { apiClient } from '@/shared/lib/api/client';
import type { AppRole, AuthState, UserContextData } from '../types/auth';
import { translateAuthError } from '../utils/auth-errors';

const AuthContext = createContext<AuthState | undefined>(undefined);

interface AuthSessionResponse {
  accountId: string;
  personId: string;
  orgId: string;
  appRoles: AppRole[];
  buildingIds: string[];
  activeBuildingId: string | null;
}

interface JwtClaims {
  app_roles?: unknown;
  org_id?: unknown;
  [key: string]: unknown;
}

function decodeJwtPayload(token: string): JwtClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function normalizeRoles(rawRoles: unknown): AppRole[] {
  const result = new Set<AppRole>();

  const processRole = (val: unknown) => {
    if (typeof val !== 'string') return;
    const lower = val.toLowerCase().trim();
    if (lower === 'admin') result.add('admin');
    else if (lower === 'porter' || lower === 'porteria' || lower === 'portero') result.add('porter');
    else if (lower === 'resident' || lower === 'residente') result.add('resident');
  };

  if (Array.isArray(rawRoles)) {
    rawRoles.forEach(processRole);
  } else if (typeof rawRoles === 'string') {
    processRole(rawRoles);
  }

  return Array.from(result);
}

function extractUserData(
  session: Session | null,
  backendSession: AuthSessionResponse | null,
): UserContextData {
  if (!session || !session.user) {
    return {
      user: null,
      session: null,
      roles: [],
      primaryRole: null,
      orgId: null,
      orgName: null,
      accountId: null,
      personId: null,
      buildingIds: [],
      activeBuildingId: null,
    };
  }

  const user = session.user;

  // 1. Si tenemos respuesta autoritativa de POST /auth/session (ED-113)
  if (backendSession) {
    const roles = normalizeRoles(backendSession.appRoles);
    return {
      user,
      session,
      roles,
      primaryRole: roles[0] || null,
      orgId: backendSession.orgId || null,
      orgName: null,
      accountId: backendSession.accountId || null,
      personId: backendSession.personId || null,
      buildingIds: backendSession.buildingIds || [],
      activeBuildingId: backendSession.activeBuildingId || null,
    };
  }

  // 2. Fuente de verdad secundaria: Claims del JWT validados por Supabase Auth Token Hook
  const jwt = session.access_token ? decodeJwtPayload(session.access_token) : null;
  const appMeta = user.app_metadata || {};

  const rawRoles = jwt?.app_roles ?? appMeta.app_roles ?? appMeta.roles;
  const roles = normalizeRoles(rawRoles);
  const primaryRole = roles[0] || null;

  const rawOrgId =
    (typeof jwt?.org_id === 'string' ? jwt.org_id : null) ??
    (typeof appMeta.org_id === 'string' ? appMeta.org_id : null);

  return {
    user,
    session,
    roles,
    primaryRole,
    orgId: rawOrgId,
    orgName: null,
    accountId: null,
    personId: null,
    buildingIds: [],
    activeBuildingId: null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [backendSession, setBackendSession] = useState<AuthSessionResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRoleOverride, setActiveRoleOverride] = useState<AppRole | null>(null);

  const isDev = process.env.NODE_ENV === 'development';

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

    // Callback síncrono sin await para evitar deadlocks con getSession() según docs de Supabase
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, newSession: Session | null) => {
      if (!mounted) return;

      if (event === 'SIGNED_OUT' || !newSession) {
        setSession(null);
        setBackendSession(null);
        setActiveRoleOverride(null);
        setIsLoading(false);

        // Si la sesión expira o el usuario cierra sesión, redirigir a login
        if (
          typeof window !== 'undefined' &&
          !window.location.pathname.startsWith('/login') &&
          window.location.pathname !== '/'
        ) {
          const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Ejecutado en callback global fuera del ciclo de render de React
          window.location.href = `/login?returnTo=${returnTo}`;
        }
        return;
      }

      setSession(newSession);
      setIsLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Sincronización desacoplada con el backend en un useEffect reactivo al access_token
  useEffect(() => {
    let active = true;

    if (!session?.access_token) {
      return;
    }

    apiClient
      .post<AuthSessionResponse>('/auth/session', undefined, {
        accessToken: session.access_token,
      })
      .then((data) => {
        if (active) {
          setBackendSession(data);
        }
      })
      .catch((err) => {
        if (active) {
          console.warn('POST /auth/session no disponible o falló, usando claims de token JWT:', err);
          setBackendSession(null);
        }
      });

    return () => {
      active = false;
    };
  }, [session?.access_token]);

  const refreshSession = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setError(null);
      try {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (signInError) {
          const translatedError = translateAuthError(signInError.message);
          setError(translatedError);
          return { success: false, error: translatedError };
        }

        setSession(data.session);
        let currentBackend: AuthSessionResponse | null = null;
        if (data.session) {
          try {
            currentBackend = await apiClient.post<AuthSessionResponse>('/auth/session', undefined, {
              accessToken: data.session.access_token,
            });
            setBackendSession(currentBackend);
          } catch {
            // Fallback a claims de token
          }
        }

        const userContext = extractUserData(data.session, currentBackend);
        return { success: true, role: userContext.primaryRole };
      } catch (err: unknown) {
        const rawMessage = err instanceof Error ? err.message : 'Error desconocido de autenticación';
        const message = translateAuthError(rawMessage);
        setError(message);
        return { success: false, error: message };
      }
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error('Error signing out:', err);
    } finally {
      setSession(null);
      setBackendSession(null);
      setActiveRoleOverride(null);
      setError(null);
    }
  }, []);

  const switchRole = useCallback(
    (role: AppRole) => {
      if (isDev) {
        setActiveRoleOverride(role);
      }
    },
    [isDev],
  );

  const selectBuilding = useCallback(async (buildingId: string) => {
    try {
      const data = await apiClient.post<AuthSessionResponse>('/auth/session', { buildingId });
      setBackendSession(data);
    } catch (err) {
      console.error('Error selecting active building:', err);
      throw err;
    }
  }, []);

  const userData = useMemo(() => extractUserData(session, backendSession), [session, backendSession]);

  const value: AuthState = useMemo(() => {
    const effectivePrimaryRole = isDev && activeRoleOverride ? activeRoleOverride : userData.primaryRole;
    const effectiveRoles = isDev && activeRoleOverride ? [activeRoleOverride] : userData.roles;

    return {
      ...userData,
      roles: effectiveRoles,
      primaryRole: effectivePrimaryRole,
      isLoading,
      isAuthenticated: Boolean(session?.user),
      error,
      signIn,
      signOut,
      switchRole: isDev ? switchRole : undefined,
      refreshSession,
      selectBuilding,
    };
  }, [userData, activeRoleOverride, isLoading, session, error, signIn, signOut, switchRole, refreshSession, selectBuilding, isDev]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
