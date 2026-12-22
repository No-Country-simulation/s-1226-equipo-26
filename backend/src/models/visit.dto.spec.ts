import { BadRequestException } from '@nestjs/common';

import {
  MAX_OCCURRENCES,
  parsePageQuery,
  parseUuidParam,
  parseVisitCreate,
  parseVisitListQuery,
} from './visit.dto.js';

// Reloj inyectable: NOW es el instante de creación en todos los tests (nunca el reloj real).
const NOW = new Date('2026-12-20T12:00:00-03:00');

const UNIT_ID = '123e4567-e89b-42d3-a456-426614174000';

const visitaSimpleValida = {
  unitId: UNIT_ID,
  visitorName: 'Visitante de prueba',
  reason: 'Visita familiar',
  validFrom: '2026-12-20T14:00:00-03:00',
  validTo: '2026-12-20T18:00:00-03:00',
};

/** Afirma el rechazo de frontera: BadRequestException (400) cuyo message abre con la ruta del campo. */
function expectRechazo(body: unknown, ruta: RegExp, now: Date = NOW): void {
  let lanzado: unknown;
  try {
    parseVisitCreate(body, now);
  } catch (error) {
    lanzado = error;
  }
  expect(lanzado).toBeInstanceOf(BadRequestException);
  const error = lanzado as BadRequestException;
  expect(error.getStatus()).toBe(400);
  expect(error.message).toMatch(ruta);
}

