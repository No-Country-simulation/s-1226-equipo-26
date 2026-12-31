import { test, expect, type Page } from '@playwright/test';

// Credenciales por variable de entorno: nunca escribir contraseñas aquí.
const email = process.env.E2E_ADMIN_EMAIL ?? 'admin@ediflow.com';
const password = process.env.E2E_ADMIN_PASSWORD;

async function loginComoAdmin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Contraseña' }).fill(password!);
  await page.getByRole('button', { name: /Ingresar a Ediflow/i }).click();
  await expect(page).toHaveURL(/\/admin/);
}

// Espera a que termine la carga inicial del listado antes de buscar;
// si no, la respuesta inicial puede llegar después y pisar el resultado.
async function buscarUnidad(page: Page, texto: string) {
  await expect(page.getByText(/registros/i)).toBeVisible();
  const buscador = page.getByPlaceholder(/buscar/i).first();
  await buscador.fill(texto);
  await expect(buscador).toHaveValue(texto);
}

test.describe('ED-217 - búsqueda de unidades por persona (TC-ABM-01 y 03)', () => {
  test.skip(!password, 'Definir E2E_ADMIN_PASSWORD para correr este test');

  // Pantalla de Administración: solo tiene sentido en el proyecto de escritorio.
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'admin-desktop', 'Solo aplica a Administración');
    await loginComoAdmin(page);
  });

  test('TC-ABM-01: buscar "Residente Andes" muestra la unidad 402 de Torre A', async ({ page }) => {
    await buscarUnidad(page, 'Residente Andes');

    const fila402 = page.getByRole('row').filter({
      has: page.getByRole('cell', { name: '402', exact: true }),
    });
    await expect(fila402).toBeVisible();
    // Celda exacta: "Torre A" también está dentro de "Torre Andes" (el edificio).
    await expect(fila402.getByRole('cell', { name: 'Torre A', exact: true })).toBeVisible();
    // La búsqueda filtró de verdad: una unidad sin esa persona no aparece.
    await expect(page.getByRole('cell', { name: '101', exact: true })).toHaveCount(0);
  });

  test('TC-ABM-03: buscar un texto sin coincidencias muestra "Sin resultados"', async ({ page }) => {
    await buscarUnidad(page, 'zzzz');

    await expect(page.getByText(/Sin resultados/i)).toBeVisible();
    await expect(page.getByRole('cell', { name: '402', exact: true })).toHaveCount(0);
  });
});
