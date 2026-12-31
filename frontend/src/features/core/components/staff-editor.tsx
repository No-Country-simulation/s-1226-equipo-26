'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { coreApi, type Building, type Staff } from '../api/core-api';
import { PersonSelect } from './person-select';

const schema = z.object({
  buildingId: z.string().uuid('Selecciona un edificio.'),
  personId: z.string().uuid('Selecciona una persona.'),
  position: z.string().trim().min(1, 'Indica el cargo.'),
  isActive: z.boolean(),
});
type Values = z.infer<typeof schema>;
const inputClass = 'mt-1 min-h-11 w-full rounded-lg border border-[#E8E8E3] bg-white px-3 text-sm';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#CA3500] px-4 text-sm font-medium text-white disabled:opacity-50';

export function StaffEditor({ staff, buildings, onClose, onSaved }: { staff?: Staff; buildings: Building[]; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState('');
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      buildingId: staff?.buildingId ?? buildings[0]?.id ?? '',
      personId: staff?.personId ?? '',
      position: staff?.position ?? 'Portería',
      isActive: staff?.isActive ?? true,
    },
  });
  const personId = useWatch({ control: form.control, name: 'personId' });
  const save = form.handleSubmit(async (values) => {
    setError('');
    try {
      if (staff) await coreApi.updateStaff(staff.id, { position: values.position, isActive: values.isActive });
      else await coreApi.createStaff({ buildingId: values.buildingId, personId: values.personId, position: values.position });
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo guardar el personal.'); }
  });

  return <form onSubmit={save} className="space-y-5 p-5">
    {staff ? <div className="space-y-2 text-sm">
      <input type="hidden" {...form.register('buildingId')} />
      <input type="hidden" {...form.register('personId')} />
      <p>Edificio: <strong>{buildings.find((building) => building.id === staff.buildingId)?.name ?? 'Edificio actual'}</strong></p>
      <p>Persona: <strong>{staff.personName}</strong></p>
    </div> : <>
      <label className="block text-sm font-medium">Edificio<select className={inputClass} {...form.register('buildingId')}><option value="">Seleccionar edificio</option>{buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}</select>{form.formState.errors.buildingId && <small className="text-red-700">{form.formState.errors.buildingId.message}</small>}</label>
      <PersonSelect value={personId} onChange={(id) => form.setValue('personId', id, { shouldValidate: true })} />
      {form.formState.errors.personId && <small className="text-red-700">{form.formState.errors.personId.message}</small>}
    </>}
    <label className="block text-sm font-medium">Cargo<input className={inputClass} {...form.register('position')} />{form.formState.errors.position && <small className="text-red-700">{form.formState.errors.position.message}</small>}</label>
    {staff && <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" {...form.register('isActive')} /> Personal activo</label>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="flex justify-end gap-2 border-t pt-4"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm">Cancelar</button><button disabled={form.formState.isSubmitting} className={buttonClass}>Guardar</button></div>
  </form>;
}
