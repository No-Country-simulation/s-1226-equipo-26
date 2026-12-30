'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  Bell,
  CalendarDays,
  ClipboardList,
  House,
  PackageCheck,
  QrCode,
  UserRound,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { UserSessionBar } from '@/features/auth/components/user-session-bar';
import { ResidentDemoProvider } from '../context/resident-demo-context';

const navItems = [
  { label: 'Inicio', href: '/resident/home', icon: House, active: true },
  { label: 'Visitas', href: '/resident/visits', icon: QrCode, active: true },
  { label: 'Entregas', href: '/resident/deliveries', icon: PackageCheck, active: true },
  { label: 'Reservas', icon: CalendarDays, active: false },
  { label: 'Tickets', icon: ClipboardList, active: false },
];

function ResidentBottomNav() {
  const pathname = usePathname();
  const isVisitRoute = pathname.startsWith('/resident/visits');
  const isDeliveryRoute = pathname.startsWith('/resident/deliveries');

  return (
    <nav
      aria-label="Navegación principal"
      className="grid grid-cols-5 border-t border-[#E8E8E3] bg-white px-1 pb-[max(env(safe-area-inset-bottom),8px)] pt-2"
    >
      {navItems.map(({ label, href, icon: Icon, active }) => {
        const selected =
          active &&
          (label === 'Inicio'
            ? pathname === '/resident/home'
            : label === 'Visitas'
              ? isVisitRoute || pathname.startsWith('/resident/passes')
              : label === 'Entregas' && isDeliveryRoute);
        const itemClass = `flex min-h-12 flex-col items-center justify-center gap-1 text-[10px] font-medium ${
          selected ? 'text-[#CA3500]' : 'text-[#77776D]'
        }`;

        if (!active || !href) {
          return (
            <span
              key={label}
              aria-disabled="true"
              title={`${label} próximamente`}
              className={`${itemClass} opacity-50`}
            >
              <Icon aria-hidden="true" size={19} />
              {label}
            </span>
          );
        }

        return (
          <Link
            key={label}
            href={href}
            aria-current={selected ? 'page' : undefined}
            className={itemClass}
          >
            <Icon aria-hidden="true" size={19} strokeWidth={selected ? 2.4 : 1.8} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

export function ResidentMobileShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isPassPage = pathname.startsWith('/resident/passes/');

  return (
    <ResidentDemoProvider>
      <div className="mx-auto flex h-dvh min-h-0 w-full max-w-[430px] flex-col overflow-hidden bg-[#FBFBF9] text-[#0C0C09] shadow-xl">
        {!isPassPage && (
          <header className="z-10 flex shrink-0 items-center justify-between border-b border-[#E8E8E3] bg-white px-5 py-3">
            <Link
              href="/resident/home"
              className="flex items-center gap-2 font-semibold text-[#0C0C09]"
            >
              <span className="flex size-8 items-center justify-center rounded-lg bg-[#CA3500] text-white">
                <Building2 aria-hidden="true" size={17} />
              </span>
              <span className="font-[family-name:var(--font-heading)] text-base">Ediflow</span>
            </Link>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Notificaciones"
                className="relative flex size-10 items-center justify-center rounded-full border border-[#E8E8E3] bg-white text-[#5C5C4C] transition-colors hover:bg-[#FBFBF9]"
              >
                <Bell aria-hidden="true" size={19} />
                <span className="absolute right-2 top-2 size-2 rounded-full bg-[#CA3500]" />
              </button>
              <details className="group relative">
                <summary
                  aria-label="Abrir opciones de cuenta"
                  className="flex size-10 cursor-pointer list-none items-center justify-center rounded-full border border-[#E8E8E3] bg-white text-[#5C5C4C] transition-colors hover:bg-[#FBFBF9] [&::-webkit-details-marker]:hidden"
                >
                  <UserRound aria-hidden="true" size={19} />
                </summary>
                <div className="absolute right-0 top-12 z-50 w-[calc(100vw-2rem)] max-w-[380px] rounded-xl bg-white shadow-xl">
                  <UserSessionBar />
                </div>
              </details>
            </div>
          </header>
        )}

        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
        {!isPassPage && <ResidentBottomNav />}
      </div>
    </ResidentDemoProvider>
  );
}
