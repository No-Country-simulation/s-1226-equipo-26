'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  Check,
  Clock3,
  QrCode,
  Share2,
  UserRound,
  X,
} from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/shared/components/ui/accordion';
import { Badge } from '@/shared/components/ui/badge';
import { useResidentDemo } from '../context/resident-demo-context';
import type { ResidentVisitData, ResidentVisitPass } from '../types/resident-pass';

type VisitTab = 'active' | 'pending' | 'history';
type Visit = ResidentVisitData;

const activeVisits: Visit[] = [
  {
    id: 'maria',
    visitor: 'María Gómez',
    type: 'Puntual',
    date: 'Hoy',
    time: '18:00 - 22:00 hs',
    reason: 'Visita social / familiar',
    code: '482910',
  },
  {
    id: 'lucia',
    visitor: 'Lucía Fernández',
    type: 'Recurrente (5 pases)',
    date: 'Lun 28/12',
    time: '09:00–17:00 hs',
    reason: 'Limpieza / Cuidado',
    code: '482911',
    recurring: true,
  },
];

const demoRecurringPasses: ResidentVisitPass[] = [
  { date: 'Lun 28/12/2026', code: '482910', state: 'Usado' },
  { date: 'Mar 29/12/2026', code: '482911', state: 'Vigente' },
  { date: 'Mié 30/12/2026', code: '482912', state: 'Vigente' },
  { date: 'Jue 31/12/2026', code: '482913', state: 'Vigente' },
  { date: 'Vie 01/01/2027', code: '482914', state: 'Cancelado' },
];

const passStateClasses: Record<ResidentVisitPass['state'], string> = {
  Usado: 'border-[#E8E8E3] bg-[#F4F4F0] text-[#5C5C4C]',
  Vigente: 'border-[#BBF7D0] bg-[#DCFCE7] text-[#14532D]',
  Cancelado: 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]',
};

const tabs: { id: VisitTab; label: string }[] = [
  { id: 'active', label: 'Activas' },
  { id: 'pending', label: 'Pendientes' },
  { id: 'history', label: 'Historial' },
];

function formatCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

