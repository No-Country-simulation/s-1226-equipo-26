'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Clock3, QrCode, UserRound, X } from 'lucide-react';
import { Badge } from '@/shared/components/ui/badge';
import {
  cancelResidentVisit,
  listResidentVisitPasses,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import type { PassResponse, VisitResponse } from '../types/resident-visit-api';

export type PassDisplayStatus =
  | 'Vigente'
  | 'Aún no vigente'
  | 'Usado'
  | 'Cancelado'
  | 'Vencido';

const visitStatusLabels: Record<VisitResponse['status'], string> = {
  programada: 'Programada',
  en_curso: 'En curso',
  finalizada: 'Finalizada',
  vencida: 'Vencida',
  cancelada: 'Cancelada',
};

const visitStatusClasses: Record<VisitResponse['status'], string> = {
  programada: 'border-[#BBF7D0] bg-[#DCFCE7] text-[#14532D]',
  en_curso: 'border-[#BBF7D0] bg-[#DCFCE7] text-[#14532D]',
  finalizada: 'border-[#E8E8E3] bg-[#F4F4F0] text-[#5C5C4C]',
  vencida: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
  cancelada: 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]',
};

export const passStatusClasses: Record<PassDisplayStatus, string> = {
  Vigente: 'border-[#BBF7D0] bg-[#DCFCE7] text-[#14532D]',
  'Aún no vigente': 'border-[#BFDBFE] bg-[#DBEAFE] text-[#1E3A8A]',
  Usado: 'border-[#E8E8E3] bg-[#F4F4F0] text-[#5C5C4C]',
  Cancelado: 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]',
  Vencido: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
};

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function getPassDisplayStatus(pass: PassResponse, now: number): PassDisplayStatus {
  if (pass.status === 'usado') return 'Usado';
  if (pass.status === 'revocado') return 'Cancelado';
  if (pass.status === 'vencido') return 'Vencido';
  const validFrom = Date.parse(pass.validFrom);
  const validTo = Date.parse(pass.validTo);
  if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) return 'Vencido';
  if (validFrom > now) return 'Aún no vigente';
  if (validTo <= now) return 'Vencido';
  return 'Vigente';
}

export function canReconsultPass(pass: PassResponse, now: number) {
  return (
    pass.status === 'emitido' &&
    Date.parse(pass.validFrom) <= now &&
    now < Date.parse(pass.validTo)
  );
}

function getErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : 'No se pudo completar la solicitud. Inténtalo nuevamente.';
}

export function ResidentVisitCard({
  visit,
  onCancelled,
}: {
  visit: VisitResponse;
  onCancelled: (message: string) => void;
}) {
  const [passFeedback, setPassFeedback] = useState('');
  const router = useRouter();
  const queryClient = useQueryClient();
  const passesQuery = useQuery({
    queryKey: residentVisitQueryKeys.singlePass(visit.id),
    queryFn: () =>
      listResidentVisitPasses(visit.id, {
        page: 1,
        pageSize: 20,
      }),
    enabled: false,
    retry: false,
    staleTime: 0,
  });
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
          queryKey: residentVisitQueryKeys.singlePass(visit.id),
        }),
      ]);
      onCancelled('Visita cancelada y pases emitidos revocados.');
    },
  });

  const canCancel = visit.status === 'programada';
  const isRecurrentOccurrence = visit.recurrence !== null;

  async function openPassQr() {
    setPassFeedback('');
    const result = await passesQuery.refetch();
    if (result.isError) return;

    const now = Date.now();
    const activePass = result.data?.items.find((pass) =>
      canReconsultPass(pass, now),
    );
    if (activePass) {
      const query = new URLSearchParams({
        visitId: visit.id,
        passId: activePass.id,
      });
      router.push(
        `/resident/passes/${encodeURIComponent(activePass.id)}?${query.toString()}`,
      );
      return;
    }

    const pass = result.data?.items[0];
    if (!pass) {
      setPassFeedback('No hay un pase asociado a esta visita.');
      return;
    }

    const status = getPassDisplayStatus(pass, now);
    setPassFeedback(
      status === 'Aún no vigente'
        ? 'El QR estará disponible durante la vigencia del pase.'
        : 'El QR no está disponible porque el pase no está vigente.',
    );
  }

  return (
    <article className="rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F0] text-[#5C5C4C]">
            <UserRound aria-hidden="true" size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-semibold">{visit.visitorName}</h2>
            <p className="mt-0.5 text-xs text-[#5C5C4C]">
              {isRecurrentOccurrence ? 'Recurrente · ocurrencia' : 'Puntual'}
            </p>
          </div>
        </div>
        <Badge
          variant="outline"
          className={`shrink-0 ${visitStatusClasses[visit.status]}`}
        >
          {visitStatusLabels[visit.status]}
        </Badge>
      </div>

      <div className="mt-4 space-y-2 border-t border-[#F0F0EC] pt-3 text-sm text-[#5C5C4C]">
        <p className="flex items-center gap-2">
          <Clock3 aria-hidden="true" size={15} />
          {formatDateTime(visit.validFrom)} – {formatDateTime(visit.validTo)}
        </p>
        <p className="rounded-lg bg-[#F4F4F0] px-3 py-2 font-medium text-[#29291F]">
          <span className="text-[#5C5C4C]">Motivo: </span>
          {visit.reason}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void openPassQr()}
          disabled={passesQuery.isFetching}
          className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#CA3500] text-sm font-semibold text-white transition-colors hover:bg-[#9F2D00] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <QrCode aria-hidden="true" size={16} />
          {passesQuery.isFetching ? 'Buscando QR...' : 'Ver QR'}
        </button>
        {canCancel ? (
          <button
            type="button"
            onClick={() => cancelMutation.mutate()}
            disabled={cancelMutation.isPending}
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#E8E8E3] text-sm font-medium text-[#5C5C4C] disabled:opacity-50"
          >
            <X aria-hidden="true" size={16} />
            {cancelMutation.isPending ? 'Cancelando...' : 'Cancelar visita'}
          </button>
        ) : (
          <span className="flex h-10 items-center justify-center rounded-xl border border-[#E8E8E3] text-xs font-medium text-[#77776D]">
            No cancelable
          </span>
        )}
      </div>

      {cancelMutation.isError && (
        <p role="alert" className="mt-3 rounded-xl bg-[#FEE2E2] px-3 py-2 text-sm text-[#991B1B]">
          {getErrorMessage(cancelMutation.error)}
        </p>
      )}

      {passesQuery.isError && (
        <p role="alert" className="mt-3 rounded-xl bg-[#FEE2E2] px-3 py-2 text-sm text-[#991B1B]">
          {getErrorMessage(passesQuery.error)}
        </p>
      )}
      {passFeedback && (
        <p role="status" className="mt-3 rounded-xl bg-[#F4F4F0] px-3 py-2 text-sm text-[#5C5C4C]">
          {passFeedback}
        </p>
      )}
    </article>
  );
}
