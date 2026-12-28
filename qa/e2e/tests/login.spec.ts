import { test, expect } from '@playwright/test';

// Credenciales por variable de entorno: nunca escribir contraseñas aquí.
const email = process.env.E2E_ADMIN_EMAIL ?? 'admin@ediflow.com';
const password = process.env.E2E_ADMIN_PASSWORD;

test.describe('Smoke - login de admin (TC-AUTH-01)', () => {
  test.skip(!password, 'Definir E2E_ADMIN_PASSWORD para correr este test');

  test('admin inicia sesión y llega a /admin', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('textbox', { name: 'Contraseña' }).fill(password!);
    await page.getByRole('button', { name: /Ingresar a Ediflow/i }).click();
    await expect(page).toHaveURL(/\/admin/);
  });
});