import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';

import { describe, expect, it } from 'vitest';

import {
  assertTicketTransition,
  computeSlaDueAt,
  deriveSlaState,
  parseTicketAssign,
  parseTicketComment,
  parseTicketCreate,
  parseTicketFilters,
  parseTicketStatus,
} from './ticket.model.js';

const HOUR = 3_600_000;
const T0 = new Date('2099-01-01T00:00:00.000Z');

const UNIT_ID = '11111111-1111-4111-8111-111111111111';
const BUILDING_ID = '22222222-2222-4222-8222-222222222222';
const PERSON_ID = '33333333-3333-4333-8333-333333333333';

describe('T-04 · assertTicketTransition (R-TIC-06 · RN-27 · RNF-21)', () => {
  it.each([
    ['abierto', 'en_curso'],
    ['abierto', 'resuelto'],
    ['en_curso', 'resuelto'],
    ['resuelto', 'en_curso'],
  ])('admite la transición %s → %s', (from, to) => {
    expect(() =>
      assertTicketTransition(from, to),
    ).not.toThrow();
  });

  it.each([
    ['abierto', 'abierto'],
    ['en_curso', 'en_curso'],
    ['resuelto', 'resuelto'],
    ['en_curso', 'abierto'],
    ['resuelto', 'abierto'],
  ])(
    'rechaza %s → %s con 409 (transición prohibido, incluido el mismo estado)',
    (from, to) => {
      expect(() => assertTicketTransition(from, to)).toThrow(
        ConflictException,
      );
    },
  );

  it.each([
    ['abierto', 'cerrado'],
    ['nuevo', 'en_curso'],
    ['abierto', ''],
  ])(
    'rechaza %s → %s con 400 (valor fuera de catálogo)',
    (from, to) => {
      expect(() => assertTicketTransition(from, to)).toThrow(
        BadRequestException,
      );
    },
  );
});

describe('T-04 · computeSlaDueAt (R-TIC-07 · RN-28)', () => {
  it.each([
    ['alta', 24],
    ['media', 72],
    ['baja', 120],
  ] as const)(
    'prioridad %s vence a las %i horas desde el instante dado',
    (priority, hours) => {
      expect(
        computeSlaDueAt(priority, T0).getTime(),
      ).toBe(T0.getTime() + hours * HOUR);
    },
  );

  it('la reapertura reinicia el plazo completo desde el instante de reapertura', () => {
    const reopen = new Date('2099-03-10T12:00:00.000Z');
    expect(computeSlaDueAt('alta', reopen).toISOString()).toBe(
      '2099-03-11T12:00:00.000Z',
    );
  });
});

describe('T-04 · deriveSlaState (R-TIC-07)', () => {
  const slaDueAt = new Date(T0.getTime() + 24 * HOUR);

  it('en_plazo mientras now no supere el vencimiento', () => {
    expect(
      deriveSlaState({
        status: 'abierto',
        slaDueAt,
        resolvedAt: null,
        now: new Date(T0.getTime() + 23 * HOUR),
      }),
    ).toBe('en_plazo');
  });

  it('borde exacto now == slaDueAt sigue en_plazo', () => {
    expect(
      deriveSlaState({
        status: 'en_curso',
        slaDueAt,
        resolvedAt: null,
        now: slaDueAt,
      }),
    ).toBe('en_plazo');
  });

  it('vencido solo cuando now > slaDueAt', () => {
    expect(
      deriveSlaState({
        status: 'abierto',
        slaDueAt,
        resolvedAt: null,
        now: new Date(slaDueAt.getTime() + 1),
      }),
    ).toBe('vencido');
  });

  it('resuelto evalúa contra resolvedAt e ignora now (SLA detenido)', () => {
    expect(
      deriveSlaState({
        status: 'resuelto',
        slaDueAt,
        resolvedAt: new Date(T0.getTime() + 20 * HOUR),
        now: new Date(T0.getTime() + 90 * 24 * HOUR),
      }),
    ).toBe('resuelto_en_plazo');
  });

  it('resuelto_fuera_de_plazo cuando resolvedAt > slaDueAt', () => {
    const resolvedAt = new Date(slaDueAt.getTime() + 1);
    expect(
      deriveSlaState({
        status: 'resuelto',
        slaDueAt,
        resolvedAt,
        now: resolvedAt,
      }),
    ).toBe('resuelto_fuera_de_plazo');
  });

  it('borde resolvedAt == slaDueAt es resuelto_en_plazo', () => {
    expect(
      deriveSlaState({
        status: 'resuelto',
        slaDueAt,
        resolvedAt: slaDueAt,
        now: slaDueAt,
      }),
    ).toBe('resuelto_en_plazo');
  });

  it('sin slaDueAt no hay estado que derivar', () => {
    expect(
      deriveSlaState({
        status: 'abierto',
        slaDueAt: null,
        resolvedAt: null,
        now: T0,
      }),
    ).toBeNull();
  });

  it('reapertura: el plazo nuevo completo deja en_plazo aunque el anterior haya vencido', () => {
    const reopen = new Date(T0.getTime() + 30 * 24 * HOUR);
    const newSlaDueAt = computeSlaDueAt('alta', reopen);
    expect(
      deriveSlaState({
        status: 'en_curso',
        slaDueAt: newSlaDueAt,
        resolvedAt: null,
        now: reopen,
      }),
    ).toBe('en_plazo');
  });
});

