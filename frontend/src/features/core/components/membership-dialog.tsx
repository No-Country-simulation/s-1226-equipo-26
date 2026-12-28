'use client';

import { useCallback, useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { X } from 'lucide-react';
import { coreApi, type Membership, type Unit } from '../api/core-api';
import { PersonSelect } from './person-select';

const schema = z.object({
  personId: z.string().uuid('Selecciona una persona.'),
  role: z.enum(['owner', 'tenant']),
  validFrom: z.string().min(1, 'Indica la fecha de inicio.'),
  validTo: z.string(),
}).refine((value) => !value.validTo || value.validTo > value.validFrom, {
  path: ['validTo'], message: 'La fecha final debe ser posterior al inicio.',
});
type Values = z.infer<typeof schema>;
const inputClass = 'mt-1 min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm';

function todayLocal(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function membershipStatus(member: Membership, today: string): string {
  if (member.validTo && member.validTo <= today) return 'Finalizada';
  if (member.validFrom > today) return 'Programada';
  return 'Vigente';
}

export function MembershipDialog({ unit, towerName, onClose }: { unit: Unit; towerName: string; onClose: () => void }) {
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingFrom, setEditingFrom] = useState('');
  const [editingTo, setEditingTo] = useState('');
  const [updating, setUpdating] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { personId: '', role: 'tenant', validFrom: todayLocal(), validTo: '' } });
  const personId = useWatch({ control: form.control, name: 'personId' });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const members = await coreApi.listMemberships(unit.id, { page: 1, pageSize: 100 });
      setMemberships(members.items);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las membresías.'); }
    finally { setLoading(false); }
  }, [unit.id]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const save = form.handleSubmit(async (values) => {
    setError(''); setNotice('');
    try {
      await coreApi.createMembership(unit.id, { ...values, validTo: values.validTo || null });
      form.reset({ personId: '', role: 'tenant', validFrom: todayLocal(), validTo: '' });
      setNotice('Membresía registrada.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo registrar la membresía.'); }
  });

  const updateValidity = async () => {
    if (!editingId || !editingFrom) return;
    setError(''); setNotice('');
    if (editingTo && editingTo <= editingFrom) {
      setError('La fecha final debe ser posterior a la fecha de inicio.');
      return;
    }
    setUpdating(true);
    try {
      await coreApi.updateMembershipValidity(unit.id, editingId, {
        validFrom: editingFrom,
        validTo: editingTo || null,
      });
      setEditingId(null); setEditingFrom(''); setEditingTo('');
      setNotice('Vigencia actualizada.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la vigencia.'); }
    finally { setUpdating(false); }
  };

  return <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-label={`Residentes de ${unit.code}`} className="h-full w-full max-w-lg overflow-y-auto bg-[#FBFBF9] text-[#0C0C09] shadow-2xl">
      <header className="flex items-center justify-between border-b border-[#E8E8E3] px-5 py-5">
        <div><p className="text-xs font-semibold uppercase text-[#CA3500]">Unidad {unit.code} · {towerName}</p><h2 className="text-xl font-semibold">Propietarios e inquilinos</h2></div>
        <button onClick={onClose} aria-label="Cerrar" className="rounded-lg p-2"><X /></button>
      </header>
      <div className="space-y-6 p-5">
        {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {loading ? <p role="status">Cargando residentes…</p> : memberships.length === 0 ? <p className="rounded-xl border border-[#E8E8E3] bg-white p-5 text-sm text-[#5C5C4C]">Sin residente asignado.</p> : (
          <div className="space-y-3">{memberships.map((member) => <article key={member.id} className="rounded-xl border border-[#E8E8E3] bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div><p className="font-semibold">{member.personName}</p><p className="text-sm text-[#5C5C4C]">{member.role === 'owner' ? 'Propietario' : 'Inquilino'} · Desde {member.validFrom}{member.validTo ? ` hasta ${member.validTo}` : ''} · {membershipStatus(member, todayLocal())}</p></div>
              <button onClick={() => { setEditingId(member.id); setEditingFrom(member.validFrom); setEditingTo(member.validTo ?? ''); }} className="min-h-10 text-sm font-medium text-[#CA3500]">Editar vigencia</button>
            </div>
            {editingId === member.id && <div className="mt-3 grid gap-3 border-t pt-3 sm:grid-cols-2">
              <label className="text-sm">Desde<input type="date" required value={editingFrom} onChange={(event) => setEditingFrom(event.target.value)} className={inputClass} /></label>
              <label className="text-sm">Hasta (opcional)<input type="date" min={editingFrom} value={editingTo} onChange={(event) => setEditingTo(event.target.value)} className={inputClass} /></label>
              <div className="flex items-center gap-2 sm:col-span-2">
                <button onClick={() => void updateValidity()} disabled={!editingFrom || updating} className="min-h-11 rounded-lg bg-[#CA3500] px-4 text-sm text-white disabled:opacity-50">{updating ? 'Guardando…' : 'Guardar'}</button>
                <button onClick={() => setEditingId(null)} disabled={updating} className="min-h-11 px-3 text-sm">Cancelar</button>
              </div>
            </div>}
          </article>)}</div>
        )}
        <form onSubmit={save} className="space-y-4 border-t border-[#E8E8E3] pt-5">
          <h3 className="font-semibold">Vincular persona</h3>
          <PersonSelect value={personId} onChange={(id) => form.setValue('personId', id, { shouldValidate: true })} />
          {form.formState.errors.personId && <small className="text-red-700">{form.formState.errors.personId.message}</small>}
          <label className="block text-sm font-medium">Relación<select className={inputClass} {...form.register('role')}><option value="owner">Propietario</option><option value="tenant">Inquilino</option></select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">Desde<input type="date" className={inputClass} {...form.register('validFrom')} />{form.formState.errors.validFrom && <small className="text-red-700">{form.formState.errors.validFrom.message}</small>}</label>
            <label className="block text-sm font-medium">Hasta (opcional)<input type="date" className={inputClass} {...form.register('validTo')} />{form.formState.errors.validTo && <small className="text-red-700">{form.formState.errors.validTo.message}</small>}</label>
          </div>
          <button disabled={form.formState.isSubmitting || loading || !personId} className="min-h-11 w-full rounded-lg bg-[#CA3500] px-4 text-sm font-medium text-white disabled:opacity-50">{form.formState.isSubmitting ? 'Guardando…' : 'Registrar membresía'}</button>
        </form>
      </div>
    </aside>
  </div>;
}
