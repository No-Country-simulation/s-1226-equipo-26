'use client';

import React, { Suspense } from 'react';
import { LoaderCircle } from 'lucide-react';
import { RoleGuard } from '@/features/auth/guards/role-guard';
import { ResidentMobileShell } from '@/features/resident/components/resident-mobile-shell';

export default function ResidentLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="flex min-h-[60vh] items-center justify-center gap-2 text-sm text-[#5C5C4C]"
        >
          <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
          <span>Cargando módulo residente…</span>
        </div>
      }
    >
      <RoleGuard allowedRoles={['resident']}>
        <ResidentMobileShell>{children}</ResidentMobileShell>
      </RoleGuard>
    </Suspense>
  );
}
