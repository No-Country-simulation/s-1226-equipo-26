'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ApiError } from '@/shared/lib/api/client';
import { AttachmentsPanel } from './attachments-dialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { deliveriesApi } from '../api/deliveries-api';
import type { CreateDeliveryInput, Delivery, DeliveryUnit, DeliveryView, Page, PickupMethod, PickupPerson } from '../types/delivery';

const colors = {
  primary: '#CA3500',
  background: '#FBFBF9',
  subtle: '#F4F4F0',
  border: '#E8E8E3',
  foreground: '#0C0C09',
  muted: '#5C5C4C',
};

const iconSources = {
  brand: ['0de70a1a574b16cc.svg', 22, 22],
  calendar: ['361ef8a29d750528.svg', 20, 20],
  incident: ['96628b564b46abe7.svg', 20, 20],
  operations: ['70fc81910232b608.svg', 20, 20],
  deliveries: ['9f2ab0a9f2953c69.svg', 20, 20],
  add: ['13837c9629d7f4a5.svg', 24, 24],
  pickup: ['cfcdbe0fb8032dee.svg', 24, 24],
  parcel: ['2e5240a2d0fd3e45.svg', 18, 18],
  search: ['aef18a2caecc32b0.svg', 24, 24],
  modalAdd: ['cda203621833069b.svg', 22, 22],
  close: ['92879fbaed714650.svg', 22, 22],
  chevron: ['ce39ab13010ad15e.svg', 21, 21],
  camera: ['64d0f2ef7dea56be.svg', 24, 24],
  photo: ['22f6eb17a0992d2b.svg', 22, 22],
  notify: ['bc1cac43934676e4.svg', 20, 20],
  pickupModal: ['3e3520b04da05ddc.svg', 22, 22],
  code: ['492920187665392a.svg', 18, 18],
  signature: ['5a67e8c58e86a848.svg', 18, 18],
  confirm: ['6d3805616f5d9582.svg', 20, 20],
} as const;

type IconName = keyof typeof iconSources;

function FigmaIcon({ name, className = '' }: { name: IconName; className?: string }) {
  const [file, width, height] = iconSources[name];
  return (
    <Image
      src={`/ed204/${file}`}
      width={width}
      height={height}
      alt=""
      aria-hidden="true"
      unoptimized
      className={className}
    />
  );
}

function formatReceived(value: string) {
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}

function daysWaiting(value: string) {
  const received = new Date(value);
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfReceived = new Date(received.getFullYear(), received.getMonth(), received.getDate());
  return Math.max(0, Math.floor((startOfToday.getTime() - startOfReceived.getTime()) / 86_400_000));
}

function Dialog({
  title,
  icon,
  children,
  onClose,
  width = 'max-w-[672px]',
}: {
  title: string;
  icon: IconName;
  children: React.ReactNode;
  onClose: () => void;
  width?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialogRef.current?.showModal(); }, []);
  return (
    <dialog ref={dialogRef} aria-labelledby="delivery-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[672px] overflow-y-auto rounded-[14px] bg-transparent p-0 backdrop:bg-black/40">
      <section
        className={`my-auto w-full ${width} overflow-hidden rounded-[14px] border bg-white shadow-xl`}
        style={{ borderColor: colors.border }}
      >
        <header className="flex items-center justify-between border-b px-6 py-3" style={{ borderColor: colors.border }}>
          <div className="flex items-center gap-2">
            <span className="flex size-10 items-center justify-center rounded-[14px] bg-[#FFEDD5]">
              <FigmaIcon name={icon} />
            </span>
            <h2 id="delivery-dialog-title" className="text-xl font-semibold tracking-tight" style={{ color: colors.foreground }}>
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="flex size-12 items-center justify-center rounded-[10px] border hover:bg-[#F4F4F0]"
            style={{ borderColor: colors.border }}
          >
            <FigmaIcon name="close" />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}

function SignaturePad({
  onChange,
}: {
  onChange: (signature: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const hasStroke = useRef(false);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const bounds = canvas?.getBoundingClientRect();
    if (!canvas || !bounds) return null;
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
      y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
    };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const position = point(event);
    if (!canvas || !context || !position) return;
    drawing.current = true;
    canvas.setPointerCapture(event.pointerId);
    context.beginPath();
    context.moveTo(position.x, position.y);
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.strokeStyle = colors.foreground;
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const context = canvasRef.current?.getContext('2d');
    const position = point(event);
    if (!context || !position) return;
    context.lineTo(position.x, position.y);
    context.stroke();
    hasStroke.current = true;
  };

  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (hasStroke.current) onChange(canvasRef.current?.toDataURL('image/png') ?? null);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    hasStroke.current = false;
    onChange(null);
  };

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={640}
        height={184}
        aria-label="Firma en pantalla"
        className="h-[184px] w-full touch-none rounded-[10px] border bg-white"
        style={{ borderColor: colors.border }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      <button type="button" onClick={clear} className="mt-2 min-h-10 px-3 text-sm font-medium" style={{ color: colors.muted }}>
        Borrar firma
      </button>
    </div>
  );
}

