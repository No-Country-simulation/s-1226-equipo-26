'use client';

import { useEffect, useRef, useState } from 'react';
import type { IScannerControls } from '@zxing/browser';

export function QrScanner({ onRead }: { onRead: (token: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const read = useRef(onRead);
  const [error, setError] = useState('');
  useEffect(() => { read.current = onRead; }, [onRead]);
  useEffect(() => {
    let cancelled = false;
    let delivered = false;
    let controls: IScannerControls | undefined;
    const stop = () => {
      controls?.stop();
      const stream = video.current?.srcObject;
      if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop());
    };
    const onVisibility = () => {
      if (document.hidden) {
        cancelled = true;
        stop();
        setError('La cámara se pausó al salir de la pantalla. Ciérrala y actívala nuevamente.');
      }
    };
    const start = async () => {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('secure-context');
        }
        const { BrowserQRCodeReader } = await import('@zxing/browser');
        if (cancelled || !video.current) return;
        const reader = new BrowserQRCodeReader();
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          video.current,
          (result, _error, scannerControls) => {
            if (!result || delivered || cancelled) return;
            delivered = true;
            scannerControls.stop();
            read.current(result.getText());
          },
        );
        if (cancelled || delivered) controls.stop();
      } catch (cause) {
        if (cancelled) return;
        const name = cause instanceof Error ? cause.name : '';
        setError(name === 'NotAllowedError'
          ? 'Permiso de cámara denegado. Habilítalo en el navegador o usa el código manual.'
          : 'Cámara no disponible. Usa el código manual. En tablet, la cámara requiere HTTPS; localhost también permite el escaneo.');
      }
    };
    void start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { cancelled = true; stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  return <div className="relative flex min-h-80 items-center justify-center overflow-hidden rounded-2xl bg-[#0C0C09] text-white">
    <video ref={video} muted playsInline autoPlay aria-label="Cámara para escanear el pase QR" className="h-80 w-full object-cover" />
    {error ? <p role="alert" className="absolute inset-0 flex items-center justify-center bg-[#0C0C09] p-6 text-center">{error}</p>
      : <div aria-hidden="true" className="pointer-events-none absolute h-52 w-52 rounded-2xl border-4 border-white/80" />}
  </div>;
}
