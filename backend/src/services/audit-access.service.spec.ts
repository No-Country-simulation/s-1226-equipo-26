import { describe, expect, it, vi } from 'vitest';

import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import type { EmitOperationalAuditEventInput } from '../models/audit-event.model.js';
import { AuditService } from './audit.service.js';

// T-45 · ED-116 · R-ACC-11/R-ACC-12 (spec §5 P1-7 · plan §11.2/§11.3 ·
// tasks §11.2): ruteo del camino operativo para la entidad `access`.
//
// Seam de rojo documentado: el tipo operativo TS todavía solo admite
// `visit`/`qr_pass` (audit-event.model.ts), así que el input de `access` se
// construye con un cast explícito que desaparece cuando el modelo incorpore
// `access` al tipo operativo; las aserciones de comportamiento no cambian.
// Una aserción de tipo positiva no puede compilar antes del cambio (sería un
// rojo de compilación, excluido por el encargo), así que el contrato de tipo
// se ejerce aquí en runtime a través del ruteo que ese tipo controla.
//
// Rojo esperado ANTES de T-45 (causal, no de arnés): AuditService deriva
// `access` con actor USER al emisor administrativo (emit_admin_event) y después
// relee con findUniqueOrThrow. El test exige el emisor operativo
// (emit_operational_event) y el receipt {id} sin relectura ni INSERT directo.

describe('T-45 · R-ACC-11/R-ACC-12 · ruteo operativo de access en AuditService', () => {
  const service = new AuditService();

  function accessInput(
    action: 'checked_in' | 'checked_out',
  ): EmitOperationalAuditEventInput {
    return {
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      actorKind: ActorKind.USER,
      actorPersonId: 'person-1',
      entityType: 'access',
      entityId: 'access-event-1',
      action,
      payload: {},
    };
  }

  it.each(['checked_in', 'checked_out'] as const)(
    'access:%s de portería usa el emisor operativo y devuelve solo el receipt {id}, sin relectura ni INSERT directo',
    async (action) => {
      const queryRaw = vi.fn().mockResolvedValue([{ id: 'evt-access-1' }]);
      const findUniqueOrThrow = vi.fn().mockResolvedValue({
        id: 'evt-access-1',
        entityType: 'access',
        action,
      });
      const findUnique = vi.fn();
      const create = vi.fn();

      const tx = {
        $queryRaw: queryRaw,
        event: { create, findUnique, findUniqueOrThrow },
      } as unknown as Prisma.TransactionClient;

      const receipt = await service.emit(tx, accessInput(action));

      expect(receipt).toEqual({ id: 'evt-access-1' });
      expect(Object.keys(receipt)).toEqual(['id']);
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const sql = queryRaw.mock.calls[0][0].join(' ');
      expect(sql).toContain('emit_operational_event');
      expect(sql).not.toContain('emit_admin_event');
      expect(findUniqueOrThrow).not.toHaveBeenCalled();
      expect(findUnique).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('propaga el error del emisor para access sin caer en un INSERT directo ni en una relectura', async () => {
    const queryRaw = vi
      .fn()
      .mockRejectedValue(new Error('Entidad de auditoria no autorizada'));
    const findUniqueOrThrow = vi.fn();
    const findUnique = vi.fn();
    const create = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: { create, findUnique, findUniqueOrThrow },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, accessInput('checked_in')),
    ).rejects.toThrow('Entidad de auditoria no autorizada');

    expect(create).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });
});
