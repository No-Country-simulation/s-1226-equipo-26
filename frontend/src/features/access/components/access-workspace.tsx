'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, CheckCircle2, Info, LogIn, LogOut, QrCode, RefreshCw, Users } from 'lucide-react';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { coreApi, type Unit } from '@/features/core/api/core-api';
import { ApiError } from '@/shared/lib/api/client';
import { Button } from '@/shared/components/ui/button';
import { accessApi, type InsideVisitor } from '../api/access-api';
import { useAccessBoard } from '../hooks/use-access-board';
import { accessErrorMessage } from '../utils/access-errors';
import { QrScanner } from './qr-scanner';

const inputClass = 'min-h-12 w-full rounded-xl border border-[#E8E8E3] bg-white px-4 outline-none focus-visible:ring-2 focus-visible:ring-[#CA3500] disabled:opacity-50';
const primaryClass = 'min-h-12 rounded-xl bg-[#CA3500] px-5 text-base text-white hover:bg-[#A92D00]';
const secondaryClass = 'min-h-12 rounded-xl border-[#E8E8E3] px-4 text-base';
const messageFor = (cause: unknown, action: 'entry' | 'exit' | 'load') => accessErrorMessage(
  cause instanceof ApiError ? cause.status : undefined,
  cause instanceof ApiError ? cause.data : undefined, action,
);

