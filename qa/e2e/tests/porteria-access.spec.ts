import { test, expect, type Page } from '@playwright/test';

// Pruebas de interfaz con Auth y API simuladas: no certifican permisos ni DB.
const buildingId = 'ed1f1000-0000-4000-8000-000000000010';
const unitId = 'ed1f1000-0000-4000-8000-000000000111';
const entry = (id: string) => ({ id, orgId: 'org-a', buildingId, unitId, passId: `pass-${id}`,
  staffId: 'staff-a', direction: 'in', occurredAt: '2026-12-30T12:00:00Z', closedAt: null });
const board = {
  buildingId, expected: [], expectedCount: 0, insideCount: 2,
  inside: [{ visitorName: 'Primera visita', entry: entry('entry-first') },
    { visitorName: 'Segunda visita', entry: entry('entry-second') }],
};

async function prepare(page: Page) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(({ storageKey }) => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    // Solo estructura de sesión para el cliente; la API está interceptada.
    const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'ed109-ui-user', exp: expiresAt, app_roles: ['porter'] })}.dWktdGVzdC1vbmx5`;
    localStorage.setItem(storageKey, JSON.stringify({
      access_token: token, refresh_token: 'ed109-ui-test-refresh',
      token_type: 'bearer', expires_at: expiresAt,
      user: { id: 'ed109-ui-user', aud: 'authenticated', email: 'porter@ui-test.local',
        app_metadata: { app_roles: ['porter'] }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    }));
  }, { storageKey });
  await page.route('**/auth/session', (route) => route.fulfill({ json: {
    accountId: 'account-a', personId: 'person-a', orgId: 'org-a', appRoles: ['porter'],
    buildingIds: [buildingId], activeBuildingId: buildingId,
  } }));
  await page.route('**/units?*', (route) => route.fulfill({ json: {
    items: [{ id: unitId, buildingId, orgId: 'org-a', towerId: null, code: '402', isActive: true }],
    page: 1, pageSize: 100, total: 1,
  } }));
  await page.route('**/porteria/board?*', (route) => route.fulfill({ json: board }));
  await page.goto('/porteria');
  await expect(page.getByRole('heading', { name: 'Control de accesos' })).toBeVisible();
  await page.getByLabel('Unidad destino').selectOption(unitId);
}

test.describe('ED-109 · interacción de Portería (API simulada)', () => {
  test.beforeEach(async ({ page }) => { await prepare(page); });

  test('código manual conserva ceros iniciales y bloquea envíos duplicados', async ({ page }) => {
    await expect(page.getByRole('main')).toHaveCSS('font-family', /sans-serif/);
    await test.info().attach('porteria-accesos', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/access-events/check-in', async (route) => {
      calls++;
      expect(route.request().postDataJSON()).toEqual({ buildingId, unitId, manualCode: '001234' });
      await pending;
      await route.fulfill({ status: 201, json: entry('new-entry') });
    });
    await page.getByLabel('Código de seis dígitos').fill('001234');
    await page.getByRole('button', { name: 'Registrar entrada', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Registrar entrada', exact: true })).toBeDisabled();
    release();
    await expect(page.getByRole('status').filter({ hasText: 'Ingreso registrado' })).toBeVisible();
    expect(calls).toBe(1);
  });

  test('selecciona la segunda persona y envía salida sin body', async ({ page }) => {
    let calls = 0;
    await page.route('**/access-events/*/check-out', async (route) => {
      calls++;
      expect(route.request().url()).toContain('/entry-second/check-out');
      expect(route.request().postData()).toBeNull();
      await route.fulfill({ json: { entry: entry('entry-second'), exit: { ...entry('exit'), direction: 'out' } } });
    });
    await page.getByRole('listitem').filter({ hasText: 'Segunda visita' }).getByRole('button', { name: 'Registrar salida' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Segunda visita');
    await dialog.getByRole('button', { name: 'Volver' }).click();
    expect(calls).toBe(0);
    await page.getByRole('listitem').filter({ hasText: 'Segunda visita' }).getByRole('button', { name: 'Registrar salida' }).click();
    await dialog.getByRole('button', { name: 'Confirmar salida' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Salida registrada' })).toBeVisible();
    expect(calls).toBe(1);
  });

  for (const [code, text] of [
    ['expired', 'Pase vencido'], ['revoked', 'Pase cancelado'],
    ['tampered', 'Firma inválida'], ['not_yet_valid', 'todavía no está vigente'],
    ['unit_mismatch', 'otra unidad'], ['building_mismatch', 'otro edificio'],
    ['used', 'ya se utilizó'],
  ]) {
    test(`muestra un motivo específico para ${code}`, async ({ page }) => {
      await page.route('**/access-events/check-in', (route) => route.fulfill({ status: 409, json: { code, message: code } }));
      await page.getByLabel('Código de seis dígitos').fill('123456');
      await page.getByRole('button', { name: 'Registrar entrada', exact: true }).click();
      await expect(page.getByRole('main').getByRole('alert')).toContainText(text);
      await expect(page.getByText('Ingreso registrado')).not.toBeVisible();
    });
  }

  test('fallo de lista no presenta datos antiguos como actuales', async ({ page }) => {
    await expect(page.getByText('Segunda visita', { exact: true })).toBeVisible();
    await page.route('**/porteria/board?*', (route) => route.fulfill({ status: 403, json: { message: 'Forbidden' } }));
    await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('turno vigente');
    await expect(page.getByRole('button', { name: 'Registrar salida' })).toHaveCount(0);
  });

  test('permiso de cámara denegado conserva el ingreso manual', async ({ page }) => {
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
      });
    });
    await page.getByRole('button', { name: 'Activar cámara' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Permiso de cámara denegado');
    await page.getByRole('button', { name: 'Código manual', exact: true }).click();
    await expect(page.getByLabel('Código de seis dígitos')).toBeFocused();
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  });
});
