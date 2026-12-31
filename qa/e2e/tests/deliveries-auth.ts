import type { Page } from '@playwright/test';
const buildingId = 'ed1f1000-0000-4000-8000-000000000010';
export async function prepareDeliveryAuth(page: Page) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(({ storageKey }) => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    // Solo estructura de sesión para el cliente; la API está interceptada.
    const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'ed204-ui-user', exp: expiresAt, app_roles: ['porter'] })}.dWktdGVzdC1vbmx5`;
    localStorage.setItem(storageKey, JSON.stringify({
      access_token: token, refresh_token: 'ed204-ui-test-refresh',
      token_type: 'bearer', expires_at: expiresAt,
      user: { id: 'ed204-ui-user', aud: 'authenticated', email: 'porter@ui-test.local',
        app_metadata: { app_roles: ['porter'] }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    }));
  }, { storageKey });
  await page.route('**/auth/session', (route) => route.fulfill({ json: {
    accountId: 'account-a', personId: 'person-a', orgId: 'org-a', appRoles: ['porter'],
    buildingIds: [buildingId], activeBuildingId: buildingId,
  } }));
}
