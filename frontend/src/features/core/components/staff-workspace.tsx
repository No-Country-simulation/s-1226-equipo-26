'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ChevronLeft, ChevronRight, Clock3, Plus, X } from 'lucide-react';
import { coreApi, type Building, type CorePage, type Person, type Shift, type Staff } from '../api/core-api';

const staffSchema = z.object({ buildingId: z.string().uuid('Selecciona un edificio.'), personId: z.string().uuid('Selecciona una persona.'), position: z.string().trim().min(1, 'Indica el cargo.') });
const shiftSchema = z.object({ startsAt: z.string().min(1, 'Indica el inicio.'), endsAt: z.string().min(1, 'Indica el fin.') }).refine((value) => value.endsAt > value.startsAt, { path: ['endsAt'], message: 'El fin debe ser posterior al inicio.' });
type StaffValues = z.infer<typeof staffSchema>;
type ShiftValues = z.infer<typeof shiftSchema>;
const inputClass = 'mt-1 min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#CA3500] px-4 text-sm font-medium text-white disabled:opacity-50';
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'Ocurrió un error.';

function StaffEditor({ buildings, people, onClose, onSaved }: { buildings: Building[]; people: Person[]; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState('');
  const form = useForm<StaffValues>({ resolver: zodResolver(staffSchema), defaultValues: { buildingId: buildings[0]?.id ?? '', personId: '', position: 'Portería' } });
  const save = form.handleSubmit(async (values) => {
    setError('');
    try { await coreApi.createStaff(values); onSaved(); }
    catch (cause) { setError(errorText(cause)); }
  });
  return <form onSubmit={save} className="space-y-5 p-5"><label className="block text-sm font-medium">Edificio<select className={inputClass} {...form.register('buildingId')}><option value="">Seleccionar edificio</option>{buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}</select>{form.formState.errors.buildingId && <small className="text-red-700">{form.formState.errors.buildingId.message}</small>}</label><label className="block text-sm font-medium">Persona<select className={inputClass} {...form.register('personId')}><option value="">Seleccionar persona</option>{people.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}</select>{form.formState.errors.personId && <small className="text-red-700">{form.formState.errors.personId.message}</small>}</label><label className="block text-sm font-medium">Cargo<input className={inputClass} {...form.register('position')} />{form.formState.errors.position && <small className="text-red-700">{form.formState.errors.position.message}</small>}</label>{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}<div className="flex justify-end gap-2 border-t pt-4"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm">Cancelar</button><button disabled={form.formState.isSubmitting} className={buttonClass}>Guardar</button></div></form>;
}

function ShiftEditor({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const form = useForm<ShiftValues>({ resolver: zodResolver(shiftSchema), defaultValues: { startsAt: '', endsAt: '' } });
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setShifts((await coreApi.listShifts(staff.id, { page: 1, pageSize: 100 })).items); }
    catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }, [staff.id]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const save = form.handleSubmit(async (values) => {
    setError(''); setNotice('');
    try {
      await coreApi.createShift(staff.id, { startsAt: new Date(values.startsAt).toISOString(), endsAt: new Date(values.endsAt).toISOString() });
      form.reset(); setNotice('Turno registrado.'); await load();
    } catch (cause) { setError(errorText(cause)); }
  });
  return <div className="space-y-6 p-5">{notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{loading ? <p>Cargando turnos…</p> : shifts.length === 0 ? <p className="rounded-xl border bg-white p-4 text-sm text-[#5C5C4C]">Sin turnos registrados.</p> : <div className="space-y-2">{shifts.map((shift) => <article key={shift.id} className="rounded-xl border border-[#E8E8E3] bg-white p-4 text-sm"><p className="font-medium">{new Date(shift.startsAt).toLocaleString('es-CO')}</p><p className="text-[#5C5C4C]">Hasta {new Date(shift.endsAt).toLocaleString('es-CO')}</p></article>)}</div>}<form onSubmit={save} className="space-y-4 border-t pt-5"><h3 className="font-semibold">Nuevo turno</h3><label className="block text-sm font-medium">Inicio<input type="datetime-local" className={inputClass} {...form.register('startsAt')} />{form.formState.errors.startsAt && <small className="text-red-700">{form.formState.errors.startsAt.message}</small>}</label><label className="block text-sm font-medium">Fin<input type="datetime-local" className={inputClass} {...form.register('endsAt')} />{form.formState.errors.endsAt && <small className="text-red-700">{form.formState.errors.endsAt.message}</small>}</label><button disabled={form.formState.isSubmitting} className={`${buttonClass} w-full`}>Registrar turno</button></form><button type="button" onClick={onClose} className="min-h-11 w-full rounded-lg border text-sm">Cerrar</button></div>;
}

export function StaffWorkspace() {
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [data, setData] = useState<CorePage<Staff> | null>(null);
  const [page, setPage] = useState(1);
  const [buildingId, setBuildingId] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Staff | null>(null);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [buildingResult, personResult, staffResult] = await Promise.all([
        coreApi.listBuildings({ page: 1, pageSize: 100 }), coreApi.listPeople({ page: 1, pageSize: 100 }),
        coreApi.listStaff({ page, pageSize: 10, buildingId: buildingId || undefined, q: query || undefined }),
      ]);
      setBuildings(buildingResult.items); setPeople(personResult.items); setData(staffResult);
    } catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }, [page, buildingId, query]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 10));
  return <main className="mx-auto w-full max-w-[1280px] flex-1 bg-[#FBFBF9] px-4 py-8 text-[#0C0C09] sm:px-8"><div className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><Link href="/admin" className="text-xs font-semibold uppercase tracking-widest text-[#CA3500]">Administración / Unidades</Link><h1 className="mt-1 text-3xl font-semibold">Personal y turnos</h1></div><button onClick={() => setEditing(true)} className={buttonClass}><Plus size={18} /> Nuevo personal</button></div><section className="rounded-2xl border border-[#E8E8E3] bg-white p-4 sm:p-6"><div className="mb-5 flex flex-wrap gap-3"><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Buscar personal" aria-label="Buscar personal" className={`${inputClass} mt-0 min-w-52 flex-1`} /><select value={buildingId} onChange={(event) => { setBuildingId(event.target.value); setPage(1); }} aria-label="Filtrar edificio" className={`${inputClass} mt-0 w-auto min-w-48`}><option value="">Todos los edificios</option>{buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}</select></div>{notice && <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}{loading ? <p role="status" className="py-16 text-center">Cargando personal…</p> : error ? <div role="alert" className="py-12 text-center"><p>{error}</p><button onClick={() => void load()} className={`${buttonClass} mt-4`}>Reintentar</button></div> : !data?.items.length ? <div className="py-16 text-center"><Clock3 className="mx-auto text-[#CA3500]" /><h2 className="mt-3 font-semibold">No hay personal para mostrar</h2></div> : <div className="overflow-x-auto"><table className="w-full min-w-[570px] text-left text-sm"><thead className="border-b border-[#E8E8E3] text-xs uppercase text-[#5C5C4C]"><tr><th className="px-3 py-3">Persona</th><th className="px-3 py-3">Cargo</th><th className="px-3 py-3">Edificio</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Turnos</th></tr></thead><tbody>{data.items.map((staff) => <tr key={staff.id} className="border-b border-[#E8E8E3]"><td className="px-3 py-4 font-medium">{staff.personName}</td><td className="px-3 py-4">{staff.position}</td><td className="px-3 py-4">{buildings.find((building) => building.id === staff.buildingId)?.name ?? 'Edificio'}</td><td className="px-3 py-4">{staff.isActive ? 'Activo' : 'Inactivo'}</td><td className="px-3 py-4"><button onClick={() => setSelected(staff)} className="min-h-11 text-[#CA3500]">Ver y registrar</button></td></tr>)}</tbody></table></div>}{!loading && !error && <div className="mt-5 flex items-center justify-between text-sm text-[#5C5C4C]"><span>{data?.total ?? 0} registros · Página {page} de {pages}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior" className="rounded-lg border p-2 disabled:opacity-40"><ChevronLeft size={20} /></button><button disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Página siguiente" className="rounded-lg border p-2 disabled:opacity-40"><ChevronRight size={20} /></button></div></div>}</section>{(editing || selected) && <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) { setEditing(false); setSelected(null); } }}><aside role="dialog" aria-modal="true" aria-label={editing ? 'Nuevo personal' : 'Turnos'} className="h-full w-full max-w-md overflow-y-auto bg-[#FBFBF9] shadow-2xl"><header className="flex items-center justify-between border-b border-[#E8E8E3] px-5 py-5"><h2 className="text-xl font-semibold">{editing ? 'Nuevo personal' : `Turnos · ${selected?.personName}`}</h2><button onClick={() => { setEditing(false); setSelected(null); }} aria-label="Cerrar" className="rounded-lg p-2"><X /></button></header>{editing ? <StaffEditor buildings={buildings} people={people} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setNotice('Personal registrado.'); void load(); }} /> : selected && <ShiftEditor staff={selected} onClose={() => setSelected(null)} />}</aside></div>}</main>;
}