describe('T-04 · parseTicketCreate (R-TIC-01 · R-TIC-02 · R-TIC-10)', () => {
  const valid = {
    type: 'incidente',
    priority: 'alta',
    title: 'Fuga de agua',
    description: 'Fuga en la cocina',
    unitId: UNIT_ID,
  };

  it('acepta creación con unidad, recorta textos y canonicaliza UUID', () => {
    expect(
      parseTicketCreate({
        ...valid,
        title: '  Fuga de agua  ',
        unitId: UNIT_ID.toUpperCase(),
      }),
    ).toEqual({
      type: 'incidente',
      priority: 'alta',
      title: 'Fuga de agua',
      description: 'Fuga en la cocina',
      unitId: UNIT_ID,
    });
  });

  it('acepta área común con buildingId y sin unitId', () => {
    expect(
      parseTicketCreate({
        type: 'solicitud',
        priority: 'baja',
        title: 'Luz quemada',
        description: 'Luz del hall',
        buildingId: BUILDING_ID,
      }),
    ).toEqual({
      type: 'solicitud',
      priority: 'baja',
      title: 'Luz quemada',
      description: 'Luz del hall',
      buildingId: BUILDING_ID,
    });
  });

  it('acepta buildingId y unitId juntos', () => {
    expect(
      parseTicketCreate({
        ...valid,
        buildingId: BUILDING_ID,
      }),
    ).toMatchObject({
      buildingId: BUILDING_ID,
      unitId: UNIT_ID,
    });
  });

  it('rechaza sin buildingId ni unitId con 400 que nombra buildingId', () => {
    try {
      parseTicketCreate({
        type: 'incidente',
        priority: 'alta',
        title: 't',
        description: 'd',
      });
      expect.unreachable('debió rechazar');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toContain('buildingId');
    }
  });

  it.each([
    { body: { ...valid, type: undefined }, field: 'type' },
    { body: { ...valid, type: 'otro' }, field: 'type' },
    { body: { ...valid, priority: 'urgente' }, field: 'priority' },
    { body: { ...valid, title: '' }, field: 'title' },
    { body: { ...valid, title: '   ' }, field: 'title' },
    { body: { ...valid, description: undefined }, field: 'description' },
    { body: { ...valid, unitId: 'no-uuid' }, field: 'unitId' },
    { body: { ...valid, buildingId: 'no-uuid' }, field: 'buildingId' },
  ])('rechaza con 400 nombrando el campo $field', ({ body, field }) => {
    try {
      parseTicketCreate(body);
      expect.unreachable('debió rechazar');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toContain(field);
    }
  });

  it('rechaza campos no permitidos con 400', () => {
    expect(() =>
      parseTicketCreate({ ...valid, extra: true }),
    ).toThrow(BadRequestException);
  });
});

