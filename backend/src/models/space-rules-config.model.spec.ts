import {
  BadRequestException,
} from '@nestjs/common';

import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  parseSpaceRulesConfig,
  type SpaceRulesConfig,
} from './space-rules-config.model.js';

const validRules: SpaceRulesConfig = {
  capacity: 20,
  openingMinute: 480,
  closingMinute: 1320,
  maxDurationMinutes: 180,
  minAdvanceMinutes: 1440,
  maxAdvanceMinutes: 43200,
};

describe('ED-211 Configuracion de reglas', () => {
  it('acepta una configuracion valida', () => {
    expect(
      parseSpaceRulesConfig(validRules),
    ).toEqual(validRules);
  });

  it('acepta un espacio abierto las 24 horas', () => {
    const rules = {
      ...validRules,
      openingMinute: 0,
      closingMinute: 1440,
    };

    expect(
      parseSpaceRulesConfig(rules),
    ).toEqual(rules);
  });

  it('acepta horarios que cruzan medianoche', () => {
    const rules = {
      ...validRules,
      openingMinute: 1320,
      closingMinute: 120,
    };

    expect(
      parseSpaceRulesConfig(rules),
    ).toEqual(rules);
  });

  it('acepta anticipacion minima igual a maxima', () => {
    const rules = {
      ...validRules,
      minAdvanceMinutes: 1440,
      maxAdvanceMinutes: 1440,
    };

    expect(
      parseSpaceRulesConfig(rules),
    ).toEqual(rules);
  });

  it('acepta anticipacion minima de cero', () => {
    const rules = {
      ...validRules,
      minAdvanceMinutes: 0,
    };

    expect(
      parseSpaceRulesConfig(rules),
    ).toEqual(rules);
  });

  it.each([
    {
      label: 'cuerpo nulo',
      input: null,
    },
    {
      label: 'cuerpo como arreglo',
      input: [],
    },
    {
      label: 'configuracion incompleta',
      input: {
        capacity: 20,
      },
    },
    {
      label: 'campo protegido orgId',
      input: {
        ...validRules,
        orgId: 'otra-organizacion',
      },
    },
    {
      label: 'campo protegido isActive',
      input: {
        ...validRules,
        isActive: false,
      },
    },
    {
      label: 'capacidad igual a cero',
      input: {
        ...validRules,
        capacity: 0,
      },
    },
    {
      label: 'capacidad fraccionaria',
      input: {
        ...validRules,
        capacity: 2.5,
      },
    },
    {
      label: 'capacidad como texto',
      input: {
        ...validRules,
        capacity: '20',
      },
    },
    {
      label: 'capacidad fuera del rango INTEGER',
      input: {
        ...validRules,
        capacity: 2147483648,
      },
    },
    {
      label: 'duracion igual a cero',
      input: {
        ...validRules,
        maxDurationMinutes: 0,
      },
    },
    {
      label: 'anticipacion minima negativa',
      input: {
        ...validRules,
        minAdvanceMinutes: -1,
      },
    },
    {
      label: 'anticipacion maxima igual a cero',
      input: {
        ...validRules,
        maxAdvanceMinutes: 0,
      },
    },
    {
      label: 'maximo inferior al minimo',
      input: {
        ...validRules,
        minAdvanceMinutes: 1440,
        maxAdvanceMinutes: 1439,
      },
    },
    {
      label: 'apertura negativa',
      input: {
        ...validRules,
        openingMinute: -1,
      },
    },
    {
      label: 'apertura fuera de rango',
      input: {
        ...validRules,
        openingMinute: 1440,
      },
    },
    {
      label: 'cierre igual a cero',
      input: {
        ...validRules,
        closingMinute: 0,
      },
    },
    {
      label: 'cierre fuera de rango',
      input: {
        ...validRules,
        closingMinute: 1441,
      },
    },
    {
      label: 'apertura igual al cierre',
      input: {
        ...validRules,
        openingMinute: 480,
        closingMinute: 480,
      },
    },
  ])('rechaza $label', ({ input }) => {
    expect(() => {
      parseSpaceRulesConfig(input);
    }).toThrow(BadRequestException);
  });
});
