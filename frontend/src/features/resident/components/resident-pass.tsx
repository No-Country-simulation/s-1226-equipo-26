'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Share2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  getResidentPassPresentation,
  getResidentVisit,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import type { PassResponse } from '../types/resident-visit-api';

function formatCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

function isCurrentlyValid(pass: PassResponse, now: number) {
  const validFrom = Date.parse(pass.validFrom);
  const validTo = Date.parse(pass.validTo);
  return (
    pass.status === 'emitido' &&
    Number.isFinite(validFrom) &&
    Number.isFinite(validTo) &&
    validFrom <= now &&
    now < validTo
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'medium',
  }).format(date);
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Hora no disponible';
  return new Intl.DateTimeFormat('es-AR', {
    timeStyle: 'short',
  }).format(date);
}

function getErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : 'No se pudo consultar el pase. Inténtalo nuevamente.';
}

export function ResidentPass({
  visitId,
  passId,
}: {
  visitId?: string;
  passId?: string;
}) {
  const hasRequestIds = Boolean(visitId && passId);
  const [now, setNow] = useState(() => Date.now());
  const presentationQuery = useQuery({
    queryKey: residentVisitQueryKeys.presentation(visitId ?? '', passId ?? ''),
    queryFn: () => {
      if (!visitId || !passId) {
        throw new Error('Faltan los identificadores de la visita o del pase.');
      }
      return getResidentPassPresentation(visitId, passId);
    },
    enabled: hasRequestIds,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const visitQuery = useQuery({
    queryKey: residentVisitQueryKeys.detail(visitId ?? ''),
    queryFn: () => {
      if (!visitId) throw new Error('Falta el identificador de la visita.');
      return getResidentVisit(visitId);
    },
    enabled: hasRequestIds,
    retry: false,
    staleTime: 0,
  });
  const presentation = presentationQuery.data;
  const currentPresentation =
    presentation && isCurrentlyValid(presentation.pass, now) ? presentation : null;
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!presentation) return;
    const expiresAt = Date.parse(presentation.pass.validTo);
    if (!Number.isFinite(expiresAt)) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, expiresAt - Date.now()) + 1,
    );
    return () => window.clearTimeout(timer);
  }, [presentation]);

  async function sharePass() {
    if (!currentPresentation) return;
    const manualCode = formatCode(currentPresentation.manualCode);
    const text = `Pase de ${visitQuery.data?.visitorName ?? '-'}: ${manualCode}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: 'Pase de visita Ediflow', text });
        setFeedback('Pase compartido.');
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setFeedback('Información del pase copiada.');
      } else {
        setFeedback('Compartir no está disponible en este navegador.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setFeedback('No se pudo compartir el pase. Inténtalo nuevamente.');
    }
  }

  return (
    <div className="flex min-h-full flex-col justify-between gap-5 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-5">
      <header className="flex items-center justify-between gap-3">
        <span
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${
            currentPresentation
              ? 'bg-[#DCFCE7] text-[#14532D]'
              : 'bg-[#F4F4F0] text-[#5C5C4C]'
          }`}
        >
          <span
            className={`size-2 rounded-full ${
              currentPresentation ? 'bg-[#15803D]' : 'bg-[#77776D]'
            }`}
          />
          {!hasRequestIds
            ? 'Pase no disponible'
            : presentationQuery.isPending
              ? 'Verificando pase'
              : currentPresentation
                ? 'Pase vigente'
                : 'Pase no disponible'}
        </span>
      </header>

      <main className="flex flex-1 flex-col justify-center py-3">
        {!hasRequestIds ? (
          <p role="status" className="rounded-xl border border-[#E8E8E3] bg-white p-5 text-center text-sm text-[#5C5C4C]">
            No se puede mostrar este pase. Ábrelo desde el listado de visitas.
          </p>
        ) : presentationQuery.isPending ? (
          <p className="rounded-xl border border-[#E8E8E3] bg-white p-5 text-center text-sm text-[#5C5C4C]">
            Verificando vigencia del pase...
          </p>
        ) : presentationQuery.isError ? (
          <div className="rounded-xl border border-[#FECACA] bg-white p-5 text-center">
            <p role="alert" className="text-sm text-[#991B1B]">
              {getErrorMessage(presentationQuery.error)}
            </p>
            <button
              type="button"
              onClick={() => void presentationQuery.refetch()}
              className="mt-3 text-sm font-medium text-[#CA3500] underline"
            >
              Reintentar
            </button>
          </div>
        ) : !currentPresentation ? (
          <p role="status" className="rounded-xl border border-[#FDE68A] bg-white p-5 text-center text-sm text-[#92400E]">
            {presentation
              ? `Pase del ${formatDate(presentation.pass.validFrom)}. No está vigente; no se puede mostrar su QR ni código manual.`
              : 'El pase no está disponible; no se puede mostrar su QR ni código manual.'}
          </p>
        ) : (
          <article className="flex flex-col items-center gap-5 rounded-3xl border border-[#E8E8E3] bg-white p-5 text-center shadow-md">
            <div className="flex items-center justify-center rounded-2xl border border-[#E8E8E3] bg-white p-3 shadow-sm">
              <QRCodeSVG
                value={currentPresentation.qrToken}
                size={192}
                level="M"
                title="Código QR de acceso"
                role="img"
                aria-label="Código QR de acceso"
              />
            </div>
            <div className="w-full rounded-2xl border border-[#E8E8E3] bg-[#FBFBF9] px-4 py-3">
              <span className="block text-xs text-[#5C5C4C]">Código manual</span>
              <span className="mt-1 block font-mono text-2xl font-semibold tracking-[0.2em] text-[#CA3500] tabular-nums">
                {formatCode(currentPresentation.manualCode)}
              </span>
            </div>
            <div>
              <h1 className="font-[family-name:var(--font-heading)] text-base font-semibold leading-6">
                {visitQuery.data?.visitorName ?? '-'} ·{' '}
                {formatDate(currentPresentation.pass.validFrom)} · Unidad -
              </h1>
              <p className="mt-2 text-sm leading-5 text-[#5C5C4C]">
                {formatTime(currentPresentation.pass.validFrom)} –{' '}
                {formatTime(currentPresentation.pass.validTo)}
                <br />
                Mostrá este QR o dictá el código manual en portería.
              </p>
            </div>
          </article>
        )}
        {hasRequestIds && visitQuery.isError && (
          <p role="alert" className="mt-3 text-xs text-[#991B1B]">
            No se pudo cargar el detalle de la visita: {getErrorMessage(visitQuery.error)}
          </p>
        )}
      </main>

      <footer className="flex flex-col gap-2.5">
        {feedback && (
          <p role="status" className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-center text-sm text-[#14532D]">
            {feedback}
          </p>
        )}
        {currentPresentation && (
          <button
            type="button"
            onClick={() => void sharePass()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#CA3500] text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#9F2D00]"
          >
            {feedback === 'Pase compartido.' ? (
              <Check aria-hidden="true" size={19} />
            ) : (
              <Share2 aria-hidden="true" size={19} />
            )}
            Compartir pase
          </button>
        )}
        <Link
          href="/resident/visits"
          className="flex h-12 w-full items-center justify-center rounded-xl border border-[#E8E8E3] bg-white text-sm font-semibold text-[#0C0C09]"
        >
          Volver
        </Link>
      </footer>
    </div>
  );
}