describe('T-04 · parseTicketFilters (R-TIC-01 · R-TIC-03 · R-TIC-10)', () => {
  it('aplica paginación por defecto sin query', () => {
    expect(parseTicketFilters({})).toEqual({
      page: 1,
      pageSize: 20,
      skip: 0,
    });
  });

  it('acepta todos los filtros', () => {
    expect(
      parseTicketFilters({
        buildingId: BUILDING_ID,
        unitId: UNIT_ID,
        type: 'mantenimiento',
        status: 'en_curso',
        priority: 'media',
        assignedToPersonId: PERSON_ID,
        page: '2',
        pageSize: '50',
      }),
    ).toEqual({
      buildingId: BUILDING_ID,
      unitId: UNIT_ID,
      type: 'mantenimiento',
      status: 'en_curso',
      priority: 'media',
      assignedToPersonId: PERSON_ID,
      page: 2,
      pageSize: 50,
      skip: 50,
    });
  });

  it.each([
    { query: { status: 'cerrado' }, field: 'status' },
    { query: { type: 'otro' }, field: 'type' },
    { query: { priority: 'urgente' }, field: 'priority' },
    { query: { buildingId: 'no-uuid' }, field: 'buildingId' },
    { query: { page: '0' }, field: 'page' },
    { query: { pageSize: '101' }, field: 'pageSize' },
    { query: { pageSize: '0' }, field: 'pageSize' },
  ])('rechaza con 400 nombrando el campo $field', ({ query, field }) => {
    try {
      parseTicketFilters(query);
      expect.unreachable('debió rechazar');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toContain(field);
    }
  });

  it('rechaza campos no permitidos con 400', () => {
    expect(() =>
      parseTicketFilters({ q: 'texto' }),
    ).toThrow(BadRequestException);
  });
});

describe('T-04 · parseTicketAssign (R-TIC-05 · R-TIC-10)', () => {
  it('acepta el UUID del responsable y lo canonicaliza', () => {
    expect(
      parseTicketAssign({
        assignedToPersonId: PERSON_ID.toUpperCase(),
      }),
    ).toEqual({ assignedToPersonId: PERSON_ID });
  });

  it('rechaza null con 400 (la desasignación no existe en el MVP)', () => {
    expect(() =>
      parseTicketAssign({ assignedToPersonId: null }),
    ).toThrow(BadRequestException);
  });

  it('rechaza faltante con 400', () => {
    expect(() => parseTicketAssign({})).toThrow(
      BadRequestException,
    );
  });

  it('rechaza campos no permitidos con 400', () => {
    expect(() =>
      parseTicketAssign({
        assignedToPersonId: PERSON_ID,
        status: 'en_curso',
      }),
    ).toThrow(BadRequestException);
  });
});

describe('T-04 · parseTicketStatus (R-TIC-06 · R-TIC-10)', () => {
  it.each([['abierto'], ['en_curso'], ['resuelto']])(
    'acepta el estado %s',
    (status) => {
      expect(parseTicketStatus({ status })).toEqual({
        status,
      });
    },
  );

  it('rechaza fuera de catálogo con 400 que nombra status', () => {
    try {
      parseTicketStatus({ status: 'cerrado' });
      expect.unreachable('debió rechazar');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toContain('status');
    }
  });

  it('rechaza campos no permitidos con 400', () => {
    expect(() =>
      parseTicketStatus({
        status: 'abierto',
        assignedToPersonId: PERSON_ID,
      }),
    ).toThrow(BadRequestException);
  });
});

describe('T-04 · parseTicketComment (R-TIC-08 · R-TIC-10)', () => {
  it('recorta el contenido y lo acepta', () => {
    expect(
      parseTicketComment({ content: '  Ya revisado  ' }),
    ).toEqual({ content: 'Ya revisado' });
  });

  it.each([[''], ['   ']])(
    'rechaza contenido vacío con 400 que nombra content',
    (content) => {
      try {
        parseTicketComment({ content });
        expect.unreachable('debió rechazar');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as Error).message).toContain('content');
      }
    },
  );

  it('rechaza campos no permitidos con 400', () => {
    expect(() =>
      parseTicketComment({
        content: 'hola',
        authorPersonId: PERSON_ID,
      }),
    ).toThrow(BadRequestException);
  });
});
