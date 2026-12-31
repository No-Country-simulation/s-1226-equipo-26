'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Camera, CheckCircle2 } from 'lucide-react';
import {
  getResidentDeliveryPickupCode,
  listResidentDeliveries,
  RESIDENT_DELIVERY_PAGE_SIZE,
  residentDeliveryQueryKeys,
} from '../services/resident-deliveries';
import type { ResidentDelivery } from '../types/resident-delivery-api';
import { getResidentUnitLabel, useResidentUnit } from './resident-unit-context';

type DeliveryTab = 'pending' | 'picked-up';

const deliveryStatusClasses = {
  recibido: 'bg-[#FEF3C7] text-[#78350F]',
  notificado: 'bg-[#DBEAFE] text-[#1E3A8A]',
  retirado: 'bg-[#DCFCE7] text-[#14532D]',
} as const;

function formatDateTime(value: string | null) {
  if (!value) return 'Fecha no disponible';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getDeliveryLabel(delivery: ResidentDelivery) {
  return [
    delivery.carrier,
    delivery.description ?? delivery.type,
  ].filter((value): value is string => Boolean(value)).join(' · ') || 'Entrega';
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function QueryError({
  error,
  fallback,
  onRetry,
}: {
  error: unknown;
  fallback: string;
  onRetry: () => void;
}) {
  return (
    <div>
      <p role="alert" className="text-sm text-[#991B1B]">
        {getErrorMessage(error, fallback)}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 text-sm font-medium text-[#CA3500] underline"
      >
        Reintentar
      </button>
    </div>
  );
}

function LoadMoreButton({
  isFetching,
  isError,
  onClick,
}: {
  isFetching: boolean;
  isError: boolean;
  onClick: () => void;
}) {
  return (
    <div className="space-y-2 text-center">
      {isError && (
        <p role="alert" className="text-sm text-[#991B1B]">
          No se pudieron cargar más entregas.
        </p>
      )}
      <button
        type="button"
        disabled={isFetching}
        onClick={onClick}
        className="rounded-lg px-4 py-2 text-sm font-medium text-[#CA3500] underline disabled:opacity-60"
      >
        {isFetching ? 'Cargando...' : isError ? 'Reintentar' : 'Cargar más'}
      </button>
    </div>
  );
}

function PendingDeliveryCard({ delivery }: { delivery: ResidentDelivery }) {
  const pickupCodeQuery = useQuery({
    queryKey: residentDeliveryQueryKeys.pickupCode(delivery.id),
    queryFn: () => getResidentDeliveryPickupCode(delivery.id),
    enabled: delivery.status !== 'retirado',
    retry: false,
    gcTime: 0,
  });
  const statusLabel =
    delivery.status === 'notificado' ? 'Notificado' : 'En portería';

  return (
    <article
      id={delivery.id}
      className="scroll-mt-32 flex flex-col gap-3 rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span
            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${deliveryStatusClasses[delivery.status]}`}
          >
            {statusLabel}
          </span>
          <h2 className="mt-1 font-semibold">{getDeliveryLabel(delivery)}</h2>
          <p className="mt-1 text-xs tabular-nums text-[#5C5C4C]">
            Recibido el {formatDateTime(delivery.receivedAt)}
          </p>
        </div>
        <div
          role="img"
          aria-label="Foto no disponible"
          className="flex size-16 shrink-0 flex-col items-center justify-center rounded-xl border border-[#E8E8E3] bg-[#FBFBF9] text-[#5C5C4C]"
        >
          <Camera aria-hidden="true" size={20} />
          <span className="mt-1 text-[10px]">Sin foto</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E8E8E3] bg-[#FBFBF9] px-3 py-2.5">
        <span className="text-xs font-medium text-[#5C5C4C]">Código de retiro</span>
        {pickupCodeQuery.isPending ? (
          <span role="status" className="text-xs text-[#5C5C4C]">
            Consultando...
          </span>
        ) : pickupCodeQuery.isError ? (
          <span className="text-xs text-[#991B1B]">No disponible</span>
        ) : (
          <span className="font-mono text-lg font-semibold tracking-wider text-[#CA3500] tabular-nums">
            #{pickupCodeQuery.data.pickupCode}
          </span>
        )}
      </div>
      {pickupCodeQuery.isError ? (
        <QueryError
          error={pickupCodeQuery.error}
          fallback="No se pudo cargar el código de retiro."
          onRetry={() => void pickupCodeQuery.refetch()}
        />
      ) : (
        <p className="text-xs text-[#5C5C4C]">
          Dictá este código al personal de portería para retirar el paquete.
        </p>
      )}
    </article>
  );
}

function RetiredDeliveryCard({ delivery }: { delivery: ResidentDelivery }) {
  const pickupMethod =
    delivery.pickupMethod === 'code'
      ? 'código'
      : delivery.pickupMethod === 'signature'
        ? 'firma'
        : undefined;

  return (
    <article className="flex items-start gap-3 rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#14532D]">
        <CheckCircle2 aria-hidden="true" size={20} />
      </span>
      <div className="min-w-0 space-y-1">
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${deliveryStatusClasses.retirado}`}
        >
          Retirado
        </span>
        <p className="text-sm text-[#0C0C09]">
          {getDeliveryLabel(delivery)} · Retirado el{' '}
          {formatDateTime(delivery.pickedUpAt)}
          {pickupMethod ? ` · Validado por ${pickupMethod}` : ''}
        </p>
      </div>
    </article>
  );
}

export function ResidentDeliveries() {
  const [tab, setTab] = useState<DeliveryTab>('pending');
  const {
    selectedUnit,
    isLoading: isUnitsLoading,
    isError: isUnitsError,
    error: unitsError,
    refetch: refetchUnits,
  } = useResidentUnit();
  const unitId = selectedUnit?.id;
  const pendingQuery = useInfiniteQuery({
    queryKey: residentDeliveryQueryKeys.list(unitId ?? '', 'pending'),
    queryFn: ({ pageParam }) => {
      if (!unitId) throw new Error('No hay una unidad seleccionada.');
      return listResidentDeliveries({
        page: pageParam,
        pageSize: RESIDENT_DELIVERY_PAGE_SIZE,
        unitId,
        view: 'pending',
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
  const pickedUpQuery = useInfiniteQuery({
    queryKey: residentDeliveryQueryKeys.list(unitId ?? '', 'picked-up'),
    queryFn: ({ pageParam }) => {
      if (!unitId) throw new Error('No hay una unidad seleccionada.');
      return listResidentDeliveries({
        page: pageParam,
        pageSize: RESIDENT_DELIVERY_PAGE_SIZE,
        unitId,
        status: 'retirado',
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

  const pendingDeliveries = useMemo(
    () => pendingQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [pendingQuery.data],
  );
  const pickedUpDeliveries = useMemo(
    () => pickedUpQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [pickedUpQuery.data],
  );
  const pendingCount = pendingQuery.data?.pages[0]?.total ?? 0;

  return (
    <div className="px-4 pb-6">
      <header className="sticky top-0 z-10 -mx-4 space-y-3 border-b border-[#E8E8E3] bg-[#FBFBF9] px-4 pb-3 pt-4">
        <div>
          <h1 className="font-[family-name:var(--font-heading)] text-xl font-semibold">
            Entregas
          </h1>
          <p className="mt-0.5 text-xs text-[#5C5C4C]">
            {selectedUnit ? getResidentUnitLabel(selectedUnit) : 'Unidad no disponible'}
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Estado de entregas"
          className="grid grid-cols-2 gap-1 rounded-xl bg-[#F4F4F0] p-1"
        >
          <button
            id="deliveries-tab-pending"
            type="button"
            role="tab"
            aria-selected={tab === 'pending'}
            aria-controls="deliveries-panel"
            onClick={() => setTab('pending')}
            className={`h-10 rounded-lg text-sm font-medium ${
              tab === 'pending'
                ? 'bg-white text-[#0C0C09] shadow-sm'
                : 'text-[#5C5C4C]'
            }`}
          >
            Pendientes ({pendingCount})
          </button>
          <button
            id="deliveries-tab-picked-up"
            type="button"
            role="tab"
            aria-selected={tab === 'picked-up'}
            aria-controls="deliveries-panel"
            onClick={() => setTab('picked-up')}
            className={`h-10 rounded-lg text-sm font-medium ${
              tab === 'picked-up'
                ? 'bg-white text-[#0C0C09] shadow-sm'
                : 'text-[#5C5C4C]'
            }`}
          >
            Retiradas
          </button>
        </div>
      </header>

      <section
        id="deliveries-panel"
        role="tabpanel"
        aria-labelledby={
          tab === 'pending' ? 'deliveries-tab-pending' : 'deliveries-tab-picked-up'
        }
        className="space-y-4 pt-4"
        aria-label={tab === 'pending' ? 'Entregas pendientes' : 'Entregas retiradas'}
      >
        {isUnitsLoading ? (
          <p role="status" className="text-sm text-[#5C5C4C]">
            Cargando tus unidades...
          </p>
        ) : isUnitsError ? (
          <QueryError
            error={unitsError}
            fallback="No se pudieron cargar tus unidades."
            onRetry={() => void refetchUnits()}
          />
        ) : !selectedUnit ? (
          <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-6 text-center text-sm text-[#5C5C4C]">
            No hay una unidad asociada para consultar entregas.
          </p>
        ) : tab === 'pending' ? (
          <>
            {pendingQuery.isPending ? (
              <p role="status" className="text-sm text-[#5C5C4C]">
                Cargando entregas pendientes...
              </p>
            ) : pendingQuery.isError ? (
              <QueryError
                error={pendingQuery.error}
                fallback="No se pudieron cargar las entregas pendientes."
                onRetry={() => void pendingQuery.refetch()}
              />
            ) : pendingDeliveries.length > 0 ? (
              <div className="space-y-3">
                {pendingDeliveries.map((delivery) => (
                  <PendingDeliveryCard key={delivery.id} delivery={delivery} />
                ))}
                {pendingQuery.hasNextPage && (
                  <LoadMoreButton
                    isFetching={pendingQuery.isFetchingNextPage}
                    isError={pendingQuery.isFetchNextPageError}
                    onClick={() => void pendingQuery.fetchNextPage()}
                  />
                )}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-6 text-center text-sm text-[#5C5C4C]">
                No hay entregas pendientes.
              </p>
            )}
            {pickedUpQuery.isError ? (
              <section className="space-y-2 border-t border-[#E8E8E3] pt-3">
                <h2 className="text-xs font-semibold text-[#5C5C4C]">
                  Retiradas recientes
                </h2>
                <QueryError
                  error={pickedUpQuery.error}
                  fallback="No se pudieron cargar las entregas retiradas."
                  onRetry={() => void pickedUpQuery.refetch()}
                />
              </section>
            ) : pickedUpQuery.isPending ? (
              <p role="status" className="text-xs text-[#5C5C4C]">
                Cargando retiradas recientes...
              </p>
            ) : (
              pickedUpDeliveries.length > 0 && (
                <section className="space-y-2 border-t border-[#E8E8E3] pt-3">
                  <h2 className="text-xs font-semibold text-[#5C5C4C]">
                    Retiradas recientes
                  </h2>
                  <RetiredDeliveryCard delivery={pickedUpDeliveries[0]} />
                </section>
              )
            )}
          </>
        ) : pickedUpQuery.isPending ? (
          <p role="status" className="text-sm text-[#5C5C4C]">
            Cargando entregas retiradas...
          </p>
        ) : pickedUpQuery.isError ? (
          <QueryError
            error={pickedUpQuery.error}
            fallback="No se pudieron cargar las entregas retiradas."
            onRetry={() => void pickedUpQuery.refetch()}
          />
        ) : pickedUpDeliveries.length > 0 ? (
          <div className="space-y-3">
            {pickedUpDeliveries.map((delivery) => (
              <RetiredDeliveryCard key={delivery.id} delivery={delivery} />
            ))}
            {pickedUpQuery.hasNextPage && (
              <LoadMoreButton
                isFetching={pickedUpQuery.isFetchingNextPage}
                isError={pickedUpQuery.isFetchNextPageError}
                onClick={() => void pickedUpQuery.fetchNextPage()}
              />
            )}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-6 text-center text-sm text-[#5C5C4C]">
            No hay entregas retiradas.
          </p>
        )}
      </section>
    </div>
  );
}
