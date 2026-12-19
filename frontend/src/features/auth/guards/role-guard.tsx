'use client';

import React, { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../hooks/use-auth';
import type { AppRole } from '../types/auth';
import { AccessDenied } from '../components/access-denied';

interface RoleGuardProps {
  allowedRoles: AppRole[];
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function RoleGuard({ allowedRoles, children, fallback }: RoleGuardProps) {
  const { isLoading, isAuthenticated, roles, primaryRole } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const isAuthorized = allowedRoles.some(
    (role) => roles.includes(role) || primaryRole === role
  );

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      const returnTo = encodeURIComponent(pathname || '/');
      router.replace(`/login?returnTo=${returnTo}`);
    }
  }, [isLoading, isAuthenticated, pathname, router]);

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center p-8 gap-3 text-zinc-500">
        <Loader2 className="w-6 h-6 animate-spin text-zinc-900" />
        <p className="text-sm font-medium">Verificando credenciales y permisos...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null; // Will redirect via useEffect
  }

  if (!isAuthorized) {
    return (
      fallback || (
        <AccessDenied
          requiredRole={allowedRoles
            .map((r) => {
              if (r === 'admin') return 'Administrador';
              if (r === 'porter') return 'Portería';
              if (r === 'resident') return 'Residente';
              return r;
            })
            .join(' o ')}
        />
      )
    );
  }

  return <>{children}</>;
}
