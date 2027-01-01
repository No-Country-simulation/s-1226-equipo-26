import { test, expect } from '@playwright/test';

test.describe('Smoke - portada de EdiFlow', () => {
  test('carga la portada con el título EdiFlow', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('EdiFlow');
    await expect(page.getByRole('heading', { name: 'EdiFlow' })).toBeVisible();
  });

  test('muestra los links a las tres superficies', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Administración' })).toHaveAttribute('href', '/admin');
    await expect(page.getByRole('link', { name: 'Portería' })).toHaveAttribute('href', '/porteria');
    await expect(page.getByRole('link', { name: /^Residente/ })).toHaveAttribute('href', /^\/app/);
  });
});