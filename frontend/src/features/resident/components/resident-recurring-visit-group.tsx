'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { ChevronDown, QrCode, Share2 } from 'lucide-react';
import { Badge } from '@/shared/components/ui/badge';
import {
  canReconsultPass,
  getPassDisplayStatus,
  passStatusClasses,
} from './resident-visit-card';
import {
  cancelResidentVisit,
  getResidentPassPresentation,
  listResidentVisitPasses,
  RESIDENT_VISIT_PAGE_SIZE,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import type { PassResponse, VisitResponse } from '../types/resident-visit-api';

function formatCompactDate(value: string, includeYear = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' })
    .format(date)
    .replace('.', '');
  const dateParts = new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    ...(includeYear ? { year: 'numeric' as const } : {}),
  }).format(date);
  return `${weekday} ${dateParts}`;
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function getErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : 'No se pudo completar la solicitud. Inténtalo nuevamente.';
}

function isWithinPassWindow(visit: VisitResponse, now: number) {
  const window = visit.recurrence?.passWindow;
  if (!window) return false;
  const validFrom = Date.parse(window.validFrom);
  const validTo = Date.parse(window.validTo);
  return (
    Number.isFinite(validFrom) &&
    Number.isFinite(validTo) &&
    validFrom <= now &&
    now < validTo
  );
}

function isUpcoming(visit: VisitResponse, now: number) {
  const validFrom = Date.parse(visit.recurrence?.passWindow.validFrom ?? '');
  return Number.isFinite(validFrom) && validFrom > now;
}

function RecurringOccurrenceRow({
  visit,
  pass,
  now,
  onCancelled,
}: {
  visit: VisitResponse;
  pass: PassResponse;
  now: number;
  onCancelled: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const cancelMutation = useMutation({
    mutationFn: () => cancelResidentVisit(visit.id),
    onSuccess: async (cancelledVisit) => {
      queryClient.setQueryData(
        residentVisitQueryKeys.detail(visit.id),
        cancelledVisit,
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: residentVisitQueryKeys.list(visit.unitId),
        }),
        queryClient.invalidateQueries({
          queryKey: residentVisitQueryKeys.home(visit.unitId),
        }),
        queryClient.invalidateQueries({
          queryKey: residentVisitQueryKeys.groupedPasses(visit.id),
        }),
      ]);
      onCancelled('Fecha cancelada y pase revocado.');
    },
  });
  const status = getPassDisplayStatus(pass, now);
  const canManage = canReconsultPass(pass, now);
  const query = new URLSearchParams({
    visitId: visit.id,
    passId: pass.id,
  });

  return (
    <li className="flex flex-col gap-1.5 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm tabular-nums text-[#0C0C09]">
          {formatCompactDate(pass.validFrom, true)}
        </span>
        <Badge
          variant="outline"
          className={`h-6 shrink-0 px-2 text-xs font-medium ${passStatusClasses[status]}`}
        >
          {status}
        </Badge>
      </div>
      {canManage && (
        <div className="flex items-center gap-4 pt-0.5 text-sm">
          <Link
            href={`/resident/passes/${encodeURIComponent(pass.id)}?${query.toString()}`}
            className="font-medium text-[#CA3500] underline-offset-2 hover:underline"
          >
            Ver QR
          </Link>
          <button
            type="button"
            onClick={() => cancelMutation.mutate()}
            disabled={cancelMutation.isPending}
            className="font-medium text-[#B91C1C] underline-offset-2 hover:underline disabled:opacity-50"
          >
            {cancelMutation.isPending ? 'Cancelando...' : 'Cancelar fecha'}
          </button>
        </div>
      )}
      {cancelMutation.isError && (
        <p role="alert" className="text-xs text-[#991B1B]">
          {getErrorMessage(cancelMutation.error)}
        </p>
      )}
    </li>
  );
}

