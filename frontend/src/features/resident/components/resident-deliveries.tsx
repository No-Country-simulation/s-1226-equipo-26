'use client';

import Image from 'next/image';
import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';

type DeliveryStatus = 'RECEIVED' | 'NOTIFIED' | 'PICKED_UP';
type DeliveryTab = 'pending' | 'picked-up';

interface ResidentDelivery {
  id: string;
  carrier: string;
  description: string;
  receivedAt: string;
  pickupCode: string;
  status: DeliveryStatus;
  photos: string[];
  pickedUpAt?: string;
  pickupMethod?: 'código' | 'firma';
}

const demoDeliveries: ResidentDelivery[] = [
  {
    id: 'delivery-8492',
    carrier: 'Mercado Libre',
    description: 'Paquete',
    receivedAt: 'Recibido hoy 12:10 hs',
    pickupCode: '8492',
    status: 'NOTIFIED',
    photos: [],
  },
  {
    id: 'delivery-3105',
    carrier: 'PedidosYa',
    description: 'Sobre',
    receivedAt: 'Recibido hoy 10:45 hs',
    pickupCode: '3105',
    status: 'RECEIVED',
    photos: [],
  },
  {
    id: 'delivery-arg-1512',
    carrier: 'Correo Argentino',
    description: 'Paquete',
    receivedAt: 'Recibido el 15/12 18:20 hs',
    pickupCode: '6148',
    status: 'PICKED_UP',
    photos: [],
    pickedUpAt: '15/12 18:20 hs',
    pickupMethod: 'firma',
  },
];

const deliveryStatusClasses: Record<DeliveryStatus, string> = {
  RECEIVED: 'bg-[#FEF3C7] text-[#78350F]',
  NOTIFIED: 'bg-[#DBEAFE] text-[#1E3A8A]',
  PICKED_UP: 'bg-[#DCFCE7] text-[#14532D]',
};

