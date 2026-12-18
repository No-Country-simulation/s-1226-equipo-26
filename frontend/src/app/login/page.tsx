'use client';

import React, { useState, Suspense } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { LoginForm } from '@/features/auth/components/login-form';

function LoginContent() {
  const [toggleError, setToggleError] = useState(false);

  return (
    <div className="min-h-screen flex flex-col justify-between bg-zinc-50/60">
      {/* Header - Wireframe Top Bar (Figma Frame 19:4) */}
      <header className="bg-white border-b border-zinc-200 px-6 h-14 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors mr-1"
            title="Volver al inicio"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded text-[11px] font-mono font-medium text-zinc-900 tracking-wide">
            [1. LOGIN]
          </div>
          <span className="text-xs text-zinc-500 hidden sm:inline">
            Wireframe · Flujo de autenticación Ediflow
          </span>
        </div>

        {process.env.NODE_ENV === 'development' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setToggleError((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-md text-xs font-medium text-zinc-800 transition-colors"
            >
              <AlertCircle className="w-3.5 h-3.5 text-zinc-500" />
              <span>Alternar estado error [1a]</span>
            </button>
          </div>
        )}
      </header>

      {/* Main - Centered Login Card (Figma Frame 19:16) */}
      <main className="flex-1 flex items-center justify-center p-4 md:p-8">
        <LoginForm forcedError={toggleError} />
      </main>

      {/* Footer */}
      <footer className="py-4 border-t border-zinc-200/80 text-center text-xs text-zinc-400">
        <p>EdiFlow © 2026 · Sistema Multi-Superficie de Gestión Edilicia</p>
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-zinc-50">
          <Loader2 className="w-6 h-6 animate-spin text-zinc-800" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
