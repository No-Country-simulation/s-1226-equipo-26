'use client';

import React from 'react';
import Link from 'next/link';
import { Tablet, ShieldCheck } from 'lucide-react';
import { RoleGuard } from '@/features/auth/guards/role-guard';
import { UserSessionBar } from '@/features/auth/components/user-session-bar';

export default function PorteriaLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={['porter']}>
      <div className="min-h-screen flex flex-col bg-[#FBFBF9]" style={{ fontFamily: 'var(--font-geist-sans), Arial, sans-serif' }}>
        <header className="bg-white border-b border-zinc-200 px-4 py-3 flex flex-wrap gap-3 items-center justify-between shrink-0 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/porteria" className="flex items-center gap-2 text-zinc-950 font-semibold text-base">
              <div className="w-10 h-10 rounded-xl bg-[#CA3500] text-white flex items-center justify-center">
                <Tablet className="w-4 h-4" />
              </div>
              <span>Ediflow Portería</span>
            </Link>
            <div className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-xs font-medium border border-amber-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Consola Tablet de Control de Acceso</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <Link href="/porteria/deliveries" className="inline-flex min-h-11 items-center rounded-lg border border-zinc-200 px-3 text-sm font-medium">Entregas</Link>
            <UserSessionBar />
          </div>
        </header>

        <div className="flex-1 flex flex-col">{children}</div>
      </div>
    </RoleGuard>
  );
}