export function ResidentRecurringVisitGroup({
  visits,
  showFeaturedPass,
  onCancelled,
}: {
  visits: VisitResponse[];
  showFeaturedPass: boolean;
  onCancelled: (message: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [shareFeedback, setShareFeedback] = useState('');
  const orderedVisits = [...visits].sort(
    (a, b) => Date.parse(a.validFrom) - Date.parse(b.validFrom),
  );
  const featuredVisit = showFeaturedPass
    ? orderedVisits.find(
        (visit) =>
          (visit.status === 'programada' || visit.status === 'en_curso') &&
          isWithinPassWindow(visit, now),
      ) ??
      orderedVisits.find(
        (visit) =>
          (visit.status === 'programada' || visit.status === 'en_curso') &&
          isUpcoming(visit, now),
      )
    : undefined;
  const passQueries = useQueries({
    queries: orderedVisits.map((visit) => ({
      queryKey: residentVisitQueryKeys.groupedPasses(visit.id),
      queryFn: () =>
        listResidentVisitPasses(visit.id, {
          page: 1,
          pageSize: RESIDENT_VISIT_PAGE_SIZE,
        }),
      enabled: expanded || visit.id === featuredVisit?.id,
      retry: false,
    })),
  });
  const featuredIndex = featuredVisit
    ? orderedVisits.findIndex((visit) => visit.id === featuredVisit.id)
    : -1;
  const featuredPassQuery = featuredIndex >= 0 ? passQueries[featuredIndex] : undefined;
  const featuredPass = featuredPassQuery?.data?.items[0];
  const presentationQuery = useQuery({
    queryKey: residentVisitQueryKeys.presentation(
      featuredVisit?.id ?? '',
      featuredPass?.id ?? '',
    ),
    queryFn: () => {
      if (!featuredVisit || !featuredPass) {
        throw new Error('No se pudo identificar el pase destacado.');
      }
      return getResidentPassPresentation(featuredVisit.id, featuredPass.id);
    },
    enabled: Boolean(featuredVisit && featuredPass && canReconsultPass(featuredPass, now)),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const featuredPresentation = presentationQuery.data;
  const featuredIsCurrent =
    featuredPass !== undefined && canReconsultPass(featuredPass, now);

  useEffect(() => {
    if (!showFeaturedPass && !expanded) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [expanded, showFeaturedPass]);

  async function shareFeaturedPass() {
    if (!featuredPresentation || !featuredVisit) return;
    const text = `Pase de ${featuredVisit.visitorName}: ${featuredPresentation.manualCode}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: 'Pase de visita Ediflow', text });
        setShareFeedback('Pase compartido.');
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setShareFeedback('Información del pase copiada.');
      } else {
        setShareFeedback('Compartir no está disponible en este navegador.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setShareFeedback('No se pudo compartir el pase. Inténtalo nuevamente.');
    }
  }

  const recurrence = orderedVisits[0]?.recurrence;
  const timeFrom = recurrence?.passWindow.validFrom ?? orderedVisits[0]?.validFrom;
  const timeTo = recurrence?.passWindow.validTo ?? orderedVisits[0]?.validTo;
  const visitorName = orderedVisits[0]?.visitorName ?? 'Visitante';
  const reason = orderedVisits[0]?.reason ?? '';
  const visitCount = visits.length;

  return (
    <article className="rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold text-[#0C0C09]">{visitorName}</h2>
          <Badge
            variant="outline"
            className="border-[#F4C8B8] bg-[#FFF1E6] text-[#CA3500]"
          >
            Recurrente ({visitCount} {visitCount === 1 ? 'pase' : 'pases'})
          </Badge>
        </div>
        <p className="text-sm tabular-nums text-[#5C5C4C]">
          {timeFrom && timeTo
            ? `${formatTime(timeFrom)}–${formatTime(timeTo)} hs`
            : 'Horario no disponible'}
          {reason ? ` · ${reason}` : ''}
        </p>
      </header>

      {showFeaturedPass && featuredVisit && (
        <section className="mt-4 rounded-xl border border-[#E8E8E3] bg-[#FBFBF9] p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-mono text-sm tabular-nums text-[#0C0C09]">
              {formatCompactDate(
                featuredPass?.validFrom ?? featuredVisit.validFrom,
              )}
              {featuredIsCurrent && featuredPresentation
                ? ` · #${featuredPresentation.manualCode}`
                : ''}
            </span>
            {featuredPass ? (
              <Badge
                variant="outline"
                className={`h-6 shrink-0 px-2 text-xs font-medium ${passStatusClasses[getPassDisplayStatus(featuredPass, now)]}`}
              >
                {getPassDisplayStatus(featuredPass, now)}
              </Badge>
            ) : featuredPassQuery?.isPending ? (
              <span className="shrink-0 text-xs text-[#77776D]">Cargando...</span>
            ) : null}
          </div>

          {featuredPassQuery?.isError && (
            <p role="alert" className="mt-2 text-xs text-[#991B1B]">
              {getErrorMessage(featuredPassQuery.error)}
            </p>
          )}
          {presentationQuery.isError && (
            <p role="alert" className="mt-2 text-xs text-[#991B1B]">
              {getErrorMessage(presentationQuery.error)}
            </p>
          )}
          {featuredPass && featuredIsCurrent && featuredPresentation ? (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link
                href={`/resident/passes/${encodeURIComponent(featuredPass.id)}?${new URLSearchParams({ visitId: featuredVisit.id, passId: featuredPass.id }).toString()}`}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#CA3500] text-sm font-semibold text-white hover:bg-[#9F2D00]"
              >
                <QrCode aria-hidden="true" size={17} />
                Ver QR
              </Link>
              <button
                type="button"
                onClick={() => void shareFeaturedPass()}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#E8E8E3] bg-white text-sm font-medium text-[#0C0C09] hover:bg-[#F4F4F0]"
              >
                <Share2 aria-hidden="true" size={17} />
                Compartir
              </button>
            </div>
          ) : featuredPass && !featuredIsCurrent ? (
            <p className="mt-2 text-xs text-[#77776D]">
              Disponible durante su vigencia.
            </p>
          ) : null}
          {shareFeedback && (
            <p role="status" className="mt-2 text-xs text-[#5C5C4C]">
              {shareFeedback}
            </p>
          )}
        </section>
      )}

      <details
        className="mt-4 border-t border-[#E8E8E3] pt-3"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1 text-[#CA3500] [&::-webkit-details-marker]:hidden">
          <span className="font-medium">
            Ver los {visitCount} {visitCount === 1 ? 'pase' : 'pases'}
          </span>
          <ChevronDown aria-hidden="true" size={19} />
        </summary>

        <ul className="mt-3 divide-y divide-[#E8E8E3] rounded-xl border border-[#E8E8E3] bg-[#FBFBF9]">
          {orderedVisits.map((visit, index) => {
            const query = passQueries[index];
            if (query?.isPending) {
              return (
                <li key={visit.id} className="px-3 py-3 text-sm text-[#5C5C4C]">
                  {formatCompactDate(visit.validFrom, true)} · Cargando pase...
                </li>
              );
            }
            if (query?.isError) {
              return (
                <li key={visit.id} className="px-3 py-3">
                  <p role="alert" className="text-xs text-[#991B1B]">
                    {getErrorMessage(query.error)}
                  </p>
                  <button
                    type="button"
                    onClick={() => void query.refetch()}
                    className="mt-1 text-xs font-medium text-[#CA3500] underline"
                  >
                    Reintentar pase
                  </button>
                </li>
              );
            }
            const passes = query?.data?.items ?? [];
            if (passes.length === 0) {
              return (
                <li
                  key={visit.id}
                  className="flex items-center justify-between gap-3 px-3 py-3"
                >
                  <span className="text-sm text-[#0C0C09]">
                    {formatCompactDate(visit.validFrom, true)}
                  </span>
                  <Badge variant="outline" className="border-[#E8E8E3] bg-[#F4F4F0] text-[#5C5C4C]">
                    Sin pase
                  </Badge>
                </li>
              );
            }
            return passes.map((pass) => (
              <RecurringOccurrenceRow
                key={pass.id}
                visit={visit}
                pass={pass}
                now={now}
                onCancelled={onCancelled}
              />
            ));
          })}
        </ul>
      </details>
    </article>
  );
}
