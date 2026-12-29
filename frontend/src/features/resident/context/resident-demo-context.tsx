'use client';

import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import type {
  CreateResidentPreauthorization,
  ResidentPassData,
  ResidentVisitData,
} from '../types/resident-pass';

interface ResidentDemoContextValue {
  visits: ResidentVisitData[];
  passes: ResidentPassData[];
  createPreauthorization: (input: CreateResidentPreauthorization) => ResidentVisitData;
}

const ResidentDemoContext = createContext<ResidentDemoContextValue | null>(null);

export function ResidentDemoProvider({ children }: { children: ReactNode }) {
  const [visits, setVisits] = useState<ResidentVisitData[]>([]);
  const [passes, setPasses] = useState<ResidentPassData[]>([]);
  const nextPassCode = useRef(482915);

  function createPreauthorization(input: CreateResidentPreauthorization) {
    if (input.passDates.length === 0) {
      throw new Error('La preautorización debe incluir al menos una fecha válida.');
    }

    const issuedPasses = input.passDates.map(({ date, label }) => {
      const code = String(nextPassCode.current).padStart(6, '0');
      nextPassCode.current += 1;

      return {
        code,
        date,
        visitorName: input.visitorName,
        dateLabel: label,
        startTime: input.startTime,
        endTime: input.endTime,
        reason: input.reason,
      };
    });

    const firstPass = issuedPasses[0];
    if (!firstPass) {
      throw new Error('No se pudo generar el pase para esta preautorización.');
    }

    const visit: ResidentVisitData = {
      id: `demo-${firstPass.code}`,
      visitor: input.visitorName,
      type: input.recurring ? `Recurrente (${issuedPasses.length} pases)` : 'Puntual',
      date: input.dateLabel,
      time: `${input.startTime}–${input.endTime} hs`,
      reason: input.reason,
      code: firstPass.code,
      recurring: input.recurring,
      recurrence: input.recurrence,
      passes: issuedPasses.map((pass) => ({
        date: pass.dateLabel,
        code: pass.code,
        state: 'Vigente',
      })),
    };

    setVisits((current) => [visit, ...current]);
    setPasses((current) => [...issuedPasses, ...current]);

    return visit;
  }

  return (
    <ResidentDemoContext.Provider value={{ visits, passes, createPreauthorization }}>
      {children}
    </ResidentDemoContext.Provider>
  );
}

export function useResidentDemo() {
  const context = useContext(ResidentDemoContext);

  if (!context) {
    throw new Error('useResidentDemo debe usarse dentro de ResidentDemoProvider.');
  }

  return context;
}
