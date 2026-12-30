import type { OpenAPIObject } from '@nestjs/swagger';

import {
  sprint1Document,
} from './sprint1.openapi.js';

export const CORE_OPENAPI_PATHS = [
  '/buildings',
  '/buildings/{id}',
  '/buildings/{id}/towers',
  '/units',
  '/units/{id}',
  '/units/{id}/memberships',
  '/units/{id}/memberships/{membershipId}',
  '/people',
  '/people/{id}',
  '/staff',
  '/staff/{id}',
  '/staff/{id}/shifts',
  '/staff/{id}/shifts/{shiftId}',
] as const;

const CORE_SCHEMAS = [
  'ApiError',
  'Building',
  'BuildingPage',
  'BuildingCreate',
  'BuildingUpdate',
  'Tower',
  'TowerCreate',
  'Unit',
  'UnitPage',
  'UnitCreate',
  'UnitUpdate',
  'Person',
  'PersonPage',
  'PersonCreate',
  'PersonUpdate',
  'Membership',
  'MembershipPage',
  'MembershipCreate',
  'MembershipUpdate',
  'Staff',
  'StaffPage',
  'StaffCreate',
  'StaffUpdate',
  'Shift',
  'ShiftPage',
  'ShiftCreate',
  'ShiftUpdate',
] as const;

const METHODS = [
  'get',
  'post',
  'patch',
] as const;

export function applyCoreOpenApi(
  document: OpenAPIObject,
): void {
  document.components ??= {};
  document.components.schemas ??= {};

  const sourceSchemas =
    sprint1Document.components?.schemas ?? {};

  for (const name of CORE_SCHEMAS) {
    const schema = sourceSchemas[name];

    if (!schema) {
      throw new Error(
        `Esquema Core no encontrado: ${name}`,
      );
    }

    document.components.schemas[name] =
      structuredClone(schema);
  }

  for (const path of CORE_OPENAPI_PATHS) {
    const registered = document.paths[path];
    const contract = sprint1Document.paths[path];

    if (!registered || !contract) {
      throw new Error(
        `Ruta Core no registrada: ${path}`,
      );
    }

    for (const method of METHODS) {
      const operation = contract[method];

      if (!operation) {
        continue;
      }

      if (!registered[method]) {
        throw new Error(
          `Operación Core no registrada: ${method} ${path}`,
        );
      }

      registered[method] = {
        ...registered[method],
        ...structuredClone(operation),

        description: operation.description?.replace(
          'BORRADOR — Roles previstos:',
          'Roles autorizados:',
        ),
      };
    }
  }
}
