'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  listResidentUnits,
  residentUnitQueryKey,
  type ResidentUnit,
} from '../services/resident-units';

interface ResidentUnitContextValue {
  units: ResidentUnit[];
  selectedUnit?: ResidentUnit;
  selectUnit: (unitId: string) => void;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

const ResidentUnitContext = createContext<ResidentUnitContextValue | null>(null);
const emptyUnits: ResidentUnit[] = [];

export function ResidentUnitProvider({ children }: { children: ReactNode }) {
  const [selectedUnitId, setSelectedUnitId] = useState<string>();
  const unitsQuery = useQuery({
    queryKey: residentUnitQueryKey,
    queryFn: listResidentUnits,
    retry: false,
  });
  const units = unitsQuery.data ?? emptyUnits;
  const selectedUnit =
    units.find((unit) => unit.id === selectedUnitId) ?? units[0];
  const value = useMemo<ResidentUnitContextValue>(
    () => ({
      units,
      selectedUnit,
      selectUnit: setSelectedUnitId,
      isLoading: unitsQuery.isPending,
      isError: unitsQuery.isError,
      error: unitsQuery.error,
      refetch: unitsQuery.refetch,
    }),
    [
      selectedUnit,
      units,
      unitsQuery.error,
      unitsQuery.isError,
      unitsQuery.isPending,
      unitsQuery.refetch,
    ],
  );

  return (
    <ResidentUnitContext.Provider value={value}>
      {children}
    </ResidentUnitContext.Provider>
  );
}

export function useResidentUnit() {
  const context = useContext(ResidentUnitContext);
  if (!context) {
    throw new Error('useResidentUnit debe usarse dentro de ResidentUnitProvider.');
  }
  return context;
}

export function getResidentUnitLabel(unit: ResidentUnit) {
  const location = unit.towerName
    ? `${unit.buildingName} · ${unit.towerName}`
    : unit.buildingName;
  return `${location} · Unidad ${unit.code}`;
}
