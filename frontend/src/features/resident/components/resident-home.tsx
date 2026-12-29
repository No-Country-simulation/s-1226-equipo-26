'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ArrowRight,
  Bell,
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  PackageCheck,
  QrCode,
  Ticket,
  Wrench,
  X,
} from 'lucide-react';

const cardClass = 'rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm';

export function ResidentHome() {
  const [requestState, setRequestState] = useState<'pending' | 'approved' | 'rejected'>('pending');

  return (
    <div className="space-y-5 px-4 pb-6 pt-5">
      <section className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-[#5C5C4C]">Torre Andes · Unidad 402</p>
          <h1 className="mt-1 font-[family-name:var(--font-heading)] text-2xl font-semibold tracking-tight">
            Hola, Exequiel
          </h1>
        </div>
        <button
          type="button"
          aria-label="Notificaciones"
          className="relative flex size-10 shrink-0 items-center justify-center rounded-full border border-[#E8E8E3] bg-white text-[#5C5C4C]"
        >
          <Bell aria-hidden="true" size={19} />
          <span className="absolute right-2 top-2 size-2 rounded-full bg-[#CA3500]" />
        </button>
      </section>

      <section className="rounded-2xl bg-[#CA3500] p-5 text-white shadow-sm">
        <div className="flex items-center gap-2 text-sm text-white/80">
          <Building2 aria-hidden="true" size={16} />
          Mi unidad
        </div>
        <div className="mt-4 flex items-end justify-between">
          <div>
            <p className="text-xs text-white/75">Torre Andes</p>
            <p className="mt-0.5 text-2xl font-semibold">Unidad 402</p>
          </div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium">
            Activa
          </span>
        </div>
        <Link
          href="/resident/visits"
          className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-white/90"
        >
          Ver actividad <ArrowRight aria-hidden="true" size={15} />
        </Link>
      </section>

      <section aria-labelledby="resident-actions-title">
        <h2 id="resident-actions-title" className="mb-3 text-base font-semibold">
          Acciones rápidas
        </h2>
        <div className="grid grid-cols-3 gap-2.5">
          <Link
            href="/resident/visits/new"
            className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border border-[#F4C8B8] bg-[#FFF7F2] px-2 text-center text-xs font-semibold text-[#9F2D00]"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-white">
              <QrCode aria-hidden="true" size={21} />
            </span>
            Preautorizar visita
          </Link>
          <div
            aria-disabled="true"
            title="Reservas próximamente"
            className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-2 text-center text-xs font-medium text-[#77776D] opacity-60"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0]">
              <CalendarDays aria-hidden="true" size={21} />
            </span>
            Reservar espacio
          </div>
          <div
            aria-disabled="true"
            title="Tickets próximamente"
            className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border border-[#E8E8E3] bg-white px-2 text-center text-xs font-medium text-[#77776D] opacity-60"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#F4F4F0]">
              <Wrench aria-hidden="true" size={21} />
            </span>
            Reportar problema
          </div>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="porter-request-title">
        <div className="flex items-center justify-between gap-2">
          <h2 id="porter-request-title" className="font-semibold">
            Solicitud en portería
          </h2>
          <span className="rounded-full bg-[#FEF3C7] px-2.5 py-1 text-[11px] font-medium text-[#78350F]">
            {requestState === 'pending'
              ? 'Requiere acción'
              : requestState === 'approved'
                ? 'Autorizado'
                : 'Rechazado'}
          </span>
        </div>
        {requestState === 'pending' ? (
          <>
            <p className="mt-3 text-sm font-medium">Juan Pérez solicita ingresar</p>
            <p className="mt-1 text-sm text-[#5C5C4C]">Motivo: Técnico</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRequestState('rejected')}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#E8E8E3] text-sm font-medium text-[#5C5C4C]"
              >
                <X aria-hidden="true" size={16} /> Rechazar
              </button>
              <button
                type="button"
                onClick={() => setRequestState('approved')}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#CA3500] text-sm font-medium text-white"
              >
                <Check aria-hidden="true" size={16} /> Autorizar
              </button>
            </div>
          </>
        ) : (
          <p role="status" className="mt-3 text-sm text-[#5C5C4C]">
            La solicitud de Juan Pérez fue {requestState === 'approved' ? 'autorizada' : 'rechazada'}.
          </p>
        )}
      </section>

      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F0] text-[#5C5C4C]">
            <PackageCheck aria-hidden="true" size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Delivery pendiente</h2>
              <span className="rounded-full bg-[#DBEAFE] px-2 py-1 text-[11px] font-medium text-[#1E3A8A]">
                1 paquete
              </span>
            </div>
            <p className="mt-1 text-sm text-[#5C5C4C]">Mercado Libre · Código #8492</p>
            <p className="mt-1 text-xs text-[#77776D]">En portería</p>
          </div>
        </div>
      </section>

      <section className={cardClass}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#15803D]">
              <QrCode aria-hidden="true" size={19} />
            </span>
            <div>
              <h2 className="font-semibold">Próxima visita activa</h2>
              <p className="mt-0.5 text-xs text-[#5C5C4C]">María Gómez · Hoy 18:00–22:00</p>
            </div>
          </div>
          <Link
            href="/resident/passes/482910"
            aria-label="Ver pase QR de María Gómez"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#CA3500]"
          >
            <ChevronRight aria-hidden="true" size={20} />
          </Link>
        </div>
      </section>

      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F0] text-[#5C5C4C]">
            <CalendarDays aria-hidden="true" size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Próxima reserva</h2>
              <span className="text-xs font-medium text-[#15803D]">Confirmada</span>
            </div>
            <p className="mt-1 text-sm text-[#5C5C4C]">SUM Principal · Sáb 20:00 hs</p>
            <p className="mt-1 text-xs text-[#77776D]">12/25 invitados</p>
          </div>
        </div>
      </section>

      <Link
        href="/resident/visits"
        className={`${cardClass} flex items-center gap-3`}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
          <Ticket aria-hidden="true" size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Ticket abierto</span>
          <span className="mt-0.5 block truncate text-sm text-[#5C5C4C]">
            Filtración cocina · En revisión
          </span>
        </span>
        <CircleAlert aria-hidden="true" className="text-[#B45309]" size={17} />
      </Link>

      <p className="flex items-center justify-center gap-1 pb-1 text-xs text-[#77776D]">
        <Clock3 aria-hidden="true" size={13} />
        Información de muestra
      </p>
    </div>
  );
}
