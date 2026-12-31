'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, House, Package, QrCode, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { UserSessionBar } from '@/features/auth/components/user-session-bar';
import {
  getResidentUnitLabel,
  ResidentUnitProvider,
  useResidentUnit,
} from './resident-unit-context';

const navItems = [
  { label: 'Inicio', href: '/resident/home', icon: House },
  { label: 'Visitas', href: '/resident/visits', icon: QrCode },
  { label: 'Entregas', href: '/resident/deliveries', icon: Package },
];

function ResidentBottomNav() {
  const pathname = usePathname();
  const isVisitRoute = pathname.startsWith('/resident/visits');
  const isDeliveryRoute = pathname.startsWith('/resident/deliveries');

  return (
    <nav
      aria-label="Navegación principal"
      className="grid grid-cols-3 border-t border-[#E8E8E3] bg-white px-1 pb-[max(env(safe-area-inset-bottom),8px)] pt-2"
    >
      {navItems.map(({ label, href, icon: Icon }) => {
        const selected =
          (label === 'Inicio'
            ? pathname === '/resident/home'
            : label === 'Visitas'
              ? isVisitRoute || pathname.startsWith('/resident/passes')
              : isDeliveryRoute);
        const itemClass = `flex min-h-12 flex-col items-center justify-center gap-1 text-[10px] font-medium ${
          selected ? 'text-[#CA3500]' : 'text-[#77776D]'
        }`;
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

function ResidentMobileShellContent({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isPassPage = pathname.startsWith('/resident/passes/');
  const {
    units,
    selectedUnit,
    selectUnit,
    isLoading: isUnitsLoading,
    isError: isUnitsError,
    error: unitsError,
    refetch: refetchUnits,
  } = useResidentUnit();

  return (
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
          <div className="flex min-w-0 items-center gap-2">
            {units.length > 1 && (
              <label className="sr-only" htmlFor="resident-unit-selector">
                Unidad activa
              </label>
            )}
            {units.length > 1 && (
              <select
                id="resident-unit-selector"
                aria-label="Unidad activa"
                value={selectedUnit?.id ?? ''}
                onChange={(event) => selectUnit(event.target.value)}
                className="h-9 min-w-0 max-w-[145px] rounded-lg border border-[#E8E8E3] bg-white px-2 text-xs font-medium text-[#29291F]"
              >
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {getResidentUnitLabel(unit)}
                  </option>
                ))}
              </select>
            )}
            <details className="group relative shrink-0">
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

      {!isPassPage && (isUnitsLoading || isUnitsError || units.length === 0) && (
        <div className="shrink-0 px-4 pt-3">
          {isUnitsLoading ? (
            <p role="status" className="text-xs text-[#5C5C4C]">
              Cargando tus unidades...
            </p>
          ) : isUnitsError ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FEE2E2] px-3 py-2 text-xs text-[#991B1B]">
              <p role="alert">
                {unitsError instanceof Error
                  ? unitsError.message
                  : 'No se pudieron cargar tus unidades.'}
              </p>
              <button
                type="button"
                onClick={() => void refetchUnits()}
                className="shrink-0 font-semibold underline"
              >
                Reintentar
              </button>
            </div>
          ) : (
            <p role="status" className="rounded-xl bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E]">
              No tienes unidades asociadas para gestionar visitas.
            </p>
          )}
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      {!isPassPage && <ResidentBottomNav />}
    </div>
  );
}

export function ResidentMobileShell({ children }: { children: ReactNode }) {
  return (
    <ResidentUnitProvider>
      <ResidentMobileShellContent>{children}</ResidentMobileShellContent>
    </ResidentUnitProvider>
  );
}