function CreateDeliveryDialog({
  buildingId,
  units,
  unitsLoading,
  unitsError,
  submitting,
  blocked,
  submissionStep,
  error,
  onRetryUnits,
  onClose,
  onSubmit,
}: {
  buildingId: string;
  units: DeliveryUnit[];
  unitsLoading: boolean;
  unitsError: string | null;
  submitting: boolean;
  blocked: boolean;
  submissionStep: string;
  error: string | null;
  onRetryUnits: () => void;
  onClose: () => void;
  onSubmit: (input: CreateDeliveryInput, photo: File | null) => void;
}) {
  const [unitId, setUnitId] = useState('');
  const [carrier, setCarrier] = useState('');
  const [customCarrier, setCustomCarrier] = useState('');
  const [type, setType] = useState('paquete');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const photoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => { if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current); };
  }, []);

  const updatePhoto = (file: File | null) => {
    if (file && (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)) {
      setPhotoError('Usa una imagen JPG, PNG o WebP de hasta 5 MiB.'); return;
    }
    setPhotoError(null);
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = file ? URL.createObjectURL(file) : null;
    setPhotoUrl(photoUrlRef.current);
    setPhoto(file);
  };

  const selectedUnit = units.find((unit) => unit.id === unitId);
  const finalCarrier = carrier === 'Otro' ? customCarrier.trim() : carrier;

  return (
    <Dialog title="Nuevo delivery" icon="modalAdd" onClose={onClose}>
      <form
        className="flex flex-col gap-4 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ buildingId, unitId: unitId || null, type, carrier: finalCarrier || undefined, trackingNumber: trackingNumber.trim() || undefined }, photo);
        }}
      >
        <fieldset disabled={submitting} className="contents">
        {unitsError && (
          <div role="alert" className="rounded-[10px] border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p>{unitsError}</p>
            <button type="button" className="mt-2 font-semibold underline" onClick={onRetryUnits}>Reintentar unidades</button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: colors.foreground }}>
            Unidad destino (opcional)
            <select
              value={unitId}
              onChange={(event) => setUnitId(event.target.value)}
              disabled={unitsLoading || units.length === 0}
              className="min-h-12 rounded-[10px] border bg-white px-3 text-sm font-normal disabled:bg-[#F4F4F0]"
              style={{ borderColor: colors.border }}
            >
              <option value="">{unitsLoading ? 'Cargando unidades…' : 'Sin unidad: asignar después'}</option>
              {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.code}{unit.towerId ? ` · Torre ${unit.towerId.slice(0, 8)}` : ''}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: colors.foreground }}>
            Courier / Empresa
            <select
              value={carrier}
              onChange={(event) => setCarrier(event.target.value)}
              className="min-h-12 rounded-[10px] border bg-white px-3 text-sm font-normal"
              style={{ borderColor: colors.border }}
            >
              <option value="">Seleccionar courier</option>
              <option>Mercado Libre</option>
              <option>Correo Argentino</option>
              <option>PedidosYa Market</option>
              <option>DHL</option>
              <option>Servientrega</option>
              <option>Otro</option>
            </select>
          </label>
          {carrier === 'Otro' && (
            <label className="flex flex-col gap-1 text-xs font-medium sm:col-span-2" style={{ color: colors.foreground }}>
              Nombre de la empresa *
              <input required maxLength={120} value={customCarrier} onChange={(event) => setCustomCarrier(event.target.value)} className="min-h-12 rounded-[10px] border px-3 text-sm font-normal" style={{ borderColor: colors.border }} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: colors.foreground }}>
            Tipo de paquete *
            <select required value={type} onChange={(event) => setType(event.target.value)} className="min-h-12 rounded-[10px] border bg-white px-3 text-sm font-normal" style={{ borderColor: colors.border }}>
              <option value="paquete">Paquete</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: colors.foreground }}>
            Código de paquete / guía
            <input maxLength={120} value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} className="min-h-12 rounded-[10px] border px-3 font-mono text-sm font-medium" style={{ borderColor: colors.border }} />
          </label>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium" style={{ color: colors.foreground }}>Foto de comprobante <span className="font-normal" style={{ color: colors.muted }}>(opcional)</span></p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex min-h-[84px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-2 border-dashed bg-[#FBFBF9] px-3 text-sm hover:bg-[#F4F4F0]" style={{ borderColor: colors.border }}>
              <FigmaIcon name="camera" />
              <span>{photo ? 'Cambiar foto' : 'Capturar foto'}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" onChange={(event) => { updatePhoto(event.target.files?.[0] ?? null); event.target.value = ''; }} />
            </label>
            <div className="flex min-h-[84px] items-center gap-3 rounded-[10px] border bg-[#FBFBF9] p-3" style={{ borderColor: colors.border }}>
              {photoUrl ? (
                // The photo is user-supplied and needs a preview before the form is submitted.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt="Vista previa de la foto del paquete" className="h-[58px] w-[58px] rounded-md object-cover" />
              ) : (
                <span className="flex size-12 shrink-0 items-center justify-center rounded-[10px] border bg-white" style={{ borderColor: colors.border }}><FigmaIcon name="photo" /></span>
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-mono text-xs">{photo?.name ?? 'Foto opcional'}</p>
                <p className="text-xs" style={{ color: colors.muted }}>{photo ? 'Lista para adjuntar' : selectedUnit ? `Unidad ${selectedUnit.code}` : 'No se adjuntó foto'}</p>
              </div>
              {photo && <button type="button" onClick={() => updatePhoto(null)} aria-label="Quitar foto" className="rounded-md p-2 hover:bg-[#F4F4F0]"><FigmaIcon name="close" /></button>}
            </div>
          </div>
        </div>
        {photoError && <p role="alert" className="text-sm text-red-700">{photoError}</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="flex flex-col-reverse gap-3 border-t pt-3 sm:flex-row sm:justify-between" style={{ borderColor: colors.border }}>
          <button type="button" onClick={onClose} className="min-h-12 rounded-[10px] border bg-white px-6 text-sm font-medium hover:bg-[#F4F4F0]" style={{ borderColor: colors.border }}>Cancelar</button>
          <button type="submit" disabled={submitting || blocked} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] px-5 text-sm font-medium text-[#FFF7ED] disabled:opacity-60" style={{ backgroundColor: colors.primary }}>
            <FigmaIcon name="notify" />
            {submitting ? submissionStep : 'Guardar entrega'}
          </button>
        </div>
        </fieldset>
      </form>
    </Dialog>
  );
}

function PickupDialog({
  delivery,
  submitting,
  error,
  onClose,
  onConfirm,
  onClearError,
}: {
  delivery: Delivery;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (method: PickupMethod, value: string, personId: string) => Promise<boolean>;
  onClearError: () => void;
}) {
  const [method, setMethod] = useState<PickupMethod>('code');
  const [code, setCode] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [personId, setPersonId] = useState('');
  const [people, setPeople] = useState<PickupPerson[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(true);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    deliveriesApi.eligible(delivery.id).then(({ items }) => {
      if (active) { setPeople(items); setPeopleError(null); }
    }).catch((error: unknown) => {
      if (active) setPeopleError(error instanceof Error ? error.message : 'No pudimos consultar quién puede retirar.');
    }).finally(() => { if (active) setPeopleLoading(false); });
    return () => { active = false; };
  }, [delivery.id, attempt]);
  const [confirming, setConfirming] = useState(false);
  const age = daysWaiting(delivery.receivedAt);

  return (
    <Dialog title="Retirar paquete" icon="pickupModal" onClose={onClose}>
      <div className="flex flex-col gap-4 p-6">
        <div className="flex items-center justify-between gap-3 rounded-[14px] border bg-[#FBFBF9] p-3" style={{ borderColor: colors.border }}>
          <div className="min-w-0">
            <p className="font-mono text-xs tracking-wide" style={{ color: colors.primary }}>PAQUETE SELECCIONADO</p>
            <p className="mt-1 truncate text-sm font-semibold">Unidad {delivery.unitCode ?? 'Sin asignar'} · {delivery.carrier || delivery.type} {delivery.trackingNumber}</p>
            <p className="mt-1 font-mono text-xs" style={{ color: colors.muted }}>Recibido {formatReceived(delivery.receivedAt)}{age > 0 ? ` · hace ${age} ${age === 1 ? 'día' : 'días'}` : ''}</p>
          </div>
        </div>
        <fieldset disabled={submitting || confirming} className="contents">
        <div role="tablist" aria-label="Método de validación" className="flex rounded-[10px] bg-[#F4F4F0] p-1">
          <button type="button" role="tab" aria-selected={method === 'code'} onClick={() => { setMethod('code'); onClearError(); }} className={`flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[10px] px-3 text-sm ${method === 'code' ? 'border bg-white' : ''}`} style={method === 'code' ? { borderColor: colors.border } : { color: colors.muted }}>
            <FigmaIcon name="code" /> Código de retiro
          </button>
          <button type="button" role="tab" aria-selected={method === 'signature'} onClick={() => { setMethod('signature'); onClearError(); }} className={`flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[10px] px-3 text-sm ${method === 'signature' ? 'border bg-white' : ''}`} style={method === 'signature' ? { borderColor: colors.border } : { color: colors.muted }}>
            <FigmaIcon name="signature" /> Firma en pantalla
          </button>
        </div>
        {method === 'code' ? (
          <label className="flex flex-col gap-1 text-xs font-medium">
            Ingresar código de retiro *
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="[0-9]{6}"
              value={code}
              onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); onClearError(); }}
              className="min-h-[56px] rounded-[10px] border px-3 font-mono text-xl font-semibold tracking-[0.25em]"
              style={{ borderColor: colors.border }}
              aria-label="Código de retiro"
            />
          </label>
        ) : (
          <div>
            <p className="mb-1 text-xs font-medium">Firma de quien retira *</p>
            <SignaturePad onChange={setSignature} />
          </div>
        )}
        <label className="flex flex-col gap-1 text-xs font-medium">
          Persona que retira *
          <select required value={personId} disabled={peopleLoading || !!peopleError} onChange={(event) => { setPersonId(event.target.value); onClearError(); }} className="min-h-12 rounded-[10px] border px-3 text-sm font-normal" style={{ borderColor: colors.border }}>
            <option value="">{peopleLoading ? 'Cargando personas…' : 'Seleccionar persona'}</option>
            {people.map((person) => <option key={person.personId} value={person.personId}>{person.fullName}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </fieldset>
        {peopleError && <p role="alert">{peopleError} <button type="button" disabled={submitting} onClick={() => { setPeopleLoading(true); setAttempt((n) => n + 1); }}>Reintentar personas</button></p>}
        {!peopleLoading && !peopleError && people.length === 0 && <p>No hay personas habilitadas para retirar esta entrega.</p>}
        <p className="text-sm">El código es de seis dígitos. Para personas sin cuenta utiliza firma.</p>
        {confirming ? (
          <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-pickup-title" className="rounded-[12px] border border-[#E8E8E3] bg-[#FBFBF9] p-4">
            <h3 id="confirm-pickup-title" className="font-semibold">¿Confirmas el retiro de este paquete?</h3>
            <p className="mt-1 text-sm" style={{ color: colors.muted }}>Unidad {delivery.unitCode ?? 'Sin asignar'} · {delivery.trackingNumber || delivery.id.slice(0, 8)} · {people.find((person) => person.personId === personId)?.fullName}. El retiro quedará registrado y no se podrá deshacer.</p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" disabled={submitting} onClick={() => setConfirming(false)} className="min-h-10 rounded-[10px] border bg-white px-4 text-sm" style={{ borderColor: colors.border }}>Volver</button>
              <button type="button" disabled={submitting} onClick={async () => { if (!await onConfirm(method, method === 'code' ? code : signature ?? '', personId)) setConfirming(false); }} className="min-h-10 rounded-[10px] px-4 text-sm font-medium text-white disabled:opacity-60" style={{ backgroundColor: colors.primary }}>{submitting ? 'Registrando…' : 'Sí, confirmar retiro'}</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-3 border-t pt-3 sm:flex-row sm:justify-between" style={{ borderColor: colors.border }}>
            <button type="button" onClick={onClose} className="min-h-12 rounded-[10px] border bg-white px-6 text-sm font-medium hover:bg-[#F4F4F0]" style={{ borderColor: colors.border }}>Cancelar</button>
            <button
              type="button"
              disabled={submitting || peopleLoading || !!peopleError || !personId || (method === 'code' ? code.length !== 6 : !signature)}
              onClick={() => setConfirming(true)}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] px-5 text-sm font-medium text-[#FFF7ED] disabled:opacity-50"
              style={{ backgroundColor: colors.primary }}
            >
              <FigmaIcon name="confirm" /> Confirmar entrega
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function DeliveryWorkspace() {
  const { activeBuildingId, buildingIds } = useAuth();
  const buildingId = activeBuildingId ?? (buildingIds?.length === 1 ? buildingIds[0] : null);
  return <BuildingDeliveries key={buildingId ?? 'none'} buildingId={buildingId} />;
}

function BuildingDeliveries({ buildingId }: { buildingId: string | null }) {
  const { buildingIds, selectBuilding, isLoading: authLoading } = useAuth();
  const [deliveries, setDeliveries] = useState<Page<Delivery>>({ items: [], total: 0, page: 1, pageSize: 20 });
  const [pendingTotal, setPendingTotal] = useState<number | null>(null);
  const [pickedUpTodayTotal, setPickedUpTodayTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'pending' | 'picked-up'>('pending');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<'create' | 'pickup' | 'assign' | 'attachments' | null>(null);
  const [selectedDelivery, setSelectedDelivery] = useState<Delivery | null>(null);
  const [units, setUnits] = useState<DeliveryUnit[]>([]);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [unitsError, setUnitsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [switchingBuilding, setSwitchingBuilding] = useState(false);
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const [createReviewReady, setCreateReviewReady] = useState(false);
  const [submissionStep, setSubmissionStep] = useState('Guardando…');
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadRequest = useRef(0);
  const mutationLock = useRef(false);
  const [failedPhoto, setFailedPhoto] = useState<{ deliveryId: string; file: File } | null>(null);
  const [assignUnitId, setAssignUnitId] = useState('');

  const view: DeliveryView = filter === 'pending' ? 'pending' : 'picked_up_today';
  const loadDeliveries = useCallback(async () => {
    const requestId = ++loadRequest.current;
    if (!buildingId) {
      setDeliveries({ items: [], total: 0, page: 1, pageSize: 20 });
      setPendingTotal(null);
      setPickedUpTodayTotal(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const otherView: DeliveryView = view === 'pending' ? 'picked_up_today' : 'pending';
      const [result, other] = await Promise.all([
        deliveriesApi.list(buildingId, view, page),
        deliveriesApi.list(buildingId, otherView, 1),
      ]);
      if (requestId !== loadRequest.current) return;
      setDeliveries(result);
      setCreateReviewReady(true);
      setPendingTotal(view === 'pending' ? result.total : other.total);
      setPickedUpTodayTotal(view === 'picked_up_today' ? result.total : other.total);
    } catch (error) {
      if (requestId === loadRequest.current) setLoadError(error instanceof Error ? error.message : 'No pudimos cargar las entregas.');
    } finally {
      if (requestId === loadRequest.current) setLoading(false);
    }
  }, [buildingId, view, page]);

  const loadUnits = useCallback(async () => {
    if (!buildingId) return;
    setUnitsLoading(true);
    setUnits([]);
    setUnitsError(null);
    try {
      const all: DeliveryUnit[] = [];
      let unitPage = 1;
      let total = 0;
      do {
        const result = await deliveriesApi.listUnits(buildingId, unitPage);
        all.push(...result.items);
        total = result.total;
        unitPage += 1;
        if (result.items.length === 0) break;
      } while (all.length < total);
      setUnits(all.filter((unit) => unit.isActive && unit.buildingId === buildingId));
    } catch (error) {
      setUnitsError(error instanceof Error ? error.message : 'No pudimos cargar las unidades.');
    } finally {
      setUnitsLoading(false);
    }
  }, [buildingId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadDeliveries(); });
    return () => { active = false; loadRequest.current += 1; };
  }, [loadDeliveries]);

  const visibleDeliveries = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es-CO');
    if (!term) return deliveries.items;
    return deliveries.items.filter((delivery) => [
      delivery.unitCode,
      delivery.type,
      delivery.carrier,
      delivery.trackingNumber,
    ].some((value) => value?.toLocaleLowerCase('es-CO').includes(term)));
  }, [deliveries.items, search]);

  const openCreate = () => {
    setNotice(null);
    setActionError(null);
    setDialog('create');
    void loadUnits();
  };

  const createDelivery = async (input: CreateDeliveryInput, photo: File | null) => {
    if (mutationLock.current || !buildingId || uncertainCreate) return;
    mutationLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      setSubmissionStep('Guardando…');
      const created = await deliveriesApi.create({ ...input, buildingId });
      let photoWarning = '';
      if (photo) {
        setSubmissionStep('Subiendo foto…');
        try { await deliveriesApi.uploadPhoto(created.id, photo); }
        catch { setFailedPhoto({ deliveryId: created.id, file: photo }); photoWarning = ' La foto no se pudo adjuntar; puedes reintentar sin crear otra entrega.'; }
      }
      setDialog(null);
      setPage(1);
      if (page === 1) await loadDeliveries();
      setNotice(`Entrega guardada. ${created.unitId ? 'Puedes notificar desde la bandeja.' : 'Asigna una unidad para notificar o retirar.'}${photoWarning}`);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500) {
        setUncertainCreate(true);
        setCreateReviewReady(false);
        setActionError('No pudimos confirmar si se guardó la entrega. Cierra esta ventana y actualiza la bandeja antes de intentar crear otra.');
      } else setActionError(error.message);
    } finally {
      mutationLock.current = false;
      setSubmitting(false);
    }
  };

  const notifyDelivery = async (delivery: Delivery) => {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      await deliveriesApi.notify(delivery.id);
      setNotice(`Se registró el aviso para la unidad ${delivery.unitCode ?? 'Sin asignar'}.`);
      await loadDeliveries();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'No se pudo notificar al residente.');
    } finally {
      mutationLock.current = false;
      setSubmitting(false);
    }
  };

  const pickUpDelivery = async (method: PickupMethod, value: string, personId: string) => {
    if (!selectedDelivery || mutationLock.current) return false;
    mutationLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      if (method === 'code') {
        await deliveriesApi.pickUp(selectedDelivery.id, { method: 'code', code: value, personId });
      } else {
        const signatureResponse = await fetch(value);
        const signatureBlob = await signatureResponse.blob();
        const signatureFile = new File([signatureBlob], 'firma.png', { type: 'image/png' });
        await deliveriesApi.pickUp(selectedDelivery.id, { method: 'signature', personId, signature: signatureFile });
      }
      setDialog(null);
      setSelectedDelivery(null);
      setNotice('El retiro quedó registrado.');
      await loadDeliveries();
      return true;
    } catch (error) {
      setActionError(error instanceof ApiError && error.status === 429
        ? 'Se alcanzó el límite de intentos. Espera 15 minutos para volver a usar el código.'
        : error instanceof Error ? error.message : 'No se pudo confirmar el retiro.');
      return false;
    } finally {
      mutationLock.current = false;
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-4 px-4 py-6 [font-family:var(--font-geist-sans),Arial,sans-serif] sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border bg-white px-4 py-3" style={{ borderColor: colors.border }}>
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-[14px]" style={{ backgroundColor: colors.primary }}><FigmaIcon name="brand" /></span>
          <div>
            <h1 className="text-base font-semibold">Portería · Deliveries</h1>
            <p className="font-mono text-xs" style={{ color: colors.muted }}>Entregas del edificio seleccionado</p>
          </div>
        </div>
      </header>

      <nav aria-label="Módulos de portería" className="grid grid-cols-2 gap-2 rounded-[14px] bg-[#F4F4F0] p-1">
        <Link href="/porteria" className="flex min-h-12 items-center justify-center gap-2 rounded-[10px] text-sm font-medium hover:bg-white/60">
          <FigmaIcon name="operations" /> Operación y agenda del día
        </Link>
        <span aria-current="page" className="flex min-h-12 items-center justify-center gap-2 rounded-[10px] text-sm font-semibold text-[#FFF7ED]" style={{ backgroundColor: colors.primary }}>
          <FigmaIcon name="deliveries" /> Deliveries
        </span>
      </nav>

      {buildingIds && buildingIds.length > 1 && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          Edificio de trabajo
          <select disabled={submitting || switchingBuilding || !!dialog || !!failedPhoto} value={buildingId ?? ''} onChange={async (event) => {
            if (!event.target.value || !selectBuilding) return;
            setSwitchingBuilding(true);
            try { await selectBuilding(event.target.value); }
            catch { setActionError('No se pudo cambiar de edificio.'); }
            finally { setSwitchingBuilding(false); }
          }} className="min-h-12 rounded-[10px] border bg-white px-3" style={{ borderColor: colors.border }}>
            <option value="">Seleccionar edificio</option>
            {buildingIds.map((id) => <option key={id} value={id}>Edificio {id.slice(0, 8)}</option>)}
          </select>
        </label>
      )}
      {!authLoading && !buildingId && <p role="alert" className="rounded-[10px] border bg-white p-4 text-sm">Selecciona un edificio con turno activo para consultar entregas.</p>}

      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={!buildingId || switchingBuilding || uncertainCreate || submitting || !!failedPhoto} onClick={openCreate} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-[14px] px-5 text-lg font-semibold text-[#FFF7ED] disabled:opacity-50" style={{ backgroundColor: colors.primary }}>
          <FigmaIcon name="add" /> + Nuevo delivery
        </button>

      </div>

      {failedPhoto && <div role="alert" className="rounded-lg border p-4 text-sm">
        La entrega ya está registrada. Falta adjuntar su foto.
        <button type="button" disabled={submitting} className="ml-3 min-h-12 underline" onClick={async () => {
          if (mutationLock.current) return;
          mutationLock.current = true; setSubmitting(true); setActionError(null);
          try { await deliveriesApi.uploadPhoto(failedPhoto.deliveryId, failedPhoto.file); setFailedPhoto(null); setNotice('Foto adjuntada a la entrega existente.'); }
          catch { setActionError('No se pudo adjuntar la foto. Reintenta sobre esta misma entrega.'); }
          finally { mutationLock.current = false; setSubmitting(false); }
        }}>Reintentar foto</button>
        <button type="button" disabled={submitting} className="ml-3 min-h-12 underline" onClick={() => setFailedPhoto(null)}>Continuar sin foto</button>
      </div>}
      {notice && <div role="status" className="rounded-[10px] border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">{notice}</div>}
      {actionError && !dialog && <div role="alert" className="rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{actionError}</div>}

      <button type="button" disabled={loading || submitting || switchingBuilding} onClick={async () => {
        await loadDeliveries();
      }} className="min-h-12 self-end rounded-lg border bg-white px-4 text-sm">Actualizar entregas</button>
      {uncertainCreate && !dialog && <p role="alert" className="rounded-lg border p-3 text-sm">Revisa la bandeja actualizada. Si confirmas que la entrega no existe, <button type="button" disabled={!createReviewReady || loading || !!loadError} onClick={() => setUncertainCreate(false)} className="underline">habilitar un nuevo registro</button>.</p>}
      <section className="rounded-[16px] border bg-white p-4 sm:p-6" style={{ borderColor: colors.border }}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold">Bandeja de deliveries</h2>
            <div role="tablist" aria-label="Filtrar entregas" className="mt-3 inline-flex rounded-[10px] bg-[#F4F4F0] p-1">
              <button type="button" role="tab" aria-selected={filter === 'pending'} onClick={() => { setFilter('pending'); setPage(1); }} className={`min-h-11 rounded-[10px] px-4 text-xs ${filter === 'pending' ? 'border bg-white font-medium' : ''}`} style={filter === 'pending' ? { borderColor: colors.border } : { color: colors.muted }}>
                Pendientes{pendingTotal !== null ? ` (${pendingTotal})` : ''}
              </button>
              <button type="button" role="tab" aria-selected={filter === 'picked-up'} onClick={() => { setFilter('picked-up'); setPage(1); }} className={`min-h-11 rounded-[10px] px-4 text-xs ${filter === 'picked-up' ? 'border bg-white font-medium' : ''}`} style={filter === 'picked-up' ? { borderColor: colors.border } : { color: colors.muted }}>
                Retirados hoy{pickedUpTodayTotal !== null ? ` (${pickedUpTodayTotal})` : ''}
              </button>
            </div>
          </div>
          <label className="flex min-h-12 w-full items-center gap-2 rounded-[10px] border px-3 sm:max-w-[280px]" style={{ borderColor: colors.border }}>
            <FigmaIcon name="search" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar en esta página…" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[#5C5C4C]" aria-label="Buscar entrega" />
          </label>
        </div>

        <div className="mt-4 space-y-3">
          {loading ? (
            [0, 1, 2].map((item) => <div key={item} className="h-[92px] animate-pulse rounded-[16px] border bg-[#FBFBF9]" style={{ borderColor: colors.border }} aria-label="Cargando entregas" />)
          ) : loadError ? (
            <div role="alert" className="flex flex-col items-start gap-3 rounded-[14px] border bg-[#FBFBF9] p-5 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: colors.border }}>
              <div>
                <h3 className="font-semibold">No pudimos cargar las entregas</h3>
                <p className="mt-1 text-sm" style={{ color: colors.muted }}>{loadError}</p>
              </div>
              <button type="button" onClick={() => void loadDeliveries()} className="min-h-10 rounded-[10px] px-4 text-sm font-medium text-white" style={{ backgroundColor: colors.primary }}>Reintentar</button>
            </div>
          ) : visibleDeliveries.length === 0 ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center rounded-[14px] border bg-[#FBFBF9] px-6 text-center" style={{ borderColor: colors.border }}>
              <span className="flex size-12 items-center justify-center rounded-[12px] border bg-white" style={{ borderColor: colors.border }}><FigmaIcon name="parcel" /></span>
              <h3 className="mt-3 font-semibold">{search ? 'No encontramos entregas' : filter === 'pending' ? 'No hay entregas pendientes' : 'No hay retiros registrados hoy'}</h3>
              <p className="mt-1 max-w-md text-sm" style={{ color: colors.muted }}>{search ? 'Prueba con otra unidad, tipo, empresa o guía de esta página.' : 'Las entregas de este filtro aparecerán aquí.'}</p>
            </div>
          ) : (
            visibleDeliveries.map((delivery) => {
              const age = daysWaiting(delivery.receivedAt);
              const pickedUp = delivery.status === 'retirado';
              return (
                <article key={delivery.id} className="flex flex-col gap-3 rounded-[16px] border bg-[#FBFBF9] p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-4" style={{ borderColor: colors.border }}>
                  <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[14px] border bg-white" style={{ borderColor: colors.border }}>
                    <FigmaIcon name="parcel" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg border bg-white px-2 py-1 font-mono text-xs" style={{ borderColor: colors.border }}>Unidad {delivery.unitCode ?? 'Sin asignar'}</span>
                      <span className="font-semibold">{delivery.type === 'paquete' ? 'Paquete' : delivery.type}</span>
                      {delivery.trackingNumber && <span className="rounded-lg border bg-white px-2 py-1 font-mono text-xs" style={{ borderColor: colors.border }}>{delivery.trackingNumber}</span>}
                      <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${pickedUp ? 'bg-green-100 text-green-800' : delivery.status === 'notificado' ? 'bg-[#FFEDD5]' : 'bg-[#F4F4F0]'}`} style={!pickedUp && delivery.status === 'notificado' ? { color: colors.primary } : undefined}>
                        {pickedUp ? 'Retirado' : delivery.status === 'notificado' ? 'Notificado' : 'Recibido'}
                      </span>
                    </div>
                    <p className="mt-2 text-sm" style={{ color: colors.muted }}>
                      {delivery.carrier ? `${delivery.carrier} · ` : ''}Recibido {formatReceived(delivery.receivedAt)}
                      {age > 0 && !pickedUp ? ` · ${age} ${age === 1 ? 'día' : 'días'} sin retirar` : ''}
                    </p>
                    {pickedUp && <p className="mt-1 text-sm" style={{ color: colors.muted }}>
                      Retirado por {delivery.pickedUpByPersonName || 'persona no disponible'}
                      {delivery.pickedUpAt ? ` · ${formatReceived(delivery.pickedUpAt)}` : ''}
                    </p>}
                  </div>
                  <fieldset disabled={switchingBuilding} className="flex shrink-0 flex-wrap gap-2 sm:ml-auto">
                    <button type="button" disabled={submitting} onClick={() => { setSelectedDelivery(delivery); setActionError(null); setDialog('attachments'); }} className="min-h-12 rounded-[10px] border px-3 text-sm">Ver adjuntos</button>
                    {!pickedUp && !delivery.unitId && <button type="button" disabled={submitting} onClick={() => { setSelectedDelivery(delivery); setAssignUnitId(''); setActionError(null); setDialog('assign'); void loadUnits(); }} className="min-h-12 rounded-[10px] border px-3 text-sm">Asignar unidad</button>}
                    {!pickedUp && !!delivery.unitId && delivery.status === 'recibido' && (
                      <button type="button" disabled={submitting} onClick={() => void notifyDelivery(delivery)} className="min-h-12 rounded-[10px] border bg-white px-3 text-sm font-medium hover:bg-[#F4F4F0] disabled:opacity-50" style={{ borderColor: colors.border }}>Notificar</button>
                    )}
                    {!pickedUp && !!delivery.unitId && (
                      <button type="button" disabled={submitting} onClick={() => { setSelectedDelivery(delivery); setActionError(null); setDialog('pickup'); }} className="min-h-12 rounded-[10px] px-5 text-sm font-medium text-white" style={{ backgroundColor: colors.primary }}>Retirar</button>
                    )}
                  </fieldset>
                </article>
              );
            })
          )}
        </div>
        {deliveries.total > deliveries.pageSize && (
          <div className="mt-4 flex items-center justify-end gap-3 text-sm">
            <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)} className="min-h-10 rounded-lg border px-3 disabled:opacity-50">Anterior</button>
            <span>Página {page} de {Math.ceil(deliveries.total / deliveries.pageSize)}</span>
            <button type="button" disabled={loading || page * deliveries.pageSize >= deliveries.total} onClick={() => setPage((current) => current + 1)} className="min-h-10 rounded-lg border px-3 disabled:opacity-50">Siguiente</button>
          </div>
        )}
      </section>

      {dialog === 'assign' && selectedDelivery && <Dialog title="Asignar unidad" icon="parcel" onClose={() => { if (!submitting) setDialog(null); }}>
        <form className="space-y-4 p-6" onSubmit={async (event) => {
          event.preventDefault();
          if (!assignUnitId || mutationLock.current) return;
          mutationLock.current = true; setSubmitting(true); setActionError(null);
          try { await deliveriesApi.assign(selectedDelivery.id, assignUnitId); setDialog(null); setNotice('Unidad asignada. Ya puedes notificar o retirar.'); await loadDeliveries(); }
          catch (error) { setActionError(error instanceof Error ? error.message : 'No se pudo asignar la unidad.'); }
          finally { mutationLock.current = false; setSubmitting(false); }
        }}>
          <p>Entrega {selectedDelivery.trackingNumber || selectedDelivery.id.slice(0, 8)}</p>
          <label className="flex flex-col gap-2">Unidad destino
            <select required disabled={unitsLoading || submitting} value={assignUnitId} onChange={(event) => setAssignUnitId(event.target.value)} className="min-h-12 rounded-lg border p-3">
              <option value="">Seleccionar unidad</option>
              {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.code}</option>)}
            </select>
          </label>
          {unitsError && <p role="alert">{unitsError} <button type="button" onClick={() => void loadUnits()}>Reintentar unidades</button></p>}
          {actionError && <p role="alert">{actionError}</p>}
          <button type="submit" disabled={submitting || unitsLoading || !!unitsError || !assignUnitId} className="min-h-12 rounded-lg border px-4">{submitting ? 'Asignando…' : 'Confirmar unidad'}</button>
        </form>
      </Dialog>}
      {dialog === 'attachments' && selectedDelivery && <Dialog title="Adjuntos de la entrega" icon="photo" onClose={() => setDialog(null)}><AttachmentsPanel delivery={selectedDelivery} /></Dialog>}
      {dialog === 'create' && buildingId && (
        <CreateDeliveryDialog
          buildingId={buildingId}
          blocked={uncertainCreate}
          units={units}
          unitsLoading={unitsLoading}
          unitsError={unitsError}
          submitting={submitting}
          submissionStep={submissionStep}
          error={actionError}
          onRetryUnits={() => void loadUnits()}
          onClose={() => { if (!submitting) { setDialog(null); setActionError(null); } }}
          onSubmit={(input, photo) => void createDelivery(input, photo)}
        />
      )}
      {dialog === 'pickup' && selectedDelivery && (
        <PickupDialog
          delivery={selectedDelivery}
          submitting={submitting}
          error={actionError}
          onClose={() => { if (!submitting) { setDialog(null); setSelectedDelivery(null); setActionError(null); } }}
          onClearError={() => setActionError(null)}
          onConfirm={pickUpDelivery}
        />
      )}
    </main>
  );
}
