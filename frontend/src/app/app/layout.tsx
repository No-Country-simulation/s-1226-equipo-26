'use client';

import React from 'react';
import Link from 'next/link';
import { Smartphone, ShieldCheck } from 'lucide-react';
import { RoleGuard } from '@/features/auth/guards/role-guard';
import { UserSessionBar } from '@/features/auth/components/user-session-bar';

export default function ResidenteLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={['resident']}>
      <div className="min-h-screen flex flex-col bg-zinc-50/50">
        <header className="bg-white border-b border-zinc-200 px-4 md:px-6 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Link href="/app" className="flex items-center gap-2 text-zinc-950 font-semibold text-base">
              <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                <Smartphone className="w-4 h-4" />
              </div>
              <span>Ediflow Residente</span>
            </Link>
            <div className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-xs font-medium border border-blue-200">
              <ShieldCheck className="w-3 h-3" />
              <span>App PWA</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <UserSessionBar />
          </div>
        </header>

        <div className="flex-1 flex flex-col">{children}</div>
      </div>
    </RoleGuard>
  );
}
