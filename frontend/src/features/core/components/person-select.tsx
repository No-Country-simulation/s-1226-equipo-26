'use client';

import { useEffect, useState } from 'react';
import { coreApi, type Person } from '../api/core-api';

const pageSize = 50;
const inputClass = 'mt-1 min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm';

export function PersonSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [retryKey, setRetryKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    coreApi.listPeople({ page, pageSize, q: query || undefined })
      .then((result) => {
        if (!active) return;
        setPeople((previous) => page === 1 ? result.items : [...previous, ...result.items]);
        setTotal(result.total);
        setError('');
      })
      .catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las personas.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, query, retryKey]);

  return <div className="space-y-2">
    <label className="block text-sm font-medium">Buscar persona
      <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); setPeople([]); setTotal(0); setLoading(true); onChange(''); }} placeholder="Escribe un nombre" className={inputClass} />
    </label>
    <label className="block text-sm font-medium">Persona
      <select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass} disabled={loading && page === 1}>
        <option value="">Seleccionar persona</option>
        {people.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {loading && <p role="status" className="text-sm text-[#5C5C4C]">Cargando personas…</p>}
    {!loading && people.length === 0 && !error && <p className="text-sm text-[#5C5C4C]">No hay personas para mostrar.</p>}
    {!loading && (people.length < total || error) && <button type="button" onClick={() => { setLoading(true); if (error) setRetryKey((current) => current + 1); else setPage((current) => current + 1); }} className="min-h-11 text-sm font-medium text-[#CA3500]">{error ? 'Reintentar' : 'Cargar más personas'}</button>}
  </div>;
}
