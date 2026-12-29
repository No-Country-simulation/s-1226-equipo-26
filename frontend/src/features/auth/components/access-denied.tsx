'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, ArrowLeft, Building2 } from 'lucide-react';
import { useAuth } from '../hooks/use-auth';

interface AccessDeniedProps {
  requiredRole?: string;
  message?: string;
}

export function AccessDenied({ requiredRole, message }: AccessDeniedProps) {
  const { primaryRole, isAuthenticated, orgName } = useAuth();

  const getDestination = () => {
    if (!isAuthenticated) return '/login';
    switch (primaryRole) {
      case 'admin':
        return '/admin';
      case 'porter':
        return '/porteria';
      case 'resident':
        return '/resident/home';
      default:
        return '/login';
    }
  };

  const getDestinationLabel = () => {
    if (!isAuthenticated) return 'Iniciar sesión';
    switch (primaryRole) {
      case 'admin':
        return 'Ir a Consola de Administración';
      case 'porter':
        return 'Ir a Panel de Portería';
      case 'resident':
        return 'Ir a Mi Residencia (PWA)';
      default:
        return 'Volver al inicio de sesión';
    }
  };

  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 bg-zinc-50/50">
      <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-8 shadow-xs text-center flex flex-col items-center">
        {/* Lock Icon Box */}
        <div className="w-16 h-16 rounded-2xl bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-800 mb-6">
          <Lock className="w-8 h-8" />
        </div>

        {/* Status Code Badge */}
        <div className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono font-medium bg-zinc-100 text-zinc-800 border border-zinc-200 mb-3">
          [403 FORBIDDEN]
        </div>

        {/* Heading */}
        <h1 className="text-xl font-semibold text-zinc-900 tracking-tight mb-2">
          Sin permisos para acceder
        </h1>

        {/* Description */}
        <p className="text-sm text-zinc-500 leading-relaxed mb-6">
          {message ||
            (requiredRole
              ? `Esta sección requiere el rol de ${requiredRole}. Tu usuario actual no tiene autorización para operar en esta superficie.`
              : 'Tu cuenta no tiene autorización para acceder a esta área o pertenece a otra organización.')}
        </p>

        {orgName && (
          <div className="w-full mb-6 p-3 bg-zinc-50 rounded-lg border border-zinc-200/80 flex items-center gap-2 text-xs text-zinc-600 justify-center">
            <Building2 className="w-4 h-4 text-zinc-400 shrink-0" />
            <span>Organización: <strong className="text-zinc-800 font-medium">{orgName}</strong></span>
          </div>
        )}

        {/* Action Button */}
        <Link
          href={getDestination()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors shadow-xs"
        >
          <ArrowLeft className="w-4 h-4" />
          {getDestinationLabel()}
        </Link>
      </div>
    </div>
  );
}
