'use client';

import { useEffect, useRef, useState } from 'react';
import { deliveriesApi } from '../api/deliveries-api';
import type { Delivery, DeliveryAttachment } from '../types/delivery';

export function AttachmentsPanel({ delivery }: { delivery: Delivery }) {
  const [items, setItems] = useState<DeliveryAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<{ id: string; url: string; expiresIn: number } | null>(null);
  const [opening, setOpening] = useState(false);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    deliveriesApi.attachments(delivery.id).then(({ items }) => {
      if (active.current) { setItems(items); setError(null); }
    }).catch(() => {
      if (active.current) setError('No pudimos consultar los adjuntos.');
    }).finally(() => { if (active.current) setLoading(false); });
    return () => { active.current = false; };
  }, [delivery.id, attempt]);

  // Remove signed URLs from the view when their short lifetime expires.
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setPreview(null), preview.expiresIn * 1000);
    return () => window.clearTimeout(timer);
  }, [preview]);

  async function open(item: DeliveryAttachment) {
    if (opening) return;
    setOpening(true);
    setPreview(null);
    setError(null);
    try {
      const { url, expiresIn } = await deliveriesApi.attachmentUrl(delivery.id, item.id);
      if (active.current) setPreview({ id: item.id, url, expiresIn });
    } catch {
      if (active.current) setError('No pudimos abrir el adjunto. Solicita una URL nueva para reintentar.');
    } finally { if (active.current) setOpening(false); }
  }

  return <div className="space-y-4 p-6">
    <p>Entrega {delivery.trackingNumber || delivery.id.slice(0, 8)}</p>
    {loading ? <p role="status">Cargando adjuntos…</p> : items.length === 0 && !error && <p>Esta entrega no tiene adjuntos.</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => { setLoading(true); setAttempt((n) => n + 1); }} className="min-h-12 underline">Reintentar adjuntos</button></p>}
    {items.map((item) => <div key={item.id} className="rounded-lg border p-3">
      <p className="break-all">{item.kind === 'photo' ? 'Foto' : 'Firma'}: {item.fileName}</p>
      <button type="button" disabled={opening} onClick={() => void open(item)} className="min-h-12 underline">Abrir {item.kind === 'photo' ? 'foto' : 'firma'} / renovar URL</button>
      {preview?.id === item.id && (
        // URLs are requested on demand from the authorized backend, never persisted.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview.url} alt={item.kind === 'photo' ? 'Foto del paquete' : 'Firma de retiro'} referrerPolicy="no-referrer" className="mt-3 max-h-80 w-full object-contain"
          onError={() => { setPreview(null); setError('La imagen no está disponible. Solicita una URL nueva.'); }} />
      )}
    </div>)}
    <p className="text-sm text-zinc-600">Las imágenes se ocultan cuando vence la URL. Usa «renovar URL» para volver a abrirlas.</p>
  </div>;
}