describe('parseVisitCreate · visita simple (R-ACC-01 · RN-09 · RN-12)', () => {
  it('ACEPTACIÓN R-ACC-01: normaliza la visita simple con fechas Date, unitId en minúscula y passWindow heredado', () => {
    const resultado = parseVisitCreate(
      { ...visitaSimpleValida, unitId: UNIT_ID.toUpperCase() },
      NOW,
    );

    expect(resultado).toEqual({
      kind: 'simple',
      unitId: UNIT_ID,
      visitorName: 'Visitante de prueba',
      reason: 'Visita familiar',
      occurrences: [
        {
          validFrom: new Date('2026-12-20T14:00:00-03:00'),
          validTo: new Date('2026-12-20T18:00:00-03:00'),
          passWindow: {
            validFrom: new Date('2026-12-20T14:00:00-03:00'),
            validTo: new Date('2026-12-20T18:00:00-03:00'),
          },
        },
      ],
    });
  });

  it('rechaza validFrom igual o anterior a now con 400 en la ruta validFrom (RN-09, frontera estricta)', () => {
    // Mismo instante que now expresado con "Z": la comparación es de instantes, no de strings.
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-20T12:00:00-03:00' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-20T15:00:00Z' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-20T11:59:59-03:00' }, /^validFrom:/);
  });

  it('rechaza validTo igual o anterior a validFrom con 400 en la ruta validTo', () => {
    expectRechazo({ ...visitaSimpleValida, validTo: '2026-12-20T14:00:00-03:00' }, /^validTo:/);
    expectRechazo({ ...visitaSimpleValida, validTo: '2026-12-20T13:00:00-03:00' }, /^validTo:/);
  });

  it('rechaza fechas que no son ISO 8601 con hora y offset con 400 en la ruta del campo', () => {
    expectRechazo({ ...visitaSimpleValida, validFrom: 'no-es-fecha' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validTo: 'no-es-fecha' }, /^validTo:/);
    // Solo fecha, sin hora ni offset: el contrato son instantes con zona (plan §5.1), no fechas locales.
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-25' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validTo: '2026-12-21' }, /^validTo:/);
  });

  it('normaliza un passWindow acotado y hereda el límite que se omite (RN-12)', () => {
    const acotado = parseVisitCreate(
      {
        ...visitaSimpleValida,
        passWindow: {
          validFrom: '2026-12-20T15:00:00-03:00',
          validTo: '2026-12-20T16:00:00-03:00',
        },
      },
      NOW,
    );
    expect(acotado.occurrences[0].passWindow).toEqual({
      validFrom: new Date('2026-12-20T15:00:00-03:00'),
      validTo: new Date('2026-12-20T16:00:00-03:00'),
    });

    const soloFrom = parseVisitCreate(
      { ...visitaSimpleValida, passWindow: { validFrom: '2026-12-20T15:00:00-03:00' } },
      NOW,
    );
    expect(soloFrom.occurrences[0].passWindow).toEqual({
      validFrom: new Date('2026-12-20T15:00:00-03:00'),
      validTo: new Date('2026-12-20T18:00:00-03:00'),
    });

    const soloTo = parseVisitCreate(
      { ...visitaSimpleValida, passWindow: { validTo: '2026-12-20T16:00:00-03:00' } },
      NOW,
    );
    expect(soloTo.occurrences[0].passWindow).toEqual({
      validFrom: new Date('2026-12-20T14:00:00-03:00'),
      validTo: new Date('2026-12-20T16:00:00-03:00'),
    });
  });

  it('acepta un passWindow con los límites exactos de la visita (límites inclusivos)', () => {
    const resultado = parseVisitCreate(
      {
        ...visitaSimpleValida,
        passWindow: {
          validFrom: visitaSimpleValida.validFrom,
          validTo: visitaSimpleValida.validTo,
        },
      },
      NOW,
    );
    expect(resultado.occurrences[0].passWindow).toEqual({
      validFrom: new Date(visitaSimpleValida.validFrom),
      validTo: new Date(visitaSimpleValida.validTo),
    });
  });

  it('rechaza un passWindow que excede la ventana de la visita con 400 en la ruta del límite que excede (RN-12)', () => {
    expectRechazo(
      { ...visitaSimpleValida, passWindow: { validFrom: '2026-12-20T13:00:00-03:00' } },
      /^passWindow\.validFrom:/,
    );
    expectRechazo(
      { ...visitaSimpleValida, passWindow: { validTo: '2026-12-20T19:00:00-03:00' } },
      /^passWindow\.validTo:/,
    );
  });

  it('rechaza un passWindow invertido con 400 en la ruta del límite provisto (RN-12)', () => {
    // Ambos límites provistos: la ruta es la del validTo del pase.
    expectRechazo(
      {
        ...visitaSimpleValida,
        passWindow: {
          validFrom: '2026-12-20T17:00:00-03:00',
          validTo: '2026-12-20T16:00:00-03:00',
        },
      },
      /^passWindow\.validTo:/,
    );
    // Solo validFrom provisto, al cierre de la visita: el validTo heredado queda invertido.
    expectRechazo(
      { ...visitaSimpleValida, passWindow: { validFrom: '2026-12-20T18:00:00-03:00' } },
      /^passWindow\.validFrom:/,
    );
  });

  it('rechaza unitId, visitorName o reason inválidos con 400 en la ruta del campo', () => {
    expectRechazo({ ...visitaSimpleValida, unitId: 'no-es-uuid' }, /^unitId:/);
    expectRechazo({ ...visitaSimpleValida, unitId: undefined }, /^unitId:/);
    expectRechazo({ ...visitaSimpleValida, visitorName: '' }, /^visitorName:/);
    expectRechazo({ ...visitaSimpleValida, reason: '   ' }, /^reason:/);
  });

  it('rechaza un cuerpo que no es un objeto con 400', () => {
    expectRechazo(null, /cuerpo/);
    expectRechazo([], /cuerpo/);
  });

  it('rechaza un passWindow que no es un objeto con 400 en la ruta passWindow', () => {
    expectRechazo({ ...visitaSimpleValida, passWindow: 'no-es-objeto' }, /^passWindow:/);
    expectRechazo({ ...visitaSimpleValida, passWindow: null }, /^passWindow:/);
  });

  it('ignora las propiedades extra del cuerpo (patrón del proyecto)', () => {
    const resultado = parseVisitCreate(
      { ...visitaSimpleValida, comentario: 'extra', tags: ['a', 'b'] },
      NOW,
    );
    expect(resultado.kind).toBe('simple');
    expect(resultado).not.toHaveProperty('comentario');
  });
});

