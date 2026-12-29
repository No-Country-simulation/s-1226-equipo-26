import { BadRequestException } from '@nestjs/common';

// Misma regex UUID usada en visit.dto.ts y auth.controller.ts.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TodayVisitsQuery {
  buildingId: string;
}

/**
 * Parser estricto de `GET /porteria/visits/today`.
 *
 * `buildingId` es obligatorio: si falta, está vacío, llega repetido (array)
 * o no es un UUID válido, se rechaza con 400 nombrando el campo. No se asume
 * ni se agrega ningún edificio implícitamente (spec P1-8, plan §12.4).
 * El UUID válido se normaliza a minúsculas.
 */
export function parseTodayVisitsQuery(query: unknown): TodayVisitsQuery {
  if (query === null || typeof query !== 'object' || Array.isArray(query)) {
    throw new BadRequestException('buildingId: query inválida');
  }

  const raw = (query as Record<string, unknown>).buildingId;

  if (raw === undefined || raw === null) {
    throw new BadRequestException('buildingId: es obligatorio');
  }

  if (Array.isArray(raw)) {
    throw new BadRequestException(
      'buildingId: no debe repetirse; enviar un solo valor',
    );
  }

  if (typeof raw !== 'string' || !raw.trim()) {
    throw new BadRequestException('buildingId: debe ser un UUID no vacío');
  }

  const value = raw.trim();

  if (!UUID_RE.test(value)) {
    throw new BadRequestException('buildingId: debe ser un UUID válido');
  }

  return { buildingId: value.toLowerCase() };
}
