'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ResidentVisitCard } from './resident-visit-card';
import { ResidentRecurringVisitGroup } from './resident-recurring-visit-group';
import {
  listResidentVisits,
  RESIDENT_VISIT_PAGE_SIZE,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import { useResidentUnit } from './resident-unit-context';
import type { VisitResponse } from '../types/resident-visit-api';

type VisitTab = 'active' | 'history';

const tabs: { id: VisitTab; label: string }[] = [
  { id: 'active', label: 'Activas' },
  { id: 'history', label: 'Historial' },
];

interface VisitGroup {
  key: string;
  visits: VisitResponse[];
  isRecurring: boolean;
}

function timeOfDay(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'invalid';
  return `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
}

function groupVisits(visits: VisitResponse[]): VisitGroup[] {
  const groups: VisitGroup[] = [];
  const recurringGroups = new Map<string, VisitGroup>();

  visits.forEach((visit) => {
    if (!visit.recurrence) {
      groups.push({ key: visit.id, visits: [visit], isRecurring: false });
      return;
    }

    const key = JSON.stringify([
      visit.unitId,
      visit.visitorName.trim().toLowerCase(),
      visit.reason.trim().toLowerCase(),
      timeOfDay(visit.recurrence.validFrom),
      timeOfDay(visit.recurrence.validTo),
      timeOfDay(visit.recurrence.passWindow.validFrom),
      timeOfDay(visit.recurrence.passWindow.validTo),
    ]);
    const existingGroup = recurringGroups.get(key);
    if (existingGroup) {
      existingGroup.visits.push(visit);
      return;
    }

    const group: VisitGroup = {
      key: `recurring:${key}`,
      visits: [visit],
      isRecurring: true,
    };
    recurringGroups.set(key, group);
    groups.push(group);
  });

  return groups;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : 'No se pudieron cargar las visitas. Inténtalo nuevamente.';
}

export function ResidentVisits({ created = false }: { created?: boolean }) {
  const [tab, setTab] = useState<VisitTab>('active');
  const {
    selectedUnit,
    isLoading: isUnitsLoading,
    isError: isUnitsError,
    error: unitsError,
    refetch: refetchUnits,
  } = useResidentUnit();
  const unitId = selectedUnit?.id;
  const [feedback, setFeedback] = useState(
    created
      ? 'Visita preautorizada. El QR estará disponible durante su vigencia.'
      : '',
  );
  const visitsQuery = useInfiniteQuery({
    queryKey: residentVisitQueryKeys.list(unitId ?? ''),
    queryFn: ({ pageParam }) => {
      if (!unitId) throw new Error('No hay una unidad seleccionada.');
      return listResidentVisits({
        page: pageParam,
        pageSize: RESIDENT_VISIT_PAGE_SIZE,
        unitId,
      });
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.pageSize < lastPage.total
        ? lastPage.page + 1
        : undefined,
    retry: false,
    enabled: Boolean(unitId),
  });

  const allVisits = visitsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const activeVisits = allVisits.filter(
    (visit) => visit.status === 'programada' || visit.status === 'en_curso',
  );
  const historyVisits = allVisits.filter(
    (visit) =>
      visit.status === 'finalizada' ||
      visit.status === 'vencida' ||
      visit.status === 'cancelada',
  );
  const visibleVisits = tab === 'active' ? activeVisits : historyVisits;
  const visibleGroups = groupVisits(visibleVisits);
  return (
    <div className="space-y-5 px-4 pb-6 pt-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-heading)] text-2xl font-semibold tracking-tight">
          Visitas y Pases
        </h1>
      </header>

      {selectedUnit ? (
        <Link
          href="/resident/visits/new"
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#CA3500] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#9F2D00]"
        >
          <span className="text-lg leading-none">+</span>
          Preautorizar visita
        </Link>
      ) : (
        <div
          aria-disabled="true"
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#CA3500] px-4 text-sm font-semibold text-white opacity-50"
        >
          <span className="text-lg leading-none">+</span>
          Preautorizar visita
        </div>
      )}

      <div
        role="tablist"
        aria-label="Filtrar visitas"
        className="grid grid-cols-2 rounded-xl bg-[#F4F4F0] p-1"
      >
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            id={`visits-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="visits-panel"
            onClick={() => setTab(id)}
            className={`min-h-10 rounded-lg px-1 text-xs font-medium transition-colors ${
              tab === id
                ? 'bg-white text-[#0C0C09] shadow-sm'
                : 'text-[#5C5C4C]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <p
          role="status"
          className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-sm text-[#14532D]"
        >
          {feedback}
        </p>
      )}

      <section
        id="visits-panel"
        role="tabpanel"
        aria-labelledby={`visits-tab-${tab}`}
        className="space-y-3"
      >
        {isUnitsLoading ? (
          <p role="status" className="rounded-2xl border border-dashed border-[#D8D8D0] p-8 text-center text-sm text-[#5C5C4C]">
            Cargando tus unidades...
          </p>
        ) : isUnitsError ? (
          <div className="rounded-2xl border border-[#FECACA] bg-white p-5 text-center">
            <p role="alert" className="text-sm text-[#991B1B]">
              {unitsError instanceof Error
                ? unitsError.message
                : 'No se pudieron cargar tus unidades.'}
            </p>
            <button
              type="button"
              onClick={() => void refetchUnits()}
              className="mt-3 text-sm font-medium text-[#CA3500] underline"
            >
              Reintentar
            </button>
          </div>
        ) : !selectedUnit ? (
          <p role="status" className="rounded-2xl border border-dashed border-[#D8D8D0] p-8 text-center text-sm text-[#5C5C4C]">
            No hay una unidad asociada para consultar visitas.
          </p>
        ) : visitsQuery.isPending ? (
          <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-8 text-center text-sm text-[#5C5C4C]">
            Cargando visitas...
          </p>
        ) : visitsQuery.isError && allVisits.length === 0 ? (
          <div className="rounded-2xl border border-[#FECACA] bg-white p-5 text-center">
            <p role="alert" className="text-sm text-[#991B1B]">
              {getErrorMessage(visitsQuery.error)}
            </p>
            <button
              type="button"
              onClick={() => void visitsQuery.refetch()}
              className="mt-3 text-sm font-medium text-[#CA3500] underline"
            >
              Reintentar
            </button>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D8D8D0] p-8 text-center text-sm text-[#5C5C4C]">
            No hay visitas en esta sección.
            {visitsQuery.hasNextPage && (
              <p className="mt-2 text-xs text-[#77776D]">
                Puede haber más resultados en las siguientes páginas.
              </p>
            )}
          </div>
        ) : (
          visibleGroups.map((group) => {
            if (group.isRecurring) {
              return (
                <ResidentRecurringVisitGroup
                  key={group.key}
                  visits={group.visits}
                  showFeaturedPass={tab === 'active'}
                  onCancelled={setFeedback}
                />
              );
            }

            return group.visits.map((visit) => (
              <ResidentVisitCard
                key={visit.id}
                visit={visit}
                onCancelled={setFeedback}
              />
            ));
          })
        )}
      </section>

      {visitsQuery.isError && allVisits.length > 0 && (
        <p role="alert" className="rounded-xl bg-[#FEE2E2] px-3 py-2 text-sm text-[#991B1B]">
          {getErrorMessage(visitsQuery.error)}
        </p>
      )}

      {visitsQuery.hasNextPage && (
        <button
          type="button"
          onClick={() => void visitsQuery.fetchNextPage()}
          disabled={visitsQuery.isFetchingNextPage}
          className="flex h-11 w-full items-center justify-center rounded-xl border border-[#E8E8E3] bg-white text-sm font-semibold text-[#CA3500] disabled:opacity-50"
        >
          {visitsQuery.isFetchingNextPage ? 'Cargando visitas...' : 'Cargar más'}
        </button>
      )}
    </div>
  );
}