function DeliveryPhoto({
  delivery,
  index,
  onSelect,
}: {
  delivery: ResidentDelivery;
  index: number;
  onSelect: () => void;
}) {
  const photo = delivery.photos[index];

  if (!photo) return null;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Ver foto ${index + 1} del paquete de ${delivery.carrier}`}
      className="relative size-16 shrink-0 overflow-hidden rounded-xl border border-[#E8E8E3] bg-[#F4F4F0] focus-visible:outline-2 focus-visible:outline-[#CA3500]"
    >
      <Image
        src={photo}
        alt={`Foto ${index + 1} del paquete de ${delivery.carrier}`}
        width={128}
        height={128}
        unoptimized
        className="size-full object-cover"
      />
      {delivery.photos.length > 1 && (
        <span className="absolute inset-x-0 bottom-0 bg-black/60 py-0.5 text-center text-[10px] font-medium text-white">
          {index + 1}/{delivery.photos.length}
        </span>
      )}
    </button>
  );
}

export function ResidentDeliveries() {
  const [tab, setTab] = useState<DeliveryTab>('pending');
  const [selectedPhoto, setSelectedPhoto] = useState<{
    deliveryId: string;
    index: number;
  } | null>(null);

  const pendingDeliveries = demoDeliveries.filter(
    (delivery) => delivery.status !== 'PICKED_UP',
  );
  const pickedUpDeliveries = demoDeliveries.filter(
    (delivery) => delivery.status === 'PICKED_UP',
  );
  const selectedDelivery = selectedPhoto
    ? demoDeliveries.find((delivery) => delivery.id === selectedPhoto.deliveryId)
    : undefined;
  const activePhoto = selectedDelivery?.photos[selectedPhoto?.index ?? -1];

  function movePhoto(offset: number) {
    if (!selectedPhoto || !selectedDelivery || selectedDelivery.photos.length < 2) return;
    setSelectedPhoto({
      deliveryId: selectedDelivery.id,
      index:
        (selectedPhoto.index + offset + selectedDelivery.photos.length) %
        selectedDelivery.photos.length,
    });
  }

  function renderPendingDelivery(delivery: ResidentDelivery) {
    const statusLabel = delivery.status === 'NOTIFIED' ? 'Notificado' : 'En portería';

    return (
      <article
        key={delivery.id}
        id={delivery.id}
        className="scroll-mt-32 flex flex-col gap-3 rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm transition-shadow target:border-[#CA3500] target:ring-2 target:ring-[#CA3500]/20"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${deliveryStatusClasses[delivery.status]}`}>
              {statusLabel}
            </span>
            <h2 className="mt-1 font-semibold">
              {delivery.carrier} · {delivery.description}
            </h2>
            <p className="mt-1 text-xs tabular-nums text-[#5C5C4C]">{delivery.receivedAt}</p>
          </div>
          {delivery.photos.length > 0 ? (
            <div className="flex max-w-[40%] shrink-0 gap-1.5 overflow-x-auto">
              {delivery.photos.map((_, index) => (
                <DeliveryPhoto
                  key={`${delivery.id}-photo-${index}`}
                  delivery={delivery}
                  index={index}
                  onSelect={() => setSelectedPhoto({ deliveryId: delivery.id, index })}
                />
              ))}
            </div>
          ) : (
            <div
              role="img"
              aria-label="No hay foto disponible"
              className="flex size-16 shrink-0 flex-col items-center justify-center rounded-xl border border-[#E8E8E3] bg-[#FBFBF9] text-[#5C5C4C]"
            >
              <Camera aria-hidden="true" size={20} />
              <span className="mt-1 text-[10px]">Foto</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E8E8E3] bg-[#FBFBF9] px-3 py-2.5">
          <span className="text-xs font-medium text-[#5C5C4C]">Código de retiro</span>
          <span className="font-mono text-lg font-semibold tracking-wider text-[#CA3500] tabular-nums">
            #{delivery.pickupCode}
          </span>
        </div>
        <p className="text-xs text-[#5C5C4C]">
          Dictá este código al personal de portería para retirar el paquete.
        </p>
      </article>
    );
  }

  return (
    <>
      <div className="px-4 pb-6">
        <header className="sticky top-0 z-10 -mx-4 space-y-3 border-b border-[#E8E8E3] bg-[#FBFBF9] px-4 pb-3 pt-4">
          <div>
            <h1 className="font-[family-name:var(--font-heading)] text-xl font-semibold">
              Entregas
            </h1>
            <p className="mt-0.5 text-xs text-[#5C5C4C]">Torre Andes · Unidad 402</p>
          </div>
          <div
            role="tablist"
            aria-label="Estado de entregas"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#F4F4F0] p-1"
          >
            <button
              id="deliveries-tab-pending"
              type="button"
              role="tab"
              aria-selected={tab === 'pending'}
              aria-controls="deliveries-panel"
              onClick={() => setTab('pending')}
              className={`h-10 rounded-lg text-sm font-medium ${
                tab === 'pending'
                  ? 'bg-white text-[#0C0C09] shadow-sm'
                  : 'text-[#5C5C4C]'
              }`}
            >
              Pendientes ({pendingDeliveries.length})
            </button>
            <button
              id="deliveries-tab-picked-up"
              type="button"
              role="tab"
              aria-selected={tab === 'picked-up'}
              aria-controls="deliveries-panel"
              onClick={() => setTab('picked-up')}
              className={`h-10 rounded-lg text-sm font-medium ${
                tab === 'picked-up'
                  ? 'bg-white text-[#0C0C09] shadow-sm'
                  : 'text-[#5C5C4C]'
              }`}
            >
              Retiradas
            </button>
          </div>
        </header>

        <section
          id="deliveries-panel"
          role="tabpanel"
          aria-labelledby={
            tab === 'pending' ? 'deliveries-tab-pending' : 'deliveries-tab-picked-up'
          }
          className="space-y-4 pt-4"
          aria-label={tab === 'pending' ? 'Entregas pendientes' : 'Entregas retiradas'}
        >
          {tab === 'pending' ? (
            <>
              {pendingDeliveries.length > 0 ? (
                <div className="space-y-3">
                  {pendingDeliveries.map(renderPendingDelivery)}
                </div>
              ) : (
                <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-6 text-center text-sm text-[#5C5C4C]">
                  No hay entregas pendientes.
                </p>
              )}
              {pickedUpDeliveries.length > 0 && (
                <section className="space-y-2 border-t border-[#E8E8E3] pt-3">
                  <h2 className="text-xs font-semibold text-[#5C5C4C]">
                    Retiradas recientes
                  </h2>
                  {pickedUpDeliveries.slice(0, 1).map((delivery) => (
                    <RetiredDeliveryCard key={delivery.id} delivery={delivery} />
                  ))}
                </section>
              )}
            </>
          ) : pickedUpDeliveries.length > 0 ? (
            <div className="space-y-3">
              {pickedUpDeliveries.map((delivery) => (
                <RetiredDeliveryCard key={delivery.id} delivery={delivery} />
              ))}
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#D8D8D0] p-6 text-center text-sm text-[#5C5C4C]">
              No hay entregas retiradas.
            </p>
          )}
        </section>
      </div>

      <Dialog
        open={selectedPhoto !== null && activePhoto !== undefined}
        onOpenChange={(open) => {
          if (!open) setSelectedPhoto(null);
        }}
      >
        <DialogContent className="max-w-[calc(100%-2rem)] gap-4 p-4 sm:max-w-lg">
          <DialogHeader className="pr-8">
            <DialogTitle>Foto del paquete</DialogTitle>
            <DialogDescription>
              {selectedDelivery?.carrier}
              {selectedDelivery && selectedPhoto && selectedDelivery.photos.length > 1
                ? ` · Foto ${selectedPhoto.index + 1} de ${selectedDelivery.photos.length}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {activePhoto && (
            <Image
              src={activePhoto}
              alt={`Foto del paquete de ${selectedDelivery?.carrier ?? 'la entrega'}`}
              width={960}
              height={720}
              unoptimized
              className="max-h-[60dvh] w-full rounded-xl object-contain"
            />
          )}
          {selectedDelivery && selectedDelivery.photos.length > 1 && (
            <div className="flex justify-between">
              <button
                type="button"
                aria-label="Ver foto anterior"
                onClick={() => movePhoto(-1)}
                className="flex size-10 items-center justify-center rounded-full border border-[#E8E8E3] text-[#5C5C4C]"
              >
                <ChevronLeft aria-hidden="true" size={20} />
              </button>
              <button
                type="button"
                aria-label="Ver foto siguiente"
                onClick={() => movePhoto(1)}
                className="flex size-10 items-center justify-center rounded-full border border-[#E8E8E3] text-[#5C5C4C]"
              >
                <ChevronRight aria-hidden="true" size={20} />
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RetiredDeliveryCard({ delivery }: { delivery: ResidentDelivery }) {
  return (
    <article className="flex items-start gap-3 rounded-2xl border border-[#E8E8E3] bg-white p-4 shadow-sm">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#14532D]">
        <CheckCircle2 aria-hidden="true" size={20} />
      </span>
      <div className="min-w-0 space-y-1">
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${deliveryStatusClasses.PICKED_UP}`}>
          Retirado
        </span>
        <p className="text-sm text-[#0C0C09]">
          {delivery.carrier} · Retirado el {delivery.pickedUpAt ?? delivery.receivedAt}
          {delivery.pickupMethod ? ` · Validado por ${delivery.pickupMethod}` : ''}
        </p>
      </div>
    </article>
  );
}
