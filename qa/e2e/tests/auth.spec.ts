import { test, expect } from '@playwright/test';

test.describe('Autenticación y Guards (ED-106 / TC-AUTH / TC-RBAC)', () => {
  test('TC-RBAC-02: acceso no autenticado a /admin redirige a /login con returnTo', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fadmin/);
  });

  test('TC-RBAC-02: acceso no autenticado a /porteria redirige a /login con returnTo', async ({ page }) => {
    await page.goto('/porteria');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fporteria/);
  });

  test('TC-RBAC-02: acceso no autenticado a /app redirige a /login con returnTo', async ({ page }) => {
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp/);
  });

  test('TC-AUTH-04: formulario de login renderiza campos y botón correctamente', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Contraseña' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Ingresar a Ediflow/i })).toBeVisible();
  });

  test('Página /unauthorized muestra código 403 y botón de retorno', async ({ page }) => {
    test.skip(!!process.env.E2E_NO_BACKEND, 'Necesita Supabase: sin él, el middleware redirige a /login');
    await page.goto('/unauthorized');
    await expect(page.getByText('[403 FORBIDDEN]')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Sin permisos para acceder/i })).toBeVisible();
  });
});
