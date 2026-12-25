'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ChevronLeft, ChevronRight, Pencil, Plus, Search, Users, X } from 'lucide-react';
import { coreApi, type CorePage, type Person } from '../api/core-api';

const schema = z.object({
  fullName: z.string().trim().min(1, 'Escribe el nombre completo.'),
  email: z.union([z.email('Correo inválido.'), z.literal('')]),
  phone: z.string(),
});
type Values = z.infer<typeof schema>;
const inputClass = 'mt-1 min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm outline-none focus:border-[#CA3500]';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#CA3500] px-4 text-sm font-medium text-white disabled:opacity-50';

function PersonEditor({ person, onClose, onSaved }: { person?: Person; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState('');
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { fullName: person?.fullName ?? '', email: person?.email ?? '', phone: person?.phone ?? '' } });
  const save = form.handleSubmit(async (values) => {
    setError('');
    try {
      const input = { fullName: values.fullName, email: values.email || null, phone: values.phone.trim() || null };
      if (person) await coreApi.updatePerson(person.id, input);
      else await coreApi.createPerson(input);
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo guardar la persona.'); }
  });
  return <form onSubmit={save} className="space-y-5 p-5">
    <label className="block text-sm font-medium">Nombre completo<input className={inputClass} {...form.register('fullName')} />{form.formState.errors.fullName && <small className="text-red-700">{form.formState.errors.fullName.message}</small>}</label>
    <label className="block text-sm font-medium">Correo <span className="font-normal text-[#5C5C4C]">(opcional)</span><input type="email" className={inputClass} {...form.register('email')} />{form.formState.errors.email && <small className="text-red-700">{form.formState.errors.email.message}</small>}</label>
    <label className="block text-sm font-medium">Teléfono <span className="font-normal text-[#5C5C4C]">(opcional)</span><input type="tel" className={inputClass} {...form.register('phone')} /></label>
    <p className="text-xs text-[#5C5C4C]">Una persona puede registrarse sin tener cuenta de acceso.</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="flex justify-end gap-2 border-t border-[#E8E8E3] pt-4"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm">Cancelar</button><button disabled={form.formState.isSubmitting} className={buttonClass}>{form.formState.isSubmitting ? 'Guardando…' : 'Guardar'}</button></div>
  </form>;
}

export function PeopleWorkspace() {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [data, setData] = useState<CorePage<Person> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<Person | 'new' | null>(null);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await coreApi.listPeople({ page, pageSize: 10, q: query || undefined })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'No pudimos cargar las personas.'); }
    finally { setLoading(false); }
  }, [page, query]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 10));
  return <main className="mx-auto w-full max-w-[1280px] flex-1 bg-[#FBFBF9] px-4 py-8 text-[#0C0C09] sm:px-8">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><Link href="/admin" className="text-xs font-semibold uppercase tracking-widest text-[#CA3500]">Administración / Unidades</Link><h1 className="mt-1 text-3xl font-semibold">Personas</h1><p className="mt-1 text-sm text-[#5C5C4C]">Consulta y edita los datos de las personas vinculadas al edificio.</p></div><button onClick={() => setEditor('new')} className={buttonClass}><Plus size={18} /> Nueva persona</button></div>
    <section className="rounded-2xl border border-[#E8E8E3] bg-white p-4 sm:p-6">
      <label className="relative mb-5 block max-w-md"><Search size={17} className="absolute left-3 top-3 text-[#5C5C4C]" /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Buscar por nombre" aria-label="Buscar persona" className={`${inputClass} mt-0 pl-10`} /></label>
      {notice && <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {loading ? <p role="status" className="py-16 text-center">Cargando personas…</p> : error ? <div role="alert" className="py-12 text-center"><p>{error}</p><button onClick={() => void load()} className={`${buttonClass} mt-4`}>Reintentar</button></div> : !data?.items.length ? <div className="py-16 text-center"><Users className="mx-auto text-[#CA3500]" /><h2 className="mt-3 font-semibold">{query ? 'No hay resultados' : 'Todavía no hay personas'}</h2></div> : <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="border-b border-[#E8E8E3] text-xs uppercase text-[#5C5C4C]"><tr><th className="px-3 py-3">Nombre</th><th className="px-3 py-3">Correo</th><th className="px-3 py-3">Teléfono</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Acciones</th></tr></thead><tbody>{data.items.map((person) => <tr key={person.id} className="border-b border-[#E8E8E3]"><td className="px-3 py-4 font-medium">{person.fullName}</td><td className="px-3 py-4">{person.email ?? '—'}</td><td className="px-3 py-4">{person.phone ?? '—'}</td><td className="px-3 py-4">{person.isActive ? 'Activa' : 'Inactiva'}</td><td className="px-3 py-4"><button onClick={() => setEditor(person)} className="inline-flex min-h-11 items-center gap-1 text-[#CA3500]"><Pencil size={16} /> Editar</button></td></tr>)}</tbody></table></div>}
      {!loading && !error && <div className="mt-5 flex items-center justify-between text-sm text-[#5C5C4C]"><span>{data?.total ?? 0} personas · Página {page} de {pages}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior" className="rounded-lg border p-2 disabled:opacity-40"><ChevronLeft size={20} /></button><button disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Página siguiente" className="rounded-lg border p-2 disabled:opacity-40"><ChevronRight size={20} /></button></div></div>}
    </section>
    {editor && <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditor(null); }}><aside role="dialog" aria-modal="true" aria-label="Editar persona" className="h-full w-full max-w-md overflow-y-auto bg-[#FBFBF9] shadow-2xl"><header className="flex items-center justify-between border-b border-[#E8E8E3] px-5 py-5"><h2 className="text-xl font-semibold">{editor === 'new' ? 'Nueva persona' : 'Editar persona'}</h2><button onClick={() => setEditor(null)} aria-label="Cerrar" className="rounded-lg p-2"><X /></button></header><PersonEditor person={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); setNotice('Persona guardada.'); void load(); }} /></aside></div>}
  </main>;
}