describe('parseVisitCreate · visita recurrente (R-ACC-10)', () => {
  const visitaRecurrenteValida = {
    unitId: UNIT_ID,
    visitorName: 'Visitante de prueba',
    reason: 'Visita familiar',
    recurrence: {
      occurrences: [
        {
          validFrom: '2026-12-20T14:00:00-03:00',
          validTo: '2026-12-20T16:00:00-03:00',
        },
        {
          validFrom: '2026-12-21T14:00:00-03:00',
          validTo: '2026-12-21T16:00:00-03:00',
          passWindow: { validFrom: '2026-12-21T15:00:00-03:00' },
        },
      ],
    },
  };

  it('ACEPTACIÓN R-ACC-10: normaliza N ocurrencias con fechas Date y passWindow efectivo por ocurrencia', () => {
    const resultado = parseVisitCreate(visitaRecurrenteValida, NOW);

    expect(resultado).toEqual({
      kind: 'recurrente',
      unitId: UNIT_ID,
      visitorName: 'Visitante de prueba',
      reason: 'Visita familiar',
      occurrences: [
        {
          validFrom: new Date('2026-12-20T14:00:00-03:00'),
          validTo: new Date('2026-12-20T16:00:00-03:00'),
          passWindow: {
            validFrom: new Date('2026-12-20T14:00:00-03:00'),
            validTo: new Date('2026-12-20T16:00:00-03:00'),
          },
        },
        {
          validFrom: new Date('2026-12-21T14:00:00-03:00'),
          validTo: new Date('2026-12-21T16:00:00-03:00'),
          passWindow: {
            validFrom: new Date('2026-12-21T15:00:00-03:00'),
            validTo: new Date('2026-12-21T16:00:00-03:00'),
          },
        },
      ],
    });
  });

  it('discrimina la variante por la presencia de recurrence, aunque el cuerpo traiga validFrom de nivel superior', () => {
    const resultado = parseVisitCreate(
      {
        ...visitaRecurrenteValida,
        validFrom: '2026-12-20T14:00:00-03:00',
        validTo: '2026-12-20T18:00:00-03:00',
      },
      NOW,
    );
    expect(resultado.kind).toBe('recurrente');
    expect(resultado.occurrences).toHaveLength(2);
  });

  it('rechaza una recurrence inválida (no objeto, sin occurrences, no array o vacía) con 400 en su ruta', () => {
    expectRechazo({ ...visitaRecurrenteValida, recurrence: null }, /^recurrence:/);
    expectRechazo({ ...visitaRecurrenteValida, recurrence: {} }, /^recurrence\.occurrences:/);
    expectRechazo(
      { ...visitaRecurrenteValida, recurrence: { occurrences: 'no-array' } },
      /^recurrence\.occurrences:/,
    );
    expectRechazo(
      { ...visitaRecurrenteValida, recurrence: { occurrences: [] } },
      /^recurrence\.occurrences:/,
    );
  });

  it('rechaza 32 ocurrencias con 400 en recurrence.occurrences indicando el máximo (UC-07)', () => {
    const occurrence = {
      validFrom: '2026-12-20T14:00:00-03:00',
      validTo: '2026-12-20T16:00:00-03:00',
    };
    const occurrences = Array.from({ length: 32 }, () => ({ ...occurrence }));

    expectRechazo(
      { ...visitaRecurrenteValida, recurrence: { occurrences } },
      /^recurrence\.occurrences:.*31/,
    );
  });

  it('rechaza una fecha inválida o no futura en la ocurrencia i con la ruta indexada recurrence.occurrences[i]', () => {
    const ocurrenciaValida = {
      validFrom: '2026-12-20T14:00:00-03:00',
      validTo: '2026-12-20T16:00:00-03:00',
    };

    expectRechazo(
      {
        ...visitaRecurrenteValida,
        recurrence: {
          occurrences: [
            ocurrenciaValida,
            { validFrom: 'no-es-fecha', validTo: '2026-12-21T16:00:00-03:00' },
          ],
        },
      },
      /^recurrence\.occurrences\[1\]\.validFrom:/,
    );
    // Instante igual a now en la segunda ocurrencia (frontera estricta RN-09).
    expectRechazo(
      {
        ...visitaRecurrenteValida,
        recurrence: {
          occurrences: [
            ocurrenciaValida,
            {
              validFrom: '2026-12-20T12:00:00-03:00',
              validTo: '2026-12-21T16:00:00-03:00',
            },
          ],
        },
      },
      /^recurrence\.occurrences\[1\]\.validFrom:/,
    );
  });

  it('rechaza una ocurrencia que no es un objeto con 400 en recurrence.occurrences[i]', () => {
    expectRechazo(
      { ...visitaRecurrenteValida, recurrence: { occurrences: ['no-es-objeto'] } },
      /^recurrence\.occurrences\[0\]:/,
    );
  });

  it('acepta 31 ocurrencias y expone MAX_OCCURRENCES = 31 como constante de contrato', () => {
    expect(MAX_OCCURRENCES).toBe(31);
    const occurrence = {
      validFrom: '2026-12-20T14:00:00-03:00',
      validTo: '2026-12-20T16:00:00-03:00',
    };

    const resultado = parseVisitCreate(
      {
        ...visitaRecurrenteValida,
        recurrence: {
          occurrences: Array.from({ length: 31 }, () => ({ ...occurrence })),
        },
      },
      NOW,
    );

    expect(resultado.kind).toBe('recurrente');
    expect(resultado.occurrences).toHaveLength(31);
  });

  it('rechaza validTo o passWindow inválidos en la ocurrencia i con la ruta indexada', () => {
    expectRechazo(
      {
        ...visitaRecurrenteValida,
        recurrence: {
          occurrences: [
            {
              validFrom: '2026-12-20T14:00:00-03:00',
              validTo: '2026-12-20T14:00:00-03:00',
            },
          ],
        },
      },
      /^recurrence\.occurrences\[0\]\.validTo:/,
    );
    expectRechazo(
      {
        ...visitaRecurrenteValida,
        recurrence: {
          occurrences: [
            {
              validFrom: '2026-12-20T14:00:00-03:00',
              validTo: '2026-12-20T16:00:00-03:00',
              passWindow: { validTo: '2026-12-20T17:00:00-03:00' },
            },
          ],
        },
      },
      /^recurrence\.occurrences\[0\]\.passWindow\.validTo:/,
    );
  });
});

