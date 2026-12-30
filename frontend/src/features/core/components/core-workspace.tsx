'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Building2, ChevronLeft, ChevronRight, Pencil, Plus, Search, X } from 'lucide-react';
import { coreApi, type Building, type CorePage, type Tower, type Unit } from '../api/core-api';
import { MembershipDialog } from './membership-dialog';

const buildingSchema = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre del edificio.'),
  address: z.string().trim().min(1, 'Escribe la dirección.'),
  towers: z.string(),
});
const unitSchema = z.object({
  buildingId: z.string().uuid('Selecciona un edificio.'),
  towerId: z.string(),
  code: z.string().trim().min(1, 'Escribe el código de la unidad.'),
});
type BuildingValues = z.infer<typeof buildingSchema>;
type UnitValues = z.infer<typeof unitSchema>;
type Section = 'units' | 'buildings';
type Editor = { kind: 'building'; item?: Building } | { kind: 'unit'; item?: Unit } | null;

const inputClass = 'min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm outline-none focus:border-[#CA3500]';
const actionClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#CA3500] px-4 text-sm font-medium text-white disabled:opacity-50';

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Ocurrió un error. Intenta de nuevo.';
}

function BuildingEditor({ item, onClose, onSaved }: { item?: Building; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<BuildingValues>({
    resolver: zodResolver(buildingSchema),
    defaultValues: { name: item?.name ?? '', address: item?.address ?? '', towers: '' },
  });
  const save = form.handleSubmit(async (values) => {
    setError(null);
    try {
      if (item) await coreApi.updateBuilding(item.id, { name: values.name, address: values.address });
      else await coreApi.createBuilding({
        name: values.name,
        address: values.address,
        towers: values.towers.split(',').map((value) => value.trim()).filter(Boolean),
      });
      onSaved();
    } catch (cause) { setError(message(cause)); }
  });
  return (
    <form onSubmit={save} className="space-y-5 p-5">
      <label className="block text-sm font-medium">Nombre<input className={`${inputClass} mt-1`} {...form.register('name')} />{form.formState.errors.name && <small className="text-red-700">{form.formState.errors.name.message}</small>}</label>
      <label className="block text-sm font-medium">Dirección<input className={`${inputClass} mt-1`} {...form.register('address')} />{form.formState.errors.address && <small className="text-red-700">{form.formState.errors.address.message}</small>}</label>
      {!item && <label className="block text-sm font-medium">Torres iniciales <span className="font-normal text-[#5C5C4C]">(opcional, separadas por coma)</span><input className={`${inputClass} mt-1`} placeholder="Torre A, Torre B" {...form.register('towers')} /></label>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-[#E8E8E3] pt-4"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm">Cancelar</button><button disabled={form.formState.isSubmitting} className={actionClass}>{form.formState.isSubmitting ? 'Guardando…' : 'Guardar'}</button></div>
    </form>
  );
}

function TowerManager({ building, onClose }: { building: Building; onClose: () => void }) {
  const [towers, setTowers] = useState<Tower[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const form = useForm<{ name: string }>({
    resolver: zodResolver(z.object({ name: z.string().trim().min(1, 'Escribe el nombre de la torre.') })),
    defaultValues: { name: '' },
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setTowers(await coreApi.listTowers(building.id)); }
    catch (cause) { setError(message(cause)); }
    finally { setLoading(false); }
  }, [building.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const save = form.handleSubmit(async ({ name }) => {
    setError('');
    setNotice('');
    try {
      await coreApi.createTower(building.id, name);
      form.reset();
      setNotice('Torre agregada.');
      await load();
    } catch (cause) { setError(message(cause)); }
  });

  return <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-label={`Torres de ${building.name}`} className="h-full w-full max-w-md overflow-y-auto bg-[#FBFBF9] text-[#0C0C09] shadow-2xl">
      <header className="flex items-center justify-between border-b border-[#E8E8E3] px-5 py-5"><div><p className="text-xs font-semibold uppercase text-[#CA3500]">{building.name}</p><h2 className="text-xl font-semibold">Torres</h2></div><button onClick={onClose} aria-label="Cerrar" className="rounded-lg p-2"><X /></button></header>
      <div className="space-y-5 p-5">
        {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {loading ? <p role="status">Cargando torres…</p> : towers.length === 0 ? <p className="rounded-lg border bg-white p-4 text-sm text-[#5C5C4C]">Este edificio aún no tiene torres.</p> : <ul className="space-y-2">{towers.map((tower) => <li key={tower.id} className="rounded-lg border bg-white p-3 text-sm">{tower.name}</li>)}</ul>}
        <form onSubmit={save} className="space-y-4 border-t pt-5"><label className="block text-sm font-medium">Nueva torre<input className={`${inputClass} mt-1`} {...form.register('name')} />{form.formState.errors.name && <small className="text-red-700">{form.formState.errors.name.message}</small>}</label><button disabled={form.formState.isSubmitting} className={`${actionClass} w-full`}>Agregar torre</button></form>
      </div>
    </aside>
  </div>;
}

function UnitEditor({ item, buildings, onClose, onSaved }: { item?: Unit; buildings: Building[]; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [towers, setTowers] = useState<Tower[]>([]);
  const form = useForm<UnitValues>({
    resolver: zodResolver(unitSchema),
    defaultValues: { buildingId: item?.buildingId ?? buildings[0]?.id ?? '', towerId: item?.towerId ?? '', code: item?.code ?? '' },
  });
  const buildingId = useWatch({ control: form.control, name: 'buildingId' });
  useEffect(() => {
    if (!buildingId) return;
    let active = true;
    coreApi.listTowers(buildingId).then((items) => { if (active) setTowers(items); }).catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [buildingId]);
  const save = form.handleSubmit(async (values) => {
    setError(null);
    try {
      if (item) await coreApi.updateUnit(item.id, { code: values.code });
      else await coreApi.createUnit({ buildingId: values.buildingId, towerId: values.towerId || null, code: values.code });
      onSaved();
    } catch (cause) { setError(message(cause)); }
  });
  return (
    <form onSubmit={save} className="space-y-5 p-5">
      {item ? (
        <div className="space-y-3 text-sm">
          <input type="hidden" {...form.register('buildingId')} />
          <input type="hidden" {...form.register('towerId')} />
          <p>Edificio: <strong>{buildings.find((building) => building.id === item.buildingId)?.name ?? 'Edificio actual'}</strong></p>
          <p>Torre: <strong>{towers.find((tower) => tower.id === item.towerId)?.name ?? 'Sin torre'}</strong></p>
        </div>
      ) : (
        <>
          <label className="block text-sm font-medium">Edificio<select className={`${inputClass} mt-1`} {...form.register('buildingId')}><option value="">Seleccionar edificio</option>{buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}</select>{form.formState.errors.buildingId && <small className="text-red-700">{form.formState.errors.buildingId.message}</small>}</label>
          <label className="block text-sm font-medium">Torre<select className={`${inputClass} mt-1`} {...form.register('towerId')}><option value="">Sin torre</option>{towers.map((tower) => <option key={tower.id} value={tower.id}>{tower.name}</option>)}</select></label>
        </>
      )}
      <label className="block text-sm font-medium">Código de unidad<input className={`${inputClass} mt-1`} {...form.register('code')} />{form.formState.errors.code && <small className="text-red-700">{form.formState.errors.code.message}</small>}</label>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-[#E8E8E3] pt-4"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm">Cancelar</button><button disabled={form.formState.isSubmitting} className={actionClass}>{form.formState.isSubmitting ? 'Guardando…' : 'Guardar'}</button></div>
    </form>
  );
}

export function CoreWorkspace() {
  const [section, setSection] = useState<Section>('units');
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [towerNames, setTowerNames] = useState<Record<string, string>>({});
  const [buildingPage, setBuildingPage] = useState<CorePage<Building> | null>(null);
  const [unitPage, setUnitPage] = useState<CorePage<Unit> | null>(null);
  const [buildingId, setBuildingId] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor>(null);
  const [towerBuilding, setTowerBuilding] = useState<Building | null>(null);
  const [membershipUnit, setMembershipUnit] = useState<Unit | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const allBuildings = await coreApi.listBuildings({ page: 1, pageSize: 100 });
      setBuildings(allBuildings.items);
      if (section === 'buildings') {
        setBuildingPage(await coreApi.listBuildings({ page, pageSize: 10, q: query || undefined }));
      } else {
        const units = await coreApi.listUnits({ page, pageSize: 10, q: query || undefined, buildingId: buildingId || undefined });
        const ids = [...new Set(units.items.filter((unit) => unit.towerId).map((unit) => unit.buildingId))];
        const towersByBuilding = await Promise.all(ids.map((id) => coreApi.listTowers(id)));
        setTowerNames(Object.fromEntries(towersByBuilding.flat().map((tower) => [tower.id, tower.name])));
        setUnitPage(units);
      }
    } catch (cause) { setError(message(cause)); }
    finally { setLoading(false); }
  }, [section, page, query, buildingId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const data = section === 'buildings' ? buildingPage : unitPage;
  const rows = data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / 10));
  const closeAndReload = () => { setEditor(null); setNotice('Cambios guardados.'); void load(); };

  return (
    <main className="mx-auto w-full max-w-[1280px] flex-1 bg-[#FBFBF9] px-4 py-8 text-[#0C0C09] sm:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-[#CA3500]">Administración</p><h1 className="mt-1 text-3xl font-semibold">Unidades y Edificios</h1><p className="mt-1 text-sm text-[#5C5C4C]">Gestiona la estructura y las unidades del edificio.</p></div><div className="flex flex-wrap gap-2"><Link href="/admin/personas" className="inline-flex min-h-11 items-center rounded-lg border border-[#E8E8E3] bg-white px-4 text-sm font-medium">Personas</Link><Link href="/admin/personal" className="inline-flex min-h-11 items-center rounded-lg border border-[#E8E8E3] bg-white px-4 text-sm font-medium">Personal y turnos</Link><button onClick={() => setEditor(section === 'buildings' ? { kind: 'building' } : { kind: 'unit' })} className={actionClass}><Plus size={18} />{section === 'buildings' ? 'Nuevo edificio' : 'Nueva unidad'}</button></div></div>
      <section className="rounded-2xl border border-[#E8E8E3] bg-white p-4 sm:p-6">
        <div className="mb-5 flex gap-2 border-b border-[#E8E8E3] pb-4">{(['units', 'buildings'] as const).map((value) => <button key={value} type="button" onClick={() => { setSection(value); setPage(1); setQuery(''); }} aria-current={section === value ? 'page' : undefined} className={`min-h-11 rounded-lg px-4 text-sm font-medium ${section === value ? 'bg-[#CA3500] text-white' : 'border border-[#E8E8E3] bg-white'}`}>{value === 'units' ? 'Unidades' : 'Edificios / Torres'}</button>)}</div>
        <div className="mb-5 flex flex-wrap gap-3"><label className="relative min-w-[220px] flex-1"><Search size={17} className="absolute left-3 top-3 text-[#5C5C4C]" /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={section === 'units' ? 'Buscar por código o persona' : 'Buscar edificio'} aria-label="Buscar" className={`${inputClass} pl-10`} /></label>{section === 'units' && <select value={buildingId} onChange={(event) => { setBuildingId(event.target.value); setPage(1); }} aria-label="Filtrar por edificio" className={`${inputClass} w-auto min-w-48`}><option value="">Todos los edificios</option>{buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}</select>}</div>
        {notice && <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {loading ? <p role="status" className="py-16 text-center text-[#5C5C4C]">Cargando datos…</p> : error ? <div role="alert" className="py-12 text-center"><p>{error}</p><button onClick={() => void load()} className={`${actionClass} mt-4`}>Reintentar</button></div> : rows.length === 0 ? <div className="py-16 text-center"><Building2 className="mx-auto text-[#CA3500]" /><h2 className="mt-3 font-semibold">{query ? 'Sin resultados' : section === 'units' ? 'No hay unidades' : 'No hay edificios'}</h2><p className="text-sm text-[#5C5C4C]">{query ? 'Prueba otra búsqueda.' : 'Usa el botón de alta para crear el primer registro.'}</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="border-b border-[#E8E8E3] text-xs uppercase text-[#5C5C4C]"><tr>{(section === 'units' ? ['Código', 'Edificio', 'Torre', 'Estado', 'Acciones'] : ['Nombre', 'Dirección', 'Estado', 'Acciones']).map((label) => <th key={label} className="px-3 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{section === 'buildings' ? (rows as Building[]).map((item) => <tr key={item.id} className="border-b border-[#E8E8E3]"><td className="px-3 py-4 font-medium">{item.name}</td><td className="px-3 py-4">{item.address}</td><td className="px-3 py-4">{item.isActive ? 'Activo' : 'Inactivo'}</td><td className="px-3 py-4"><div className="flex gap-3"><button onClick={() => setEditor({ kind: 'building', item })} aria-label={`Editar ${item.name}`} className="inline-flex min-h-11 items-center gap-1 text-[#CA3500]"><Pencil size={16} /> Editar</button><button onClick={() => setTowerBuilding(item)} aria-label={`Gestionar torres de ${item.name}`} className="min-h-11 text-[#CA3500]">Torres</button></div></td></tr>) : (rows as Unit[]).map((item) => <tr key={item.id} className="border-b border-[#E8E8E3]"><td className="px-3 py-4 font-medium">{item.code}</td><td className="px-3 py-4">{buildings.find((building) => building.id === item.buildingId)?.name ?? 'Edificio'}</td><td className="px-3 py-4">{item.towerId ? towerNames[item.towerId] ?? 'Torre no disponible' : 'Sin torre'}</td><td className="px-3 py-4">{item.isActive ? 'Activa' : 'Inactiva'}</td><td className="px-3 py-4"><div className="flex gap-3"><button onClick={() => setMembershipUnit(item)} className="min-h-11 text-[#CA3500]">Residentes</button><button onClick={() => setEditor({ kind: 'unit', item })} aria-label={`Editar ${item.code}`} className="inline-flex min-h-11 items-center gap-1 text-[#CA3500]"><Pencil size={16} /> Editar</button></div></td></tr>)}</tbody></table></div>}
        {!loading && !error && <div className="mt-5 flex items-center justify-between text-sm text-[#5C5C4C]"><span>{data?.total ?? 0} registros · Página {page} de {totalPages}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior" className="rounded-lg border p-2 disabled:opacity-40"><ChevronLeft size={20} /></button><button disabled={page >= totalPages} onClick={() => setPage(page + 1)} aria-label="Página siguiente" className="rounded-lg border p-2 disabled:opacity-40"><ChevronRight size={20} /></button></div></div>}
      </section>
      {editor && <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditor(null); }}><aside role="dialog" aria-modal="true" aria-label={editor.kind === 'building' ? 'Editar edificio' : 'Editar unidad'} className="h-full w-full max-w-md overflow-y-auto bg-[#FBFBF9] shadow-2xl"><header className="flex items-center justify-between border-b border-[#E8E8E3] px-5 py-5"><h2 className="text-xl font-semibold">{editor.item ? 'Editar' : 'Nuevo'} {editor.kind === 'building' ? 'edificio' : 'unidad'}</h2><button onClick={() => setEditor(null)} aria-label="Cerrar" className="rounded-lg p-2"><X /></button></header>{editor.kind === 'building' ? <BuildingEditor item={editor.item} onClose={() => setEditor(null)} onSaved={closeAndReload} /> : <UnitEditor item={editor.item} buildings={buildings} onClose={() => setEditor(null)} onSaved={closeAndReload} />}</aside></div>}
      {membershipUnit && <MembershipDialog unit={membershipUnit} towerName={membershipUnit.towerId ? towerNames[membershipUnit.towerId] ?? 'Torre no disponible' : 'Sin torre'} onClose={() => setMembershipUnit(null)} />}
      {towerBuilding && <TowerManager building={towerBuilding} onClose={() => setTowerBuilding(null)} />}
    </main>
  );
}
