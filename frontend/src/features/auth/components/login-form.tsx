'use client';

import React, { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Building2,
  AlertCircle,
  Eye,
  EyeOff,
  ArrowRight,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/use-auth';
import type { AppRole } from '../types/auth';
import { translateAuthError } from '../utils/auth-errors';

interface LoginFormProps {
  forcedError?: boolean;
}

export function LoginForm({ forcedError }: LoginFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get('returnTo');

  const { signIn, isLoading: isAuthLoading, primaryRole, isAuthenticated } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const displayError =
    forcedError || errorMessage ? (
      <div
        className="w-full bg-zinc-100 border border-zinc-500/80 rounded-md p-3.5 flex items-start gap-2.5 text-zinc-900 transition-all"
        role="alert"
      >
        <AlertCircle className="w-4 h-4 text-zinc-700 mt-0.5 shrink-0" />
        <div className="flex-1 text-xs">
          <p className="font-semibold text-zinc-900 mb-0.5">[1a] Error de credenciales</p>
          <p className="text-zinc-600 leading-relaxed">
            {errorMessage ||
              'El email o la contraseña no coinciden. Verifica tus datos e intenta nuevamente.'}
          </p>
        </div>
      </div>
    ) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setErrorMessage('Por favor ingresa tu email y contraseña.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    const result = await signIn(email, password);

    setIsSubmitting(false);

    if (!result.success) {
      setErrorMessage(translateAuthError(result.error));
      return;
    }

    // Redirigir según rol o returnTo (validación segura contra Open Redirect basada en URL origin)
    const isSafeReturnTo = (value: string | null): boolean => {
      if (!value) return false;
      // Rechazar cualquier intento de escape con backslash (ej. /\evil.com)
      if (value.includes('\\')) return false;
      try {
        const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
        const parsed = new URL(value, origin);
        return parsed.origin === origin && value.startsWith('/') && !value.startsWith('//');
      } catch {
        return false;
      }
    };

    if (isSafeReturnTo(returnTo) && !returnTo!.startsWith('/login')) {
      router.push(returnTo!);
    } else {
      redirectToRoleSurface(result.role ?? primaryRole);
    }
  };

  const redirectToRoleSurface = (role: AppRole | null) => {
    switch (role) {
      case 'admin':
        router.push('/admin');
        break;
      case 'porter':
        router.push('/porteria');
        break;
      case 'resident':
        router.push('/resident/home');
        break;
      default:
        // Si el usuario no tiene rol asignado o no es válido, enviar a /unauthorized
        router.push('/unauthorized');
        break;
    }
  };

  const fillTestCredentials = (role: AppRole) => {
    if (role === 'admin') {
      setEmail('admin@ediflow.com');
    } else if (role === 'porter') {
      setEmail('porteria@ediflow.com');
    } else {
      setEmail('residente@ediflow.com');
    }
    setPassword('');
    setErrorMessage(null);
  };

  return (
    <div className="w-full max-w-[448px] bg-white border border-zinc-200 rounded-xl p-6 md:p-7 shadow-xs">
      {/* Header - Logo Ediflow */}
      <div className="flex flex-col items-center text-center mb-6">
        <div className="w-11 h-11 rounded-lg bg-zinc-100 border-2 border-dashed border-zinc-400 flex items-center justify-center text-zinc-900 mb-3 shadow-2xs">
          <Building2 className="w-5 h-5" />
        </div>
        <h1 className="text-xl font-semibold text-zinc-950 tracking-tight">Ediflow</h1>
        <p className="text-xs md:text-[13px] text-zinc-500 mt-1 max-w-[320px]">
          Ingresa a tu cuenta de administración, portería o residente.
        </p>
      </div>

      {/* Error Banner Slot [1a] */}
      {displayError && <div className="mb-4">{displayError}</div>}

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="email"
            className="block text-xs font-medium text-zinc-900 mb-1"
          >
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nombre@administracion.com"
            required
            className="w-full h-9 px-3 py-2 bg-white border border-zinc-200 rounded-md text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-hidden focus:ring-2 focus:ring-zinc-900 focus:border-transparent transition-all"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="password"
              className="block text-xs font-medium text-zinc-900"
            >
              Contraseña
            </label>
            <button
              type="button"
              onClick={() => alert('Pronto estará disponible la recuperación de contraseña por email.')}
              className="text-xs text-zinc-500 hover:text-zinc-800 underline underline-offset-2 transition-colors"
            >
              Olvidé mi contraseña
            </button>
          </div>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="w-full h-9 pl-3 pr-10 py-2 bg-white border border-zinc-200 rounded-md text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-hidden focus:ring-2 focus:ring-zinc-900 focus:border-transparent transition-all"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-1.5 top-1.5 h-6 w-6 flex items-center justify-center text-zinc-400 hover:text-zinc-700 transition-colors"
              title={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
              aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting || isAuthLoading}
          className="w-full h-9 bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-400 text-white rounded-md text-sm font-medium flex items-center justify-center gap-2 transition-colors shadow-xs"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Iniciando sesión...</span>
            </>
          ) : (
            <>
              <span>Ingresar a Ediflow</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {/* Quick Test Fill - Solo visible en modo desarrollo (solo autocompleta el email, nunca contraseñas) */}
      {process.env.NODE_ENV === 'development' && (
        <div className="mt-5 pt-4 border-t border-zinc-100">
          <p className="text-[11px] font-medium text-zinc-400 mb-2 text-center">
            [Dev] Rellenar email de prueba:
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => fillTestCredentials('admin')}
              className="px-2 py-1 text-[11px] font-medium bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded text-zinc-700 transition-colors"
            >
              Admin
            </button>
            <button
              type="button"
              onClick={() => fillTestCredentials('porter')}
              className="px-2 py-1 text-[11px] font-medium bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded text-zinc-700 transition-colors"
            >
              Portería
            </button>
            <button
              type="button"
              onClick={() => fillTestCredentials('resident')}
              className="px-2 py-1 text-[11px] font-medium bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded text-zinc-700 transition-colors"
            >
              Residente
            </button>
          </div>
        </div>
      )}

      {/* Footer Security Notice */}
      <div className="mt-5 pt-3 border-t border-zinc-100 flex items-center justify-center gap-1.5 text-[11px] text-zinc-400">
        <ShieldCheck className="w-3.5 h-3.5 text-zinc-500" />
        <span>Aislamiento multi-tenant protegido por RLS</span>
      </div>

      {/* If already authenticated alert */}
      {isAuthenticated && (
        <div className="mt-4 p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 text-center flex items-center justify-between">
          <span>Sesión activa como <strong>{primaryRole}</strong></span>
          <button
            type="button"
            onClick={() => redirectToRoleSurface(primaryRole)}
            className="underline font-medium hover:text-emerald-900"
          >
            Ir a mi panel →
          </button>
        </div>
      )}
    </div>
  );
}
