'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Building2, LogOut, User as UserIcon } from 'lucide-react';
import { useAuth } from '../hooks/use-auth';
import type { AppRole } from '../types/auth';

export function UserSessionBar() {
  const { user, isAuthenticated, primaryRole, orgId, activeBuildingId, signOut, switchRole } = useAuth();
  const router = useRouter();
  const isDev = process.env.NODE_ENV === 'development';

  if (!isAuthenticated || !user) {
    return (
      <div className="flex items-center gap-2">
        <Link
          href="/login"
          className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white rounded-md text-xs font-medium transition-colors"
        >
          Iniciar sesión
        </Link>
      </div>
    );
  }

  const handleSignOut = async () => {
    await signOut();
    router.push('/login');
  };

  const getRoleBadge = (role: AppRole | null) => {
    switch (role) {
      case 'admin':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'porter':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'resident':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      default:
        return 'bg-zinc-100 text-zinc-600 border-zinc-200';
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white border border-zinc-200 rounded-lg text-xs">
      <div className="flex items-center gap-2.5">
        <div className="w-7 h-7 rounded-full bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700">
          <UserIcon className="w-3.5 h-3.5" />
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-zinc-900">{user.email}</span>
            {primaryRole ? (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-medium border uppercase ${getRoleBadge(
                  primaryRole,
                )}`}
              >
                {primaryRole === 'porter' ? 'portería' : primaryRole}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium border uppercase bg-zinc-100 text-zinc-600 border-zinc-200">
                Sin rol
              </span>
            )}
          </div>
          {(activeBuildingId || orgId) && (
            <div className="flex items-center gap-1 text-[11px] text-zinc-500">
              <Building2 className="w-3 h-3 text-zinc-400" />
              <span>
                {activeBuildingId
                  ? `Edificio: ${activeBuildingId.slice(0, 8)}...`
                  : `Org: ${orgId?.slice(0, 8)}...`}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {/* Selector de rol estrictamente limitado al entorno de desarrollo */}
        {isDev && switchRole && (
          <div
            className="hidden sm:flex items-center gap-1 bg-zinc-50 p-1 rounded border border-zinc-200 text-[11px]"
            title="Herramienta de desarrollo: conmutador rápido de rol"
          >
            <span className="text-zinc-400 px-1 font-mono">Dev:</span>
            <button
              type="button"
              onClick={() => switchRole('admin')}
              className={`px-1.5 py-0.5 rounded ${
                primaryRole === 'admin'
                  ? 'bg-zinc-900 text-white font-medium'
                  : 'text-zinc-600 hover:bg-zinc-200'
              }`}
            >
              Admin
            </button>
            <button
              type="button"
              onClick={() => switchRole('porter')}
              className={`px-1.5 py-0.5 rounded ${
                primaryRole === 'porter'
                  ? 'bg-zinc-900 text-white font-medium'
                  : 'text-zinc-600 hover:bg-zinc-200'
              }`}
            >
              Portería
            </button>
            <button
              type="button"
              onClick={() => switchRole('resident')}
              className={`px-1.5 py-0.5 rounded ${
                primaryRole === 'resident'
                  ? 'bg-zinc-900 text-white font-medium'
                  : 'text-zinc-600 hover:bg-zinc-200'
              }`}
            >
              Residente
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded transition-colors"
          title="Cerrar sesión"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Salir</span>
        </button>
      </div>
    </div>
  );
}
