import { test, expect, type Page } from '@playwright/test';
import { prepareDeliveryAuth } from './deliveries-auth';

// UI/HTTP contract tests with Auth and API intercepted. Real Compose QA is separate.
const buildingId = 'ed1f1000-0000-4000-8000-000000000010';
const unitId = 'ed1f1000-0000-4000-8000-000000000111';
const personId = 'ed1f1000-0000-4000-8000-000000000501';
const delivery = (id: string, assigned = true) => ({
  id, buildingId, unitId: assigned ? unitId : null, unitCode: assigned ? '402' : null,
  type: 'paquete', carrier: 'Correo', trackingNumber: id, status: 'recibido',
  receivedAt: '2026-12-30T14:00:00Z', notifiedAt: null, pickedUpAt: null,
  pickedUpByPersonName: null,
});

async function prepare(page: Page, unassigned = false) {
  await prepareDeliveryAuth(page);
  await page.route('**/units?*', (route) => route.fulfill({ json: {
    items: [{ id: unitId, orgId: 'org-a', buildingId, towerId: null, code: '402', isActive: true }],
    total: 1, page: 1, pageSize: 100,
  } }));
  await page.route('**/deliveries?*', (route) => route.fulfill({ json: {
    items: [delivery('first'), delivery('second', !unassigned)], total: 2, page: 1, pageSize: 20,
  } }));
  await page.route('**/deliveries/*/pickup-eligible', (route) => route.fulfill({ json: {
    items: [{ personId, fullName: 'Residente habilitado' }],
  } }));
  await page.goto('/porteria/deliveries');
  await expect(page.getByRole('heading', { name: 'Bandeja de deliveries' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(2);
}

async function openPickup(page: Page) {
  await page.getByLabel('Buscar entrega').fill('second');
  await page.getByRole('article').getByRole('button', { name: 'Retirar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('second');
  await dialog.getByLabel('Persona que retira').selectOption(personId);
  return dialog;
}

test.describe('ED-204 · entregas en portería', () => {
  // This suite intercepts requests. A PWA worker otherwise fetches the fake image
  // outside page.route(), returning a real 404 instead of the mocked response.
  test.use({ serviceWorkers: 'block' });
  test('actualiza ambos contadores al crear desde Retirados hoy', async ({ page }) => {
    await prepare(page);
    let pending = 2;
    await page.route('**/deliveries?*', (route) => {
      const isPending = new URL(route.request().url()).searchParams.get('view') === 'pending';
      return route.fulfill({ json: {
        items: isPending ? [delivery('first'), delivery('second')] : [],
        total: isPending ? pending : 0, page: 1, pageSize: 20,
      } });
    });
    await page.route('**/deliveries', (route) => {
      pending++;
      return route.fulfill({ status: 201, json: delivery('created') });
    });
    await page.getByRole('tab', { name: /^Retirados hoy/ }).click();
    await expect(page.getByRole('tab', { name: 'Pendientes (2)', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '+ Nuevo delivery', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Guardar/ }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByRole('tab', { name: 'Pendientes (3)', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Retirados hoy (0)', exact: true })).toHaveAttribute('aria-selected', 'true');
  });

  test('muestra la persona y la fecha y hora del retiro', async ({ page }) => {
    await prepare(page);
    const pickedUpAt = '2026-12-31T15:42:00Z';
    await page.route('**/deliveries?*', (route) => route.fulfill({ json: {
      items: [{ ...delivery('retired'), status: 'retirado', pickedUpAt, pickedUpByPersonName: 'Familiar Andes' }],
      total: 1, page: 1, pageSize: 20,
    } }));
    await page.getByRole('tab', { name: /^Retirados hoy/ }).click();
    const card = page.getByRole('article');
    await expect(card).toContainText('Retirado por Familiar Andes');
    const formatted = new Intl.DateTimeFormat('es-CO', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(pickedUpAt));
    await expect(card.getByText(/Retirado por Familiar Andes/)).toContainText(formatted);
    await expect(card.getByRole('button', { name: 'Retirar', exact: true })).toHaveCount(0);
  });

  test('retira el paquete buscado con personId y código que conserva ceros iniciales', async ({ page }) => {
    await prepare(page);
    await test.info().attach('ed204-bandeja', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    let calls = 0;
    await page.route('**/deliveries/*/pickup', async (route) => {
      calls++;
      expect(route.request().url()).toContain('/second/pickup');
      expect(route.request().postDataJSON()).toEqual({ method: 'code', personId, code: '001234' });
      await route.fulfill({ json: { ...delivery('second'), status: 'retirado' } });
    });
    const dialog = await openPickup(page);
    await dialog.getByLabel('Código de retiro', { exact: true }).fill('001234');
    await dialog.getByRole('button', { name: 'Confirmar entrega' }).click();
    await expect(dialog.getByRole('alertdialog')).toContainText('Residente habilitado');
    await dialog.getByRole('button', { name: 'Volver', exact: true }).click();
    expect(calls).toBe(0);
    await dialog.getByRole('button', { name: 'Confirmar entrega' }).click();
    await dialog.getByRole('button', { name: 'Sí, confirmar retiro' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('status')).toContainText('retiro quedó registrado');
    expect(calls).toBe(1);
  });

  test('envía firma y persona en un único multipart de retiro', async ({ page }) => {
    await prepare(page);
    let calls = 0;
    await page.route('**/deliveries/*/pickup', async (route) => {
      calls++;
      expect(route.request().url()).toContain('/second/pickup');
      expect(route.request().headers()['content-type']).toContain('multipart/form-data; boundary=');
      const body = route.request().postDataBuffer()!.toString();
      expect(body).toContain('name="method"\r\n\r\nsignature');
      expect(body).toContain(`name="personId"\r\n\r\n${personId}`);
      expect(body).toContain('name="signature"; filename="firma.png"');
      expect(body).not.toContain('name="code"');
      await route.fulfill({ json: { ...delivery('second'), status: 'retirado' } });
    });
    const dialog = await openPickup(page);
    await dialog.getByRole('tab', { name: 'Firma en pantalla' }).click();
    await dialog.getByLabel('Firma en pantalla').scrollIntoViewIfNeeded();
    const bounds = (await dialog.getByLabel('Firma en pantalla').boundingBox())!;
    await page.mouse.move(bounds.x + 20, bounds.y + 40);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 120, bounds.y + 80, { steps: 6 });
    await page.mouse.up();
    await dialog.getByRole('button', { name: 'Confirmar entrega' }).click();
    await dialog.getByRole('button', { name: 'Sí, confirmar retiro' }).click();
    await expect(dialog).not.toBeVisible();
    expect(calls).toBe(1);
  });

  test('crea antes de subir foto y reintenta sin duplicar la entrega', async ({ page }) => {
    await prepare(page);
    let creates = 0;
    let uploads = 0;
    await page.route('**/deliveries', async (route) => {
      creates++;
      expect(route.request().postDataJSON()).toEqual({ buildingId, unitId, type: 'paquete' });
      await route.fulfill({ status: 201, json: delivery('created') });
    });
    await page.route('**/deliveries/created/photo', async (route) => {
      uploads++;
      expect(creates).toBe(1);
      expect(route.request().postDataBuffer()!.toString()).toContain('name="photo"; filename="paquete.png"');
      await route.fulfill(uploads === 1 ? { status: 503, json: { message: 'Storage unavailable' } } : { status: 201, json: { id: 'attachment', kind: 'photo' } });
    });
    await page.getByRole('button', { name: '+ Nuevo delivery', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Unidad destino').selectOption(unitId);
    await dialog.locator('input[type=file]').setInputFiles({ name: 'paquete.png', mimeType: 'image/png', buffer: Buffer.from('photo-fixture') });
    await dialog.getByRole('button', { name: /Guardar/ }).click();
    await expect(dialog).not.toBeVisible();
    await page.getByRole('button', { name: 'Reintentar foto' }).click();
    await expect(page.getByRole('status')).toContainText('Foto adjuntada');
    expect(creates).toBe(1);
    expect(uploads).toBe(2);
  });

  test('permite crear sin unidad y asignarla antes de notificar', async ({ page }) => {
    await prepare(page, true);
    await page.route('**/deliveries', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ buildingId, unitId: null, type: 'paquete' });
      await route.fulfill({ status: 201, json: delivery('created', false) });
    });
    await page.getByRole('button', { name: '+ Nuevo delivery', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Guardar/ }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const card = page.getByRole('article').filter({ hasText: 'second' });
    await expect(card.getByRole('button', { name: 'Notificar', exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Retirar', exact: true })).toHaveCount(0);
    await page.route('**/deliveries/second/assign', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ unitId });
      await route.fulfill({ json: delivery('second') });
    });
    await card.getByRole('button', { name: 'Asignar unidad' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Unidad destino').selectOption(unitId);
    await dialog.getByRole('button', { name: 'Confirmar unidad' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('status')).toContainText('Unidad asignada');
  });

  test('usa picked_up_today y muestra errores de consulta sin acciones sobre datos viejos', async ({ page }) => {
    await prepare(page);
    const request = page.waitForRequest((req) => req.url().includes('view=picked_up_today'));
    await page.getByRole('tab', { name: /Retirados hoy/ }).click();
    await request;
    await page.route('**/deliveries?*', (route) => route.fulfill({ status: 403, json: { message: 'Sin turno vigente' } }));
    await page.getByRole('button', { name: 'Actualizar entregas' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Sin turno vigente');
    await expect(page.getByRole('article')).toHaveCount(0);
  });

  for (const [status, message] of [[400, 'Codigo de retiro incorrecto'], [409, 'Entrega ya retirada'], [429, 'Limite de intentos alcanzado']] as const) {
    test(`error ${status} de retiro conserva la entrega y no informa éxito`, async ({ page }) => {
      await prepare(page);
      await page.route('**/deliveries/second/pickup', (route) => route.fulfill({ status, json: { message } }));
      const dialog = await openPickup(page);
      await dialog.getByLabel('Código de retiro', { exact: true }).fill('123456');
      await dialog.getByRole('button', { name: 'Confirmar entrega' }).click();
      await dialog.getByRole('button', { name: 'Sí, confirmar retiro' }).click();
      await expect(dialog.getByRole('alert', { exact: true })).toContainText(status === 429 ? 'Espera 15 minutos' : message);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('alertdialog')).toHaveCount(0);
      await expect(dialog.getByLabel('Código de retiro', { exact: true })).toHaveValue('123456');
      await expect(dialog.getByLabel('Código de retiro', { exact: true })).toBeEnabled();
      await dialog.getByRole('tab', { name: 'Firma en pantalla' }).click();
      await expect(dialog.getByRole('alert', { exact: true })).toHaveCount(0);
      await expect(page.getByText('El retiro quedó registrado.')).toHaveCount(0);
    });
  }

  test('no permite confirmar sin personas elegibles', async ({ page }) => {
    await prepare(page);
    await page.route('**/deliveries/*/pickup-eligible', (route) => route.fulfill({ json: { items: [] } }));
    await page.getByRole('article').first().getByRole('button', { name: 'Retirar', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('No hay personas habilitadas');
    await expect(page.getByRole('button', { name: 'Confirmar entrega' })).toBeDisabled();
  });

  test('notifica únicamente la entrega elegida sin body', async ({ page }) => {
    await prepare(page);
    let calls = 0;
    await page.route('**/deliveries/*/notify', (route) => {
      calls++;
      expect(route.request().url()).toContain('/second/notify');
      expect(route.request().postData()).toBeNull();
      return route.fulfill({ json: { ...delivery('second'), status: 'notificado' } });
    });
    await page.getByRole('article').filter({ hasText: 'second' }).getByRole('button', { name: 'Notificar' }).click();
    await expect(page.getByRole('status')).toContainText('Se registró el aviso');
    expect(calls).toBe(1);
  });

  test('un fallo incierto al crear exige revisar la bandeja antes de otro registro', async ({ page }) => {
    await prepare(page);
    let calls = 0;
    await page.route('**/deliveries', (route) => {
      calls++;
      return route.abort('failed');
    });
    await page.getByRole('button', { name: '+ Nuevo delivery', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Guardar/ }).click();
    await expect(dialog.getByRole('alert')).toContainText('No pudimos confirmar');
    await expect(dialog.getByRole('button', { name: /Guardar/ })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cerrar ventana' }).click();
    await expect(page.getByRole('button', { name: 'habilitar un nuevo registro' })).toBeDisabled();
    await page.getByRole('button', { name: 'Actualizar entregas' }).click();
    await page.getByRole('button', { name: 'habilitar un nuevo registro' }).click();
    await expect(page.getByRole('button', { name: '+ Nuevo delivery', exact: true })).toBeEnabled();
    expect(calls).toBe(1);
  });

  test('cambiar de edificio descarta la búsqueda y la selección anterior', async ({ page }) => {
    await prepare(page);
    const anotherBuilding = 'ed1f1000-0000-4000-8000-000000000020';
    await page.route('**/auth/session', (route) => route.fulfill({ json: {
      accountId: 'account-a', personId: 'person-a', orgId: 'org-a', appRoles: ['porter'],
      buildingIds: [buildingId, anotherBuilding], activeBuildingId: route.request().postDataJSON()?.buildingId ?? buildingId,
    } }));
    await page.route('**/deliveries?*', (route) => route.fulfill({ json: {
      items: [delivery(new URL(route.request().url()).searchParams.get('buildingId') === anotherBuilding ? 'other-building' : 'first')],
      total: 1, page: 1, pageSize: 20,
    } }));
    await page.reload();
    await page.getByLabel('Buscar entrega').fill('first');
    await page.getByLabel('Edificio de trabajo').selectOption(anotherBuilding);
    await expect(page.getByLabel('Buscar entrega')).toHaveValue('');
    await expect(page.getByRole('article')).toContainText('other-building');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('consulta adjuntos y renueva URL temporal sin incluirla en Delivery', async ({ page }) => {
    await prepare(page);
    let urls = 0;
    await page.route('**/deliveries/second/attachments', (route) => route.fulfill({ json: {
      items: [{ id: 'photo-a', kind: 'photo', fileName: 'paquete.png', mimeType: 'image/png', sizeBytes: 100 }],
    } }));
    await page.route('**/deliveries/second/attachments/photo-a/url', (route) => {
      urls++;
      return route.fulfill({ json: { url: '/photo-test.png', expiresIn: 1 } });
    });
    // Same valid PNG fixture as the backend Storage integration suite.
    await page.route('**/photo-test.png', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64') }));
    await page.getByRole('article').filter({ hasText: 'second' }).getByRole('button', { name: 'Ver adjuntos' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Abrir foto', exact: true }).click();
    await expect(dialog.getByAltText('Foto del paquete')).toBeVisible();
    await expect(dialog.getByAltText('Foto del paquete')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Abrir foto', exact: true }).click();
    await expect(dialog.getByAltText('Foto del paquete')).toBeVisible();
    expect(urls).toBe(2);
  });
});