export function ResidentVisits() {
  const { visits: createdVisits } = useResidentDemo();
  const [tab, setTab] = useState<VisitTab>('active');
  const [cancelledIds, setCancelledIds] = useState<string[]>([]);
  const [cancelledPassCodes, setCancelledPassCodes] = useState<string[]>([]);
  const [selectedPassCode, setSelectedPassCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const currentActiveVisits = [...createdVisits, ...activeVisits].filter(
    (visit) => !cancelledIds.includes(visit.id),
  );

  const visibleVisits =
    tab === 'active'
      ? currentActiveVisits
      : tab === 'history'
        ? [
            {
              id: 'ana',
              visitor: 'Ana Ruiz',
              type: 'Puntual',
              date: '12 dic',
              time: '10:00 - 12:00 hs',
              reason: 'Visita',
              code: '391204',
            },
          ]
        : [];
  const tabCounts: Record<VisitTab, string> = {
    active: String(currentActiveVisits.length),
    pending: '1',
    history: '',
  };

  async function shareVisit(visit: Visit) {
    const text = `Pase de ${visit.visitor}: ${formatCode(visit.code)}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: 'Pase de visita', text });
        setFeedback('Pase compartido.');
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setFeedback('Código copiado para compartir.');
      } else {
        setFeedback('Compartir no está disponible en este navegador.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setFeedback('No se pudo compartir el pase. Inténtalo nuevamente.');
    }
  }

  function cancelVisit(id: string) {
    setCancelledIds((current) => [...current, id]);
    setFeedback('La visita se canceló en esta vista de demostración.');
  }

  function cancelPass(code: string) {
    setCancelledPassCodes((current) =>
      current.includes(code) ? current : [...current, code],
    );
    setSelectedPassCode(null);
    setFeedback('La fecha del pase se canceló en esta vista de demostración.');
  }

  return (
    <div className="space-y-5 px-4 pb-6 pt-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-heading)] text-2xl font-semibold tracking-tight">
          Visitas y Pases
        </h1>
      </header>

      <Link
        href="/resident/visits/new"
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#CA3500] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#9F2D00]"
      >
        <span className="text-lg leading-none">+</span>
        Preautorizar visita
      </Link>

      <div
        role="tablist"
        aria-label="Filtrar visitas"
        className="grid grid-cols-3 rounded-xl bg-[#F4F4F0] p-1"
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
            {label} {tabCounts[id] && <span>({tabCounts[id]})</span>}
          </button>
        ))}
      </div>

      {feedback && (
        <p role="status" className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-sm text-[#14532D]">
          {feedback}
        </p>
      )}

      <section
        id="visits-panel"
        role="tabpanel"
        aria-labelledby={`visits-tab-${tab}`}
        className="space-y-3"
      >
        {tab === 'pending' ? (
          <article className="rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
                <UserRound aria-hidden="true" size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold">Juan Pérez</h2>
                  <span className="rounded-full bg-[#FEF3C7] px-2 py-1 text-[11px] font-medium text-[#78350F]">
                    Pendiente
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#5C5C4C]">Solicitó ingreso · Técnico</p>
                <p className="mt-1 text-xs text-[#77776D]">Hoy · Torre Andes</p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setFeedback('Solicitud rechazada en esta vista de demostración.')}
                className="flex h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-[#E8E8E3] text-sm font-medium"
              >
                <X aria-hidden="true" size={16} /> Rechazar
              </button>
              <button
                type="button"
                onClick={() => setFeedback('Solicitud autorizada en esta vista de demostración.')}
                className="flex h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-[#CA3500] text-sm font-medium text-white"
              >
                <Check aria-hidden="true" size={16} /> Autorizar
              </button>
            </div>
          </article>
        ) : visibleVisits.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D8D8D0] p-8 text-center text-sm text-[#5C5C4C]">
            No hay visitas en esta sección.
          </div>
        ) : (
          visibleVisits.map((visit) => {
            const isCancelled = cancelledIds.includes(visit.id);
            const visitPasses = visit.passes ?? demoRecurringPasses;
            return (
              <article
                key={visit.id}
                className="rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F0] text-[#5C5C4C]">
                      <UserRound aria-hidden="true" size={20} />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate font-semibold">{visit.visitor}</h2>
                      <p className="mt-0.5 text-xs text-[#5C5C4C]">{visit.type}</p>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    isCancelled
                      ? 'bg-[#FEE2E2] text-[#991B1B]'
                      : 'bg-[#DCFCE7] text-[#14532D]'
                  }`}>
                    {isCancelled ? 'Cancelado' : 'Vigente'}
                  </span>
                </div>

                <div className="mt-4 space-y-2 border-t border-[#F0F0EC] pt-3 text-sm text-[#5C5C4C]">
                  <p className="flex items-center gap-2">
                    <Clock3 aria-hidden="true" size={15} /> {visit.date} · {visit.time}
                  </p>
                  <p className="rounded-lg bg-[#F4F4F0] px-3 py-2 text-sm font-medium text-[#29291F]">
                    <span className="text-[#5C5C4C]">Motivo: </span>
                    {visit.reason}
                  </p>
                </div>

                {visit.recurring ? (
                  <Accordion className="mt-3 overflow-hidden rounded-xl border-[#F4C8B8] bg-white">
                    <AccordionItem value={`passes-${visit.id}`} className="border-0">
                      <AccordionTrigger className="items-center border-0 bg-[#FFF1EB] px-3 py-2.5 text-sm font-semibold text-[#9F2D00] hover:no-underline">
                        <span className="flex items-center gap-1.5">
                          Ver los
                          <span className="rounded-full bg-[#CA3500] px-2 py-0.5 text-xs font-bold text-white">
                            {visitPasses.length}
                          </span>
                          pases
                        </span>
                      </AccordionTrigger>
                      <AccordionContent className="px-0">
                        <ul className="divide-y divide-[#E8E8E3] border-t border-[#E8E8E3]">
                          {visitPasses.map((pass) => {
                            const passState = cancelledPassCodes.includes(pass.code)
                              ? 'Cancelado'
                              : pass.state;
                            const canAccessPass = passState === 'Vigente';
                            const isSelected = selectedPassCode === pass.code;
                            const detailsId = `pass-actions-${pass.code}`;

                            return (
                              <li key={pass.code}>
                                <button
                                  type="button"
                                  aria-expanded={canAccessPass && isSelected}
                                  aria-controls={canAccessPass ? detailsId : undefined}
                                  disabled={!canAccessPass}
                                  onClick={() =>
                                    setSelectedPassCode((current) =>
                                      current === pass.code ? null : pass.code,
                                    )
                                  }
                                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left outline-none transition-colors enabled:hover:bg-[#FBFBF9] enabled:focus-visible:ring-2 enabled:focus-visible:ring-inset enabled:focus-visible:ring-[#CA3500] disabled:cursor-default"
                                >
                                  <span className="min-w-0">
                                    <span className="block text-sm leading-5 text-[#0C0C09]">
                                      {pass.date}
                                    </span>
                                    <span className="block font-mono text-xs font-semibold text-[#5C5C4C]">
                                      #{pass.code}
                                    </span>
                                  </span>
                                  <Badge
                                    variant="outline"
                                    className={`h-6 shrink-0 px-2 text-xs font-medium ${passStateClasses[passState]}`}
                                  >
                                    {passState === 'Vigente' && (
                                      <span className="mr-1.5 size-2 rounded-full bg-[#15803D]" />
                                    )}
                                    {passState}
                                  </Badge>
                                </button>
                                {canAccessPass && isSelected && (
                                  <div
                                    id={detailsId}
                                    className="flex items-center gap-4 px-3 pb-2.5 text-xs font-medium"
                                  >
                                    <Link
                                      href={`/resident/passes/${pass.code}`}
                                      className="text-[#CA3500] underline underline-offset-2"
                                    >
                                      Ver QR
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => cancelPass(pass.code)}
                                      className="text-[#CA3500] underline underline-offset-2"
                                    >
                                      Cancelar fecha
                                    </button>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                ) : (
                  <p className="mt-3 flex items-center justify-between rounded-xl border border-[#F4C8B8] bg-[#FFF7F2] px-3 py-2.5">
                    <span className="text-xs font-medium text-[#5C5C4C]">Código manual</span>
                    <span className="font-mono text-base font-bold tracking-wider text-[#9F2D00]">
                      {formatCode(visit.code)}
                    </span>
                  </p>
                )}

                {!visit.recurring && (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Link
                        href={`/resident/passes/${visit.code}`}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#CA3500] text-sm font-semibold text-white transition-colors hover:bg-[#9F2D00]"
                      >
                        <QrCode aria-hidden="true" size={16} />
                        Ver pase
                      </Link>
                      <button
                        type="button"
                        onClick={() => cancelVisit(visit.id)}
                        disabled={isCancelled || tab === 'history'}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#E8E8E3] text-sm font-medium text-[#5C5C4C] disabled:opacity-50"
                      >
                        <X aria-hidden="true" size={16} />
                        {isCancelled ? 'Cancelado' : 'Cancelar'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void shareVisit(visit)}
                      className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-[#CA3500]"
                    >
                      <Share2 aria-hidden="true" size={16} /> Compartir QR
                    </button>
                  </>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
