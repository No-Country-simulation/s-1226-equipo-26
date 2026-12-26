import { BadRequestException } from '@nestjs/common';

import { parseTodayVisitsQuery } from './porteria.dto.js';

describe('parseTodayVisitsQuery', () => {
  const VALID_UUID = 'ed1f1000-0000-4000-8000-000000000010';

  it('acepta un UUID válido y lo normaliza a minúsculas', () => {
    const result = parseTodayVisitsQuery({
      buildingId: VALID_UUID.toUpperCase(),
    });
    expect(result).toEqual({ buildingId: VALID_UUID });
  });

  it('acepta un UUID válido en minúsculas', () => {
    const result = parseTodayVisitsQuery({ buildingId: VALID_UUID });
    expect(result).toEqual({ buildingId: VALID_UUID });
  });

  it('rechaza buildingId ausente nombrando el campo', () => {
    expect(() => parseTodayVisitsQuery({})).toThrow(BadRequestException);
    expect(() => parseTodayVisitsQuery({})).toThrow(/buildingId/);
  });

  it('rechaza buildingId vacío nombrando el campo', () => {
    expect(() => parseTodayVisitsQuery({ buildingId: '' })).toThrow(
      /buildingId/,
    );
    expect(() => parseTodayVisitsQuery({ buildingId: '   ' })).toThrow(
      /buildingId/,
    );
  });

  it('rechaza buildingId como array (repetido) nombrando el campo', () => {
    expect(() =>
      parseTodayVisitsQuery({ buildingId: [VALID_UUID, VALID_UUID] }),
    ).toThrow(/buildingId/);
    expect(() => parseTodayVisitsQuery({ buildingId: [VALID_UUID] })).toThrow(
      /buildingId/,
    );
  });

  it('rechaza buildingId que no es UUID nombrando el campo', () => {
    expect(() => parseTodayVisitsQuery({ buildingId: 'no-es-uuid' })).toThrow(
      /buildingId/,
    );
    expect(() =>
      parseTodayVisitsQuery({ buildingId: '12345' }),
    ).toThrow(/buildingId/);
    expect(() =>
      parseTodayVisitsQuery({
        buildingId: 'ed1f1000-0000-4000-8000-00000000001',
      }),
    ).toThrow(/buildingId/);
  });

  it('rechaza buildingId con tipo incorrecto (número, objeto)', () => {
    expect(() => parseTodayVisitsQuery({ buildingId: 123 })).toThrow(
      /buildingId/,
    );
    expect(() =>
      parseTodayVisitsQuery({ buildingId: { id: VALID_UUID } }),
    ).toThrow(/buildingId/);
    expect(() => parseTodayVisitsQuery({ buildingId: null })).toThrow(
      /buildingId/,
    );
    expect(() => parseTodayVisitsQuery(null)).toThrow(/buildingId/);
    expect(() => parseTodayVisitsQuery(undefined)).toThrow(/buildingId/);
  });
});
