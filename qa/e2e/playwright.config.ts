import { defineConfig, devices } from '@playwright/test';

/**
 * Configuración E2E de EdiFlow (ED-123).
 * WEB_URL apunta a la web levantada con `npm run up` (por defecto localhost:3000).
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'admin-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'porteria-tablet', use: { ...devices['Galaxy Tab S4'] } },
    { name: 'residente-mobile', use: { ...devices['Pixel 7'] } },
  ],
});