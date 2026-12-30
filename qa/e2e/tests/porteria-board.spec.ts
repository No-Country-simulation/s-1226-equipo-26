import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';
import { prepareBoardAuth } from './board-auth';

// El cliente real de Supabase intercambia mensajes Phoenix con este servidor
// simulado. Estas pruebas no certifican la entrega ni la autorización de WAL.
const building = 'ed1f1000-0000-4000-8000-000000000010';
const otherBuilding = 'ed1f1000-0000-4000-8000-000000000020';
const unit = 'ed1f1000-0000-4000-8000-000000000111';
const entry = (id: string) => ({ id, orgId: 'org-a', buildingId: building, unitId: unit,
  passId: `pass-${id}`, staffId: 'staff-a', direction: 'in', occurredAt: '2026-12-30T12:00:00Z', closedAt: null });
const visitor = (id: string) => ({ visitorName: id, entry: entry(id) });
const expected = { id: 'expected-a', visitorName: 'Visita esperada', unitId: unit,
  reason: 'Reparación', validFrom: '2026-12-30T12:00:00Z', validTo: '2026-12-30T18:00:00Z' };

async function prepare(page: Page) {
  await prepareBoardAuth(page);
  const model = {
    expected: [expected], inside: [visitor('Primera visita')], requests: 0, fail: false,
    hold: null as null | { started: () => void; release: Promise<void> },
  };
  await page.route('**/auth/session', (route) => route.fulfill({ json: {
    accountId: 'account-a', personId: 'person-a', orgId: 'org-a', appRoles: ['porter'],
    buildingIds: [building, otherBuilding], activeBuildingId: route.request().postDataJSON()?.buildingId ?? building,
  } }));
  await page.route('**/units?*', (route) => route.fulfill({ json: {
    items: [{ id: unit, buildingId: new URL(route.request().url()).searchParams.get('buildingId'), orgId: 'org-a', towerId: null, code: '402', isActive: true }],
    page: 1, pageSize: 100, total: 1,
  } }));
  await page.route('**/porteria/board?*', async (route) => {
    model.requests++;
    const id = new URL(route.request().url()).searchParams.get('buildingId');
    const data = id === building ? structuredClone({ buildingId: id, expected: model.expected, inside: model.inside,
      expectedCount: model.expected.length, insideCount: model.inside.length })
      : { buildingId: id, expected: [], inside: [], expectedCount: 0, insideCount: 0 };
    const hold = model.hold; model.hold = null;
    if (hold) { hold.started(); await hold.release; }
    await route.fulfill(model.fail ? { status: 403, json: { message: 'Sin turno vigente' } } : { json: data });
  });

  type Filter = { id: number; event: string; schema: string; table: string; filter: string };
  const joins: { socket: WebSocketRoute; topic: string; joinRef: string; filters: Filter[]; active: boolean }[] = [];
  await page.routeWebSocket('**/realtime/v1/websocket**', (socket) => {
    socket.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw.toString());
      const reply = (response: object) => socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
      if (event === 'phx_join') {
        const filters: Filter[] = payload.config.postgres_changes.map((filter: Omit<Filter, 'id'>, index: number) => ({ ...filter, id: index + 1 }));
        joins.push({ socket, topic, joinRef, filters, active: true });
        reply({ postgres_changes: filters });
      } else {
        if (event === 'phx_leave') joins.filter((join) => join.topic === topic).forEach((join) => { join.active = false; });
        reply({});
      }
    });
  });
  const emit = (table = 'access_events', type = 'INSERT', id = building) => {
    for (const join of joins.filter((join) => join.active)) {
      const ids = join.filters.filter((filter) => filter.table === table && filter.event === type && filter.filter === `building_id=eq.${id}`).map((filter) => filter.id);
      if (ids.length) join.socket.send(JSON.stringify([join.joinRef, null, join.topic, 'postgres_changes', {
        ids, data: { schema: 'public', table, type, columns: [], record: {}, old_record: {}, commit_timestamp: '2026-12-30T12:00:00Z' },
      }]));
    }
  };
  await page.goto('/porteria');
  await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('En vivo');
  await expect(page.getByText('Primera visita', { exact: true })).toBeVisible();
  return { model, joins, emit };
}

