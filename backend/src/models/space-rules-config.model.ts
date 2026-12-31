import {
  BadRequestException,
} from '@nestjs/common';

import {
  readObject,
} from './core-validation.model.js';

import {
  isValidSpaceOpeningHours,
  type SpaceOpeningHours,
  type SpaceReservationLimits,
} from './space-rules.model.js';

export type SpaceRulesConfig =
  SpaceReservationLimits &
  SpaceOpeningHours;

const MAX_INTEGER = 2147483647;

const ruleFields = [
  'capacity',
  'openingMinute',
  'closingMinute',
  'maxDurationMinutes',
  'minAdvanceMinutes',
  'maxAdvanceMinutes',
] as const;

function readRuleInteger(
  value: unknown,
  field: string,
  minimum: number,
  maximum = MAX_INTEGER,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new BadRequestException(
      `${field} debe ser un entero entre ` +
      `${minimum} y ${maximum}`,
    );
  }

  return value;
}

export function parseSpaceRulesConfig(
  value: unknown,
): SpaceRulesConfig {
  const data = readObject(
    value,
    ruleFields,
  );

  const rules: SpaceRulesConfig = {
    capacity: readRuleInteger(
      data.capacity,
      'capacity',
      1,
    ),

    openingMinute: readRuleInteger(
      data.openingMinute,
      'openingMinute',
      0,
      1439,
    ),

    closingMinute: readRuleInteger(
      data.closingMinute,
      'closingMinute',
      1,
      1440,
    ),

    maxDurationMinutes: readRuleInteger(
      data.maxDurationMinutes,
      'maxDurationMinutes',
      1,
    ),

    minAdvanceMinutes: readRuleInteger(
      data.minAdvanceMinutes,
      'minAdvanceMinutes',
      0,
    ),

    maxAdvanceMinutes: readRuleInteger(
      data.maxAdvanceMinutes,
      'maxAdvanceMinutes',
      1,
    ),
  };

  if (!isValidSpaceOpeningHours(rules)) {
    throw new BadRequestException(
      'El horario de apertura y cierre es invalido',
    );
  }

  if (
    rules.maxAdvanceMinutes <
    rules.minAdvanceMinutes
  ) {
    throw new BadRequestException(
      'La anticipacion maxima no puede ser ' +
      'inferior a la minima',
    );
  }

  return rules;
}
