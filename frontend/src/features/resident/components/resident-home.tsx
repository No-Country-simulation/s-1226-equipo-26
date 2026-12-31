'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Building2,
  CalendarDays,
  Clock3,
  Package,
  QrCode,
  Wrench,
} from 'lucide-react';
import {
  listResidentDeliveries,
  residentDeliveryQueryKeys,
} from '../services/resident-deliveries';
import {
  listResidentVisits,
  RESIDENT_VISIT_PAGE_SIZE,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import {
  getResidentUnitLabel,
  useResidentUnit,
} from './resident-unit-context';

const cardClass = 'rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm';

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getErrorMessage(
  error: unknown,
  fallback = 'No se pudo cargar la próxima visita.',
) {
  return error instanceof Error && error.message
    ? error.message
    : fallback;
}

export function ResidentHome() {
  const [now, setNow] = useState(() => Date.now());
  const {
    selectedUnit,
    isLoading: isUnitsLoading,
    isError: isUnitsError,
    error: unitsError,
    refetch: refetchUnits,
  } = useResidentUnit();
  const unitId = selectedUnit?.id;
  const pendingDeliveriesQuery = useQuery({
    queryKey: residentDeliveryQueryKeys.home(unitId ?? ''),
    queryFn: () => {
      if (!unitId) throw new Error('No hay una unidad seleccionada.');
      return listResidentDeliveries({
        page: 1,
        pageSize: 1,
        unitId,
        view: 'pending',
      });
    },
    retry: false,
    enabled: Boolean(unitId),
  });
  const visitsQuery = useInfiniteQuery({
    queryKey: residentVisitQueryKeys.home(unitId ?? ''),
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
  const {
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
  } = visitsQuery;

  const visits = useMemo(
    () => visitsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [visitsQuery.data],
  );
  const nextVisit = useMemo(
    () =>
      visits
        .filter(
          (visit) =>
            (visit.status === 'programada' || visit.status === 'en_curso') &&
            Date.parse(visit.validTo) > now,
        )
        .sort(
          (a, b) => Date.parse(a.validFrom) - Date.parse(b.validFrom),
        )[0],
    [now, visits],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (
      hasNextPage &&
      !isFetchingNextPage &&
      !isError &&
      !nextVisit
    ) {
      void fetchNextPage();
    }
  }, [
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    nextVisit,
  ]);

  return (
    <div className="space-y-5 px-4 pb-6 pt-5">
      <section aria-labelledby="resident-actions-title">
        <h2 id="resident-actions-title" className="mb-3 text-base font-semibold">
          Acciones rápidas
        </h2>
        <div className="grid grid-cols-2 gap-2.5">
          {selectedUnit ? (
            <Link
              href="/resident/visits/new"
              className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-[#F4C8B8] bg-[#FFF7F2] px-3 text-center text-sm font-semibold text-[#9F2D00]"
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-white">
                <QrCode aria-hidden="true" size={21} />
              </span>
              Preautorizar QR
            </Link>
          ) : (
            <div
              aria-disabled="true"
              className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-3 text-center text-sm font-medium text-[#77776D] opacity-60"
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0]">
                <QrCode aria-hidden="true" size={21} />
              </span>
              Preautorizar QR
            </div>
          )}
          <div
            aria-disabled="true"
            title="No disponible todavía"
            className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-3 text-center text-sm font-medium text-[#77776D] opacity-60"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0]">
              <CalendarDays aria-hidden="true" size={21} />
            </span>
            Reservar espacio
          </div>
          <div
            aria-disabled="true"
            title="No disponible todavía"
            className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-3 text-center text-sm font-medium text-[#77776D] opacity-60"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0]">
              <Wrench aria-hidden="true" size={21} />
            </span>
            Reportar problema
          </div>
          <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-3 text-center text-sm font-medium text-[#29291F]">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0] text-[#5C5C4C]">
              <Building2 aria-hidden="true" size={21} />
            </span>
            <span className="font-semibold">Mi unidad</span>
            <span className="text-center text-xs text-[#5C5C4C]">
              {selectedUnit ? getResidentUnitLabel(selectedUnit) : 'Unidad no disponible'}
            </span>
          </div>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="pending-deliveries-title">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#92400E]">
            <Package aria-hidden="true" size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="pending-deliveries-title" className="font-semibold">
              Entregas pendientes
            </h2>
            {isUnitsLoading ? (
              <p className="mt-1 text-sm text-[#5C5C4C]">Cargando tus unidades...</p>
            ) : isUnitsError ? (
              <div className="mt-1">
                <p role="alert" className="text-sm text-[#991B1B]">
                  {getErrorMessage(
                    unitsError,
                    'No se pudieron cargar tus unidades.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => void refetchUnits()}
                  className="mt-2 text-sm font-medium text-[#CA3500] underline"
                >
                  Reintentar
                </button>
              </div>
            ) : !selectedUnit ? (
              <p className="mt-1 text-sm text-[#5C5C4C]">
                No hay una unidad asociada para consultar entregas.
              </p>
            ) : pendingDeliveriesQuery.isPending ? (
              <p role="status" className="mt-1 text-sm text-[#5C5C4C]">
                Buscando entregas...
              </p>
            ) : pendingDeliveriesQuery.isError ? (
              <div className="mt-1">
                <p role="alert" className="text-sm text-[#991B1B]">
                  {getErrorMessage(
                    pendingDeliveriesQuery.error,
                    'No se pudieron cargar las entregas pendientes.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => void pendingDeliveriesQuery.refetch()}
                  className="mt-2 text-sm font-medium text-[#CA3500] underline"
                >
                  Reintentar
                </button>
              </div>
            ) : pendingDeliveriesQuery.data.total > 0 ? (
              <>
                <p className="mt-1 text-sm text-[#5C5C4C]">
                  {pendingDeliveriesQuery.data.total}{' '}
                  {pendingDeliveriesQuery.data.total === 1
                    ? 'entrega pendiente'
                    : 'entregas pendientes'}
                </p>
                {pendingDeliveriesQuery.data.items[0] && (
                  <p className="mt-1 text-xs text-[#77776D]">
                    {[
                      pendingDeliveriesQuery.data.items[0].carrier,
                      pendingDeliveriesQuery.data.items[0].description ??
                        pendingDeliveriesQuery.data.items[0].type,
                    ]
                      .filter((value): value is string => Boolean(value))
                      .join(' · ')}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-[#5C5C4C]">
                No hay entregas pendientes.
              </p>
            )}
            {!isUnitsLoading && !isUnitsError && selectedUnit && (
              <Link
                href="/resident/deliveries"
                className="mt-2 inline-block text-sm font-medium text-[#CA3500] underline underline-offset-2"
              >
                Ver entregas
              </Link>
            )}
          </div>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="next-visit-title">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#15803D]">
            <QrCode aria-hidden="true" size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="next-visit-title" className="font-semibold">
              Próxima visita
            </h2>
            {isUnitsLoading ? (
              <p className="mt-1 text-sm text-[#5C5C4C]">Cargando tus unidades...</p>
            ) : isUnitsError ? (
              <div className="mt-1">
                <p role="alert" className="text-sm text-[#991B1B]">
                  {unitsError instanceof Error
                    ? unitsError.message
                    : 'No se pudieron cargar tus unidades.'}
                </p>
                <button
                  type="button"
                  onClick={() => void refetchUnits()}
                  className="mt-2 text-sm font-medium text-[#CA3500] underline"
                >
                  Reintentar
                </button>
              </div>
            ) : !selectedUnit ? (
              <p className="mt-1 text-sm text-[#5C5C4C]">
                No hay una unidad asociada para consultar visitas.
              </p>
            ) : visitsQuery.isPending || visitsQuery.isFetchingNextPage ? (
              <p className="mt-1 text-sm text-[#5C5C4C]">Buscando visitas...</p>
            ) : visitsQuery.isError ? (
              <div className="mt-1">
                <p role="alert" className="text-sm text-[#991B1B]">
                  {getErrorMessage(visitsQuery.error)}
                </p>
                <button
                  type="button"
                  onClick={() => void visitsQuery.refetch()}
                  className="mt-2 text-sm font-medium text-[#CA3500] underline"
                >
                  Reintentar
                </button>
              </div>
            ) : nextVisit ? (
              <>
                <p className="mt-1 text-sm text-[#5C5C4C]">
                  {nextVisit.visitorName}
                </p>
                <p className="mt-1 flex items-center gap-1 text-xs text-[#77776D]">
                  <Clock3 aria-hidden="true" size={13} />
                  {formatDateTime(nextVisit.validFrom)} –{' '}
                  {formatDateTime(nextVisit.validTo)}
                </p>
                <Link
                  href="/resident/visits"
                  className="mt-2 inline-block text-sm font-medium text-[#CA3500] underline underline-offset-2"
                >
                  Ver visitas
                </Link>
              </>
            ) : (
              <p className="mt-1 text-sm text-[#5C5C4C]">
                No hay próximas visitas.
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
