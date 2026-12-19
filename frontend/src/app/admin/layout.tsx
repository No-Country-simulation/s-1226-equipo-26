'use client';

import React from 'react';
import Link from 'next/link';
import { ShieldCheck, LayoutDashboard } from 'lucide-react';
import { RoleGuard } from '@/features/auth/guards/role-guard';
import { UserSessionBar } from '@/features/auth/components/user-session-bar';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={['admin']}>
      <div className="min-h-screen flex flex-col bg-zinc-50/50">
        {/* Top bar with tenant isolation */}
        <header className="bg-white border-b border-zinc-200 px-6 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <Link href="/admin" className="flex items-center gap-2 text-zinc-950 font-semibold text-base">
              <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center">
                <LayoutDashboard className="w-4 h-4" />
              </div>
              <span>Ediflow Admin</span>
            </Link>
            <div className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 text-xs font-medium border border-purple-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Consola de Administración</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <UserSessionBar />
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 flex flex-col">{children}</div>
      </div>
    </RoleGuard>
  );
}