export function AccessWorkspace() {
  const { buildingIds = [], activeBuildingId, selectBuilding, refreshSession, session } = useAuth();
  const buildingId = activeBuildingId ?? (buildingIds.length === 1 ? buildingIds[0] : '');
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changeBuilding = async (next: string) => {
    if (!selectBuilding || !next || switching || busy) return;
    setSwitching(true); setError('');
    try { await selectBuilding(next); }
    catch (cause) { setError(messageFor(cause, 'load')); }
    finally { setSwitching(false); }
  };
  return <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-5 bg-[#FBFBF9] p-4 text-[#0C0C09] sm:p-6">
    <div><h1 className="text-3xl font-bold tracking-tight">Control de accesos</h1><p className="mt-1 text-[#5C5C4C]">Registrar entradas y salidas</p></div>
    <label className="max-w-lg text-sm font-semibold">Edificio de trabajo
      <select value={buildingId} disabled={busy || switching || !selectBuilding} onChange={(event) => void changeBuilding(event.target.value)} className={`${inputClass} mt-2`}>
        <option value="">Seleccionar edificio</option>
        {buildingIds.map((id, index) => <option key={id} value={id}>Edificio {index + 1} · {id.slice(-4)}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
    {switching ? <p role="status">Actualizando el edificio de trabajo…</p> : buildingId ? <BuildingAccess key={`${buildingId}:${session?.user.id}`} buildingId={buildingId} onBusy={setBusy} />
      : <div className="rounded-2xl border bg-white p-6"><p>No tienes un edificio seleccionado con turno vigente.</p><Button variant="outline" className={`${secondaryClass} mt-4`} onClick={() => void refreshSession()}>Actualizar sesión</Button></div>}
  </main>;
}

function BuildingAccess({ buildingId, onBusy }: { buildingId: string; onBusy: (busy: boolean) => void }) {
  const { session } = useAuth();
  const { board, loading, refreshing, loadError, connection, updatedAt, fresh, refresh: loadBoard } = useAccessBoard(buildingId, session?.access_token);
  const [units, setUnits] = useState<Unit[]>([]);
  const [unitId, setUnitId] = useState('');
  const [unitsLoading, setUnitsLoading] = useState(true);
  const [unitsError, setUnitsError] = useState('');
  const [unitReload, setUnitReload] = useState(0);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'entry' | 'inside'>('entry');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<InsideVisitor | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; onBusy(false); };
  }, [onBusy]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setUnitsLoading(true); setUnitsError('');
      try {
        const collected: Unit[] = [];
        let page = 1;
        let total = 0;
        do {
          const result = await coreApi.listUnits({ buildingId, page, pageSize: 100 });
          if (cancelled) return;
          collected.push(...result.items); total = result.total; page++;
          if (!result.items.length) break;
        } while (collected.length < total);
        setUnits(collected.filter((unit) => unit.buildingId === buildingId));
      } catch (cause) { if (!cancelled) setUnitsError(messageFor(cause, 'load')); }
      finally { if (!cancelled) setUnitsLoading(false); }
    };
    void load();
    return () => { cancelled = true; };
  }, [buildingId, unitReload]);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  const unitLabel = (id: string) => units.find((unit) => unit.id === id)?.code ?? 'Unidad no disponible';
  const submit = async (presentation: { manualCode: string } | { qrToken: string }) => {
    if (locked.current || connection === 'offline' || !unitId || !units.some((unit) => unit.id === unitId && unit.isActive)) return;
    locked.current = true; setBusy(true); onBusy(true); setScanning(false); setActionError(''); setNotice('');
    try {
      const entry = await accessApi.checkIn({ buildingId, unitId, ...presentation });
      if (!mounted.current) return;
      setManualCode('');
      setNotice(`Ingreso registrado · Unidad ${unitLabel(entry.unitId)} · ${new Date(entry.occurredAt).toLocaleTimeString('es-CO')}`);
      await loadBoard();
    } catch (cause) {
      if (mounted.current) { setActionError(messageFor(cause, 'entry')); await loadBoard(); }
    } finally {
      locked.current = false;
      if (mounted.current) { setBusy(false); onBusy(false); }
    }
  };
  const closeDialog = () => { if (!locked.current) { dialog.current?.close(); setSelected(null); setActionError(''); } };
  const checkOut = async () => {
    if (!selected || locked.current || !fresh || !board?.inside.some((visitor) => visitor.entry.id === selected.entry.id)) return;
    locked.current = true; setBusy(true); onBusy(true); setScanning(false); setActionError(''); setNotice('');
    try {
      const result = await accessApi.checkOut(selected.entry.id);
      if (!mounted.current) return;
      setNotice(`Salida registrada · ${selected.visitorName} · Unidad ${unitLabel(selected.entry.unitId)} · ${new Date(result.exit.occurredAt).toLocaleTimeString('es-CO')}`);
      dialog.current?.close(); setSelected(null);
      await loadBoard();
    } catch (cause) {
      if (mounted.current) {
        setActionError(messageFor(cause, 'exit'));
        await loadBoard();
      }
    } finally {
      locked.current = false;
      if (mounted.current) { setBusy(false); onBusy(false); }
    }
  };
  const inside = board?.inside.filter((visitor) => `${visitor.visitorName} ${unitLabel(visitor.entry.unitId)}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) ?? [];
  const ready = !unitsLoading && !unitsError && Boolean(unitId) && !busy && connection !== 'offline';
  const selectionIsInside = Boolean(board?.inside.some((visitor) => visitor.entry.id === selected?.entry.id));
  const connectionText = loadError ? 'No se pudo actualizar el panel'
    : connection === 'offline' ? 'Sin conexión'
    : connection === 'paused' ? 'Panel en pausa'
    : connection === 'reconnecting' ? 'Reconectando · actualización periódica'
    : connection === 'connecting' ? 'Conectando al panel en vivo'
    : !fresh ? 'Actualizando panel…' : 'En vivo';

  return <>
    <div role="status" aria-label="Estado del panel" className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 text-sm ${connection === 'live' && fresh && !loadError ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
      <span className="font-semibold">{connectionText}</span>
      {updatedAt && <span>Última actualización {new Date(updatedAt).toLocaleTimeString('es-CO')}</span>}
      {connection === 'reconnecting' && <span>La lista se consulta cada 30 segundos mientras vuelve la conexión en vivo.</span>}
      {connection === 'offline' && <span>Las operaciones estarán disponibles al recuperar la conexión.</span>}
    </div>
    {notice && <p role="status" className="flex items-center gap-3 rounded-xl border border-green-200 bg-green-50 p-4 text-green-800"><CheckCircle2 className="shrink-0" />{notice}</p>}
    {actionError && !selected && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{actionError}</p>}
    {busy && <p role="status" className="text-[#5C5C4C]">Registrando operación…</p>}
    <nav aria-label="Vistas de accesos" className="flex gap-2 border-b border-[#E8E8E3] pb-3">
      <Button variant={tab === 'entry' ? 'default' : 'outline'} aria-pressed={tab === 'entry'} className={tab === 'entry' ? primaryClass : secondaryClass} disabled={busy} onClick={() => { setTab('entry'); setActionError(''); }}><LogIn />Entrada</Button>
      <Button variant={tab === 'inside' ? 'default' : 'outline'} aria-pressed={tab === 'inside'} className={tab === 'inside' ? primaryClass : secondaryClass} disabled={busy} onClick={() => { setTab('inside'); setScanning(false); setActionError(''); void loadBoard(); }}><Users />Personas dentro</Button>
    </nav>
    <div className={`grid gap-5 ${tab === 'entry' ? 'lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]' : ''}`}>
      {tab === 'entry' && <section aria-label="Validar acceso" className="space-y-5 rounded-2xl border border-[#E8E8E3] bg-white p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Validar acceso</h2>
        <label className="block text-sm font-semibold">Unidad destino
          <select required value={unitId} disabled={unitsLoading || busy} className={`${inputClass} mt-2`} onChange={(event) => { setUnitId(event.target.value); setScanning(false); setActionError(''); setManualCode(''); }}>
            <option value="">{unitsLoading ? 'Cargando unidades…' : 'Seleccionar unidad destino'}</option>
            {units.filter((unit) => unit.isActive).map((unit) => <option key={unit.id} value={unit.id}>{unit.code}</option>)}
          </select>
        </label>
        {unitsError && <div role="alert"><p className="text-red-800">{unitsError}</p><Button variant="outline" className={`${secondaryClass} mt-2`} onClick={() => setUnitReload((value) => value + 1)}>Reintentar unidades</Button></div>}
        {!unitsLoading && !unitsError && !units.some((unit) => unit.isActive) && <p>No hay unidades activas para registrar ingresos.</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={secondaryClass} disabled={!ready} onClick={() => { setScanning(true); setActionError(''); }}><QrCode />Escanear QR</Button>
          <Button variant="outline" className={secondaryClass} disabled={busy} onClick={() => { setScanning(false); manualInput.current?.focus(); }}>Código manual</Button>
        </div>
        {scanning ? <><QrScanner onRead={(qrToken) => void submit({ qrToken })} /><Button variant="outline" className={secondaryClass} onClick={() => setScanning(false)}>Apagar cámara</Button></>
          : <div className="flex min-h-80 flex-col items-center justify-center gap-4 rounded-2xl bg-[#0C0C09] p-6 text-center text-white">
            <CameraOff size={40} /><p>Cámara apagada hasta iniciar la lectura.</p>
            <Button variant="outline" className={`${secondaryClass} text-[#0C0C09]`} disabled={!ready} onClick={() => setScanning(true)}><Camera />Activar cámara</Button>
          </div>}
        <form className="space-y-3 border-t border-[#E8E8E3] pt-4" onSubmit={(event) => { event.preventDefault(); if (/^[0-9]{6}$/.test(manualCode)) void submit({ manualCode }); }}>
          <label htmlFor="manual-code" className="block text-sm font-semibold">Código de seis dígitos</label>
          <div className="flex flex-wrap gap-3">
            <input ref={manualInput} id="manual-code" required type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} placeholder="000000" value={manualCode} disabled={busy} onChange={(event) => setManualCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))} className={`${inputClass} min-w-0 flex-1 text-2xl tracking-[0.25em]`} />
            <Button type="submit" className={primaryClass} disabled={!ready || !/^[0-9]{6}$/.test(manualCode)}><LogIn />Registrar entrada</Button>
          </div>
          <p className="flex items-center gap-2 rounded-xl bg-[#F4F4F0] p-3 text-sm text-[#5C5C4C]"><Info size={18} />Un pase registra un solo ingreso.</p>
        </form>
      </section>}
      <div className="space-y-5">
      <section aria-label="Personas dentro del edificio" className="space-y-4 rounded-2xl border border-[#E8E8E3] bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Personas dentro {board && <span aria-label={`Personas mostradas: ${inside.length}`} className="ml-2 rounded-full bg-[#F4F4F0] px-3 py-1 text-base">{inside.length}</span>}</h2><Button variant="outline" disabled={refreshing || busy || connection === 'offline'} className={secondaryClass} onClick={() => void loadBoard()}><RefreshCw />Actualizar</Button></div>
        <p className="text-sm text-[#5C5C4C]">Entradas y salidas se actualizan automáticamente.{board && search ? ` Mostrando ${inside.length} de ${board.inside.length} personas.` : ''}</p>
        <input aria-label="Buscar persona o unidad" value={search} onChange={(event) => setSearch(event.target.value)} className={inputClass} placeholder="Buscar por nombre o unidad…" />
        {loading ? <p role="status" className="py-10 text-center">Cargando personas dentro…</p> : loadError ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{loadError}</p>
          : !board ? <p className="py-10 text-center text-[#5C5C4C]">Esperando conexión para consultar las personas dentro.</p>
          : inside.length === 0 ? <p className="py-10 text-center text-[#5C5C4C]">{search ? 'Sin resultados para esta búsqueda.' : 'No hay personas dentro del edificio.'}</p>
            : <ul className="divide-y divide-[#E8E8E3]">{inside.map((visitor) => <li key={visitor.entry.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="min-w-0"><p className="break-words text-lg font-semibold">{visitor.visitorName}</p><p className="text-sm text-[#5C5C4C]">Unidad {unitLabel(visitor.entry.unitId)} · Ingreso {new Date(visitor.entry.occurredAt).toLocaleString('es-CO')}</p></div>
              <Button variant="outline" className={secondaryClass} disabled={busy || !fresh || connection === 'offline'} onClick={() => { setScanning(false); setActionError(''); setSelected(visitor); }}><LogOut />Registrar salida</Button>
            </li>)}</ul>}
      </section>
      <section aria-label="Visitas esperadas del día" className="space-y-4 rounded-2xl border border-[#E8E8E3] bg-white p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Visitas esperadas hoy {board && <span aria-label={`Visitas esperadas: ${board.expected.length}`} className="ml-2 rounded-full bg-[#F4F4F0] px-3 py-1 text-base">{board.expected.length}</span>}</h2>
        <p className="text-sm text-[#5C5C4C]">Día del edificio · horario de Buenos Aires.</p>
        {loading ? <p>Cargando visitas esperadas…</p> : loadError ? <p>Las visitas esperadas no están disponibles hasta actualizar el panel.</p>
          : !board ? <p>Esperando conexión para consultar las visitas esperadas.</p>
          : board.expected.length ? <ul className="divide-y divide-[#E8E8E3]">{board.expected.map((visit) => <li key={visit.id} className="space-y-1 py-4">
            <p className="break-words text-lg font-semibold">{visit.visitorName}</p>
            <p className="text-sm text-[#5C5C4C]">Unidad {unitLabel(visit.unitId)} · {new Date(visit.validFrom).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' })}–{new Date(visit.validTo).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' })}</p>
            <p className="break-words text-sm text-[#5C5C4C]">{visit.reason}</p>
          </li>)}</ul> : <p className="py-6 text-[#5C5C4C]">No hay visitas esperadas para hoy.</p>}
      </section>
      </div>
    </div>
    <dialog ref={dialog} aria-labelledby="exit-title" onCancel={(event) => { if (locked.current) event.preventDefault(); else { setSelected(null); setActionError(''); } }} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-[#E8E8E3] bg-white p-6 text-[#0C0C09] shadow-xl backdrop:bg-black/50">
      {selected && <><h2 id="exit-title" className="text-2xl font-semibold">Confirmar salida de visita</h2><p className="mt-4 text-lg font-semibold">{selected.visitorName}</p><p className="mt-1 text-[#5C5C4C]">Unidad {unitLabel(selected.entry.unitId)}</p><p className="mt-4">Se cerrará este ingreso y quedará registrado quién confirmó la salida.</p>
        {actionError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-red-800">{actionError}</p>}
        {!selectionIsInside && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3">Este ingreso ya no figura en el panel actual. Cierra la ventana y revisa la lista antes de continuar.</p>}
        <div className="mt-6 flex flex-wrap gap-3"><Button autoFocus variant="outline" className={secondaryClass} disabled={busy} onClick={closeDialog}>Volver</Button><Button className={primaryClass} disabled={busy || !fresh || !selectionIsInside || Boolean(actionError)} onClick={() => void checkOut()}>{busy ? 'Registrando…' : 'Confirmar salida'}</Button></div></>}
    </dialog>
  </>;
}
