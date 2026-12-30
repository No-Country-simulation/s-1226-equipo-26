import assert from 'node:assert/strict';
import test from 'node:test';
import { accessErrorMessage } from '../src/features/access/utils/access-errors.ts';

test('cada rechazo de pase tiene una explicación distinta', () => {
  const expectations = {
    expired: /vencido/, not_yet_valid: /todavía no está vigente/,
    revoked: /cancelado/, used: /ya se utilizó/, tampered: /Firma inválida/,
    unit_mismatch: /otra unidad/, building_mismatch: /otro edificio/,
    malformed: /No se puede leer/, not_found: /no encontrado/,
  };
  const results = Object.entries(expectations).map(([code, expected]) => {
    const message = accessErrorMessage(409, { code }, 'entry');
    assert.match(message, expected);
    return message;
  });
  assert.equal(new Set(results).size, results.length);
});

test('un 403 no expone detalles incluso si trae un motivo de pase', () => {
  assert.match(accessErrorMessage(403, { code: 'used', usedAt: '2026-12-30T00:00:00Z' }, 'entry'), /turno vigente/);
  assert.doesNotMatch(accessErrorMessage(403, { code: 'used' }, 'entry'), /ya se utilizó/);
});

test('un resultado de escritura desconocido pide comprobar la lista', () => {
  for (const action of ['entry', 'exit']) {
    assert.match(accessErrorMessage(undefined, undefined, action), /No pudimos confirmar el resultado/);
    assert.match(accessErrorMessage(500, { message: 'SQL detail' }, action), /Actualiza la lista/);
    assert.doesNotMatch(accessErrorMessage(500, { message: 'SQL detail' }, action), /SQL detail/);
  }
});

test('salida ya cerrada, sesión vencida y pase inexistente tienen mensajes propios', () => {
  assert.match(accessErrorMessage(409, {}, 'exit'), /ya se cerró/);
  assert.match(accessErrorMessage(401, {}, 'entry'), /sesión venció/);
  assert.match(accessErrorMessage(404, {}, 'entry'), /Pase no encontrado/);
});
