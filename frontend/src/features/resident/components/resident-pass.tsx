'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { useResidentDemo } from '../context/resident-demo-context';

function formatCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

function isFinderCell(x: number, y: number, startX: number, startY: number) {
  const localX = x - startX;
  const localY = y - startY;

  if (localX < 0 || localX > 6 || localY < 0 || localY > 6) return false;
  return (
    localX === 0 ||
    localX === 6 ||
    localY === 0 ||
    localY === 6 ||
    (localX >= 2 && localX <= 4 && localY >= 2 && localY <= 4)
  );
}

function DemoQrCode() {
  const cells = Array.from({ length: 21 * 21 }, (_, index) => {
    const x = index % 21;
    const y = Math.floor(index / 21);
    const inFinder = [
      [0, 0],
      [14, 0],
      [0, 14],
    ].some(([startX, startY]) => x >= startX && x < startX + 7 && y >= startY && y < startY + 7);
    const dark = inFinder
      ? [
          isFinderCell(x, y, 0, 0),
          isFinderCell(x, y, 14, 0),
          isFinderCell(x, y, 0, 14),
        ].some(Boolean)
      : (x * 13 + y * 7 + x * y) % 5 < 2;

    return dark ? <rect key={index} x={x} y={y} width="1" height="1" /> : null;
  });

  return (
    <svg
      viewBox="0 0 21 21"
      role="img"
      aria-label="Código QR de demostración, no válido para ingreso"
      className="size-48"
      shapeRendering="crispEdges"
    >
      <rect width="21" height="21" fill="white" />
      <g fill="#0C0C09">{cells}</g>
    </svg>
  );
}

export function ResidentPass({ code }: { code: string }) {
  const { passes } = useResidentDemo();
  const passData = passes.find((pass) => pass.code === code);
  const demoPass = {
    date: '2026-12-18',
    visitorName: 'María Gómez',
    dateLabel: 'Hoy · 18/12/2026',
    startTime: '18:00',
    endTime: '22:00',
  };
  const displayedPass = passData ?? demoPass;
  const visitorName = displayedPass.visitorName;
  const dateLabel = displayedPass.dateLabel;
  const startTime = displayedPass.startTime;
  const endTime = displayedPass.endTime;
  const displayCode = formatCode(code);
  const [feedback, setFeedback] = useState('');

  async function sharePass() {
    const text = `Pase de ${visitorName}: ${displayCode} · ${dateLabel}`;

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
        <span className="inline-flex items-center gap-2 rounded-full bg-[#DCFCE7] px-3 py-1.5 text-xs font-semibold text-[#14532D]">
          <span className="size-2 rounded-full bg-[#15803D]" />
          Pase generado
        </span>
        <span className="font-mono text-xs font-medium text-[#5C5C4C]">Ediflow Pass</span>
      </header>

      <main className="flex flex-1 flex-col justify-center py-3">
        <article className="flex flex-col items-center gap-5 rounded-3xl border border-[#E8E8E3] bg-white p-5 text-center shadow-md">
          <div className="flex items-center justify-center rounded-2xl border border-[#E8E8E3] bg-white p-3 shadow-sm">
            <DemoQrCode />
          </div>
          <div className="w-full rounded-2xl border border-[#E8E8E3] bg-[#FBFBF9] px-4 py-3">
            <span className="block text-xs text-[#5C5C4C]">Código manual</span>
            <span className="mt-1 block font-mono text-2xl font-semibold tracking-[0.2em] text-[#CA3500] tabular-nums">
              {displayCode}
            </span>
          </div>
          <div>
            <h1 className="font-[family-name:var(--font-heading)] text-base font-semibold leading-6">
              {visitorName} · {dateLabel} · Unidad 402
            </h1>
            <p className="mt-2 text-sm leading-5 text-[#5C5C4C]">
              {dateLabel} · {startTime} - {endTime}
              <br />
              Mostrá este QR o dictá el código manual en portería de Torre Andes.
            </p>
          </div>
        </article>
        <p className="mt-3 text-center text-xs text-[#77776D]">
          Código y QR ilustrativos para esta demostración.
        </p>
      </main>

      <footer className="flex flex-col gap-2.5">
        {feedback && (
          <p role="status" className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-center text-sm text-[#14532D]">
            {feedback}
          </p>
        )}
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