describe('parseVisitCreate · guarda de fecha inválida (caracterización de comportamiento existente)', () => {
  it('rechaza con 400 las entradas que pasan la regex ISO pero son fecha inválida (mes 13, día 32, hora 25, minuto 60)', () => {
    // Sin la guarda Number.isNaN de parseInstant, new Date() devuelve Invalid Date y las
    // comparaciones con NaN son falsas: la entrada se aceptaría y llegaría a Prisma como 500.
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-13-01T00:00:00Z' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-21T25:00:00Z' }, /^validFrom:/);
    expectRechazo({ ...visitaSimpleValida, validFrom: '2026-12-21T00:60:00Z' }, /^validFrom:/);
    expectRechazo(
      {
        unitId: UNIT_ID,
        visitorName: 'Visitante de prueba',
        reason: 'Visita familiar',
        recurrence: {
          occurrences: [
            {
              validFrom: '2026-12-20T14:00:00-03:00',
              validTo: '2026-12-20T16:00:00-03:00',
            },
            {
              validFrom: '2026-12-21T14:00:00-03:00',
              validTo: '2026-01-32T00:00:00Z',
            },
          ],
        },
      },
      /^recurrence\.occurrences\[1\]\.validTo:/,
    );
  });
});

describe('lectura de visitas · query y UUID (R-ACC-02)', () => {
  function expectQueryRechazo(operation: () => unknown, ruta: RegExp): void {
    let lanzado: unknown;
    try {
      operation();
    } catch (error) {
      lanzado = error;
    }
    expect(lanzado).toBeInstanceOf(BadRequestException);
    const error = lanzado as BadRequestException;
    expect(error.getStatus()).toBe(400);
    expect(error.message).toMatch(ruta);
  }

  it('aplica page=1/pageSize=20 y normaliza unitId', () => {
    expect(
      parseVisitListQuery({ unitId: UNIT_ID.toUpperCase() }),
    ).toEqual({ page: 1, pageSize: 20, unitId: UNIT_ID });
  });

  it('acepta page=2 y el máximo pageSize=100 sin clamp', () => {
    expect(parsePageQuery({ page: '2', pageSize: '100' })).toEqual({
      page: 2,
      pageSize: 100,
    });
  });

  it.each([
    ['page=0', { page: '0' }, /^page:/],
    ['page negativo', { page: '-1' }, /^page:/],
    ['page no entero', { page: '1.5' }, /^page:/],
    ['page no numérico', { page: 'abc' }, /^page:/],
    ['pageSize=0', { pageSize: '0' }, /^pageSize:/],
    ['pageSize=101', { pageSize: '101' }, /^pageSize:/],
    ['pageSize no entero', { pageSize: '2.5' }, /^pageSize:/],
  ] as Array<[string, Record<string, string>, RegExp]>) (
    'rechaza %s con 400 en su campo',
    (_name, query, ruta) => {
      expectQueryRechazo(() => parsePageQuery(query), ruta);
    },
  );

  it('rechaza un offset que excede enteros seguros', () => {
    expectQueryRechazo(
      () =>
        parsePageQuery({
          page: String(Number.MAX_SAFE_INTEGER),
          pageSize: '100',
        }),
      /^page:/,
    );
  });

  it('rechaza unitId y id que no son UUID con la ruta correspondiente', () => {
    expectQueryRechazo(
      () => parseVisitListQuery({ unitId: 'not-a-uuid' }),
      /^unitId:/,
    );
    expectQueryRechazo(() => parseUuidParam('not-a-uuid', 'id'), /^id:/);
  });
});