test.describe('ED-110 · panel de portería en vivo', () => {
  test.use({ serviceWorkers: 'block' });

  test('muestra esperadas y presentes con contadores consistentes', async ({ page }) => {
    await prepare(page);
    await expect(page.getByLabel('Visitas esperadas: 1', { exact: true })).toHaveText('1');
    await expect(page.getByLabel('Personas mostradas: 1', { exact: true })).toHaveText('1');
    await expect(page.getByText('Visita esperada', { exact: true })).toBeVisible();
    await test.info().attach('ed110-panel', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('recibe un check-in externo y consulta la API sin recargar la página', async ({ page }) => {
    const { model, joins, emit } = await prepare(page);
    expect(joins[0].filters).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: 'access_events', event: 'INSERT', filter: `building_id=eq.${building}` }),
      expect.objectContaining({ table: 'access_events', event: 'UPDATE', filter: `building_id=eq.${building}` }),
    ]));
    model.inside.push(visitor('Segunda visita'));
    model.expected = [];
    emit();
    await expect(page.getByText('Segunda visita', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Personas mostradas: 2', { exact: true })).toHaveText('2');
    await expect(page.getByText('Visita esperada', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('En vivo');
  });

  test('una salida externa quita la fila y bloquea una confirmación ya abierta', async ({ page }) => {
    const { model, emit } = await prepare(page);
    await page.getByRole('button', { name: 'Registrar salida', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    model.inside = [];
    emit('access_events', 'UPDATE'); emit('access_events', 'INSERT');
    await expect(page.getByRole('dialog')).toContainText('ya no figura');
    await expect(page.getByRole('button', { name: 'Confirmar salida', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Volver', exact: true }).click();
    await expect(page.getByLabel('Personas mostradas: 0', { exact: true })).toHaveText('0');
  });

  test('altas y cancelaciones de visitas actualizan la lista de esperadas', async ({ page }) => {
    const { model, emit } = await prepare(page);
    model.expected = [{ ...expected, id: 'another', visitorName: 'Nueva esperada' }];
    emit('events');
    await expect(page.getByText('Nueva esperada', { exact: true })).toBeVisible();
    await expect(page.getByText('Visita esperada', { exact: true })).toHaveCount(0);
  });

  test('el contador refleja la búsqueda y explicita el total', async ({ page }) => {
    const { model, emit } = await prepare(page);
    model.inside.push(visitor('Segunda visita')); emit();
    await expect(page.getByLabel('Personas mostradas: 2', { exact: true })).toBeVisible();
    await page.getByLabel('Buscar persona o unidad').fill('Segunda');
    await expect(page.getByLabel('Personas mostradas: 1', { exact: true })).toHaveText('1');
    await expect(page.getByText('Mostrando 1 de 2 personas.', { exact: false })).toBeVisible();
  });

  test('la reconexión relee los cambios perdidos', async ({ page }) => {
    const { model, joins } = await prepare(page);
    model.inside = [visitor('Ingreso durante el corte')];
    const old = joins.at(-1)!;
    old.socket.send(JSON.stringify([old.joinRef, null, old.topic, 'phx_error', {}]));
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('Reconectando');
    await expect(page.getByText('Ingreso durante el corte', { exact: true })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('En vivo');
  });

  test('sin red indica el corte y recupera la lista al volver', async ({ page, context }) => {
    const { model } = await prepare(page);
    await context.setOffline(true);
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('Sin conexión');
    await expect(page.getByRole('button', { name: 'Registrar entrada', exact: true })).toBeDisabled();
    model.inside = [visitor('Ingreso sin red')];
    await context.setOffline(false);
    await expect(page.getByText('Ingreso sin red', { exact: true })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('En vivo');
  });

  test('un cambio mientras llega una respuesta antigua conserva la consulta más nueva', async ({ page }) => {
    const { model, emit } = await prepare(page);
    let started!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { started = resolve; });
    model.hold = { started, release: new Promise<void>((resolve) => { release = resolve; }) };
    await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
    await waiting;
    model.inside = [visitor('Último ingreso')];
    emit();
    // Espera a que la invalidación se haya procesado antes de soltar la respuesta.
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('Actualizando');
    release();
    await expect(page.getByText('Último ingreso', { exact: true })).toBeVisible();
    await expect(page.getByText('Primera visita', { exact: true })).toHaveCount(0);
  });

  test('cambiar de edificio cancela la suscripción y descarta las filas anteriores', async ({ page }) => {
    const { model, joins, emit } = await prepare(page);
    await page.getByLabel('Edificio de trabajo').selectOption(otherBuilding);
    await expect(page.getByRole('status', { name: 'Estado del panel' })).toContainText('En vivo');
    await expect(page.getByText('Primera visita', { exact: true })).toHaveCount(0);
    await expect.poll(() => joins.filter((join) => join.active).every((join) => join.filters.every((filter) => filter.filter === `building_id=eq.${otherBuilding}`))).toBe(true);
    const requests = model.requests;
    emit();
    await expect(page.getByLabel('Personas mostradas: 0', { exact: true })).toHaveText('0');
    expect(model.requests).toBe(requests);
  });

  test('cuando la API deniega el turno se eliminan nombres y contadores anteriores', async ({ page }) => {
    const { model, emit } = await prepare(page);
    model.fail = true; emit();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('turno vigente');
    await expect(page.getByText('Primera visita', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Visita esperada', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'Estado del panel' })).not.toContainText('En vivo');
  });

  test('la consulta periódica vuelve a comprobar el turno aunque no haya movimientos', async ({ page }) => {
    await page.clock.install();
    const { model } = await prepare(page);
    model.fail = true;
    await page.clock.fastForward(31_000);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('turno vigente');
    await expect(page.getByText('Primera visita', { exact: true })).toHaveCount(0);
  });
});
