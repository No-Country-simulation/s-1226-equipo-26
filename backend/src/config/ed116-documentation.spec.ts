import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const rls = readFileSync(
  new URL('../../../docs/02-dominio/05-rls-permisos.md', import.meta.url),
  'utf8',
);
const spec = readFileSync(
  new URL('../../../docs/04-specs/access/spec.md', import.meta.url),
  'utf8',
);
const historyStart = spec.search(/^##\s+8\b/m);
const history = historyStart >= 0 ? spec.slice(historyStart) : '';

function markdownCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function requirementState(id: string): string | undefined {
  const sectionStart = spec.search(/^##\s+6\b/m);
  const sectionTail = sectionStart >= 0 ? spec.slice(sectionStart) : '';
  const nextSection = sectionTail.slice(1).search(/^##\s+\d+\b/m);
  const requirements =
    nextSection >= 0 ? sectionTail.slice(0, nextSection + 1) : sectionTail;
  const rows = requirements.split(/\r?\n/).map(markdownCells);
  const header = rows.find(
    (cells) =>
      cells.includes('ID') &&
      cells.includes('Requisito') &&
      cells.includes('Estado'),
  );
  if (!header) {
    return undefined;
  }
  const idColumn = header.indexOf('ID');
  const stateColumn = header.indexOf('Estado');
  const row = rows.find((cells) => cells[idColumn] === id);
  return row?.[stateColumn];
}

describe('T-48 · documentación y cierre de R-ACC-11/R-ACC-12', () => {
  it('RLS documenta ED-116 coocurrente con writer, funciones y eventos de acceso', () => {
    const markers = [
      'ED-116',
      'ediflow_access_writer',
      'register_access_entry',
      'close_access_entry',
      'checked_in',
      'checked_out',
    ];
    const documented = rls
      .split(/(?=^##\s+)/m)
      .some((block) => markers.every((marker) => block.includes(marker)));

    expect(
      documented,
      'ED-116 debe co-ocurrir con writer/funciones/eventos en un bloque nuevo; una mención pendiente suelta no basta',
    ).toBe(true);
  });

  it('RLS documenta los eventos access checked_in/check_out', () => {
    for (const marker of ['checked_in', 'checked_out']) {
      expect(rls, `Falta el evento documental ${marker}`).toContain(marker);
    }
  });

  it('RLS registra la dependencia bloqueante de ED-110 para listar ingresos tardíos y obtener su ID', () => {
    const paragraphs = rls.split(/\n\s*\n/);
    const documented = paragraphs.some((_, index) => {
      const adjacent = paragraphs.slice(index, index + 3).join('\n\n');
      return (
        adjacent.includes('ED-110') &&
        adjacent.includes('en_curso') &&
        /bloqueante/i.test(adjacent) &&
        /lista/i.test(adjacent) &&
        /\bID\b/i.test(adjacent) &&
        /fuera\s+de\s+d[ií]a|tard[ií]o/i.test(adjacent)
      );
    });

    expect(
      documented,
      'Faltan markers ED-110 bloqueante con en_curso, lista, ID y cierre fuera de día/tardío en párrafos adyacentes',
    ).toBe(true);
  });

  it.each(['R-ACC-11', 'R-ACC-12'])(
    '%s queda en estado implementado en spec §6',
    (id) => {
      expect(
        requirementState(id),
        `${id} debe tener estado implementado en la columna Estado de spec §6`,
      ).toMatch(/^(?:implementado|implemented)$/i);
    },
  );

  it('spec §8 registra el cierre de R-ACC-11/R-ACC-12 con evidencia T-48', () => {
    const documented = history.split(/\r?\n/).some((row) => {
      return (
        row.includes('R-ACC-11') &&
        row.includes('R-ACC-12') &&
        /\b(?:implementado|implemented|cerrado|cerrada|cierre)\b/i.test(row) &&
        /output\/ed116-t48-[a-z0-9._-]+/i.test(row)
      );
    });

    expect(
      documented,
      'Falta una fila de historial con ambos requisitos, cierre y evidencia output/ed116-t48-*',
    ).toBe(true);
  });
});
