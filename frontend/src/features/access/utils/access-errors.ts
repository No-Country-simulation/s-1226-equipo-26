const messages: Record<string, string> = {
  malformed: 'No se puede leer este pase. Vuelve a escanearlo o escribe el código de seis dígitos.',
  tampered: 'Firma inválida: el QR está alterado o no es válido. Solicita un pase nuevo al residente.',
  not_found: 'Pase no encontrado. Comprueba el código y la unidad seleccionada.',
  no_active_shift: 'No tienes un turno vigente en este edificio. Actualiza tu sesión o consulta a administración.',
  building_mismatch: 'El pase corresponde a otro edificio. No se registró el ingreso.',
  unit_mismatch: 'El pase corresponde a otra unidad. Revisa la unidad destino.',
  expired: 'Pase vencido. Solicita al residente una nueva autorización.',
  not_yet_valid: 'El pase todavía no está vigente. Espera al inicio de su ventana de acceso.',
  revoked: 'Pase cancelado. El residente debe emitir una nueva autorización.',
  used: 'Este pase ya se utilizó. No se puede registrar otro ingreso. Revisa Personas dentro para registrar su salida, si corresponde.',
};

export function accessErrorMessage(status: number | undefined, data: unknown, action: 'entry' | 'exit' | 'load'): string {
  if (status === 401) return 'La sesión venció. Inicia sesión nuevamente.';
  if (status === 403) return messages.no_active_shift;
  const payload = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const code = typeof payload.code === 'string' ? payload.code : payload.message;
  if (typeof code === 'string' && messages[code]) {
    if (code === 'used' && typeof payload.usedAt === 'string' && !Number.isNaN(Date.parse(payload.usedAt))) {
      const usedAt = new Date(payload.usedAt).toLocaleString('es-CO').replace(/[.\s]+$/u, '');
      return `${messages.used} Ingreso anterior: ${usedAt}.`;
    }
    return messages[code];
  }
  if (status === 404 && action === 'entry') return messages.not_found;
  if (status === 409 && action === 'exit') return 'Este ingreso ya se cerró o no está disponible. Actualiza la lista antes de continuar.';
  if (status === 400) return 'Revisa el edificio, la unidad y el código ingresado.';
  if (action === 'load') return 'No se pudo actualizar la información. Revisa tu conexión y vuelve a intentar.';
  // Una respuesta perdida no prueba que la escritura haya fallado: nunca reintentar automáticamente.
  return 'No pudimos confirmar el resultado. Actualiza la lista de personas dentro antes de volver a intentar.';
}
