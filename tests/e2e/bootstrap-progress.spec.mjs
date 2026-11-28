// Reseller bootstrap UI (issue
// OpenTollGate/tollgate-module-basic-go#239, phase 3).
//
// The backend half of the feature reports its progress on GET /balance
// (`bootstrap_phase`: idle | forwarding | establishing | complete | error, plus
// `hop_count`). This spec drives the REAL portal against a scripted mock so the
// customer-visible promise is pinned end to end:
//
//   1. during a cold-start purchase the bare "Processing payment…" spinner is
//      replaced by the step view and it walks forwarding -> establishing ->
//      complete, then hands over to AccessGranted;
//   2. a backend that reports no bootstrap at all keeps the plain spinner (the
//      portal must never invent progress);
//   3. the balance page shows the hop count when /balance reports one, and
//      nothing when it does not.
//
// The access-granting POST is held open by `slowSubmitMs` for exactly the
// window a cold-starting reseller keeps it open in production (5-20 s).

import { test, expect } from '@playwright/test';

import { setupMockBackend, TEST_TOKEN } from './helpers/mock-backend.mjs';

const HYDRATE_TIMEOUT = 15000;
const BOOTSTRAP_SELECTOR = '.tollgate-captive-portal-bootstrap';
const PROCESSING_SELECTOR = '.tollgate-captive-portal-processing';

// two hops with the LAST step repeating: the portal polls at ~1 Hz and must not
// move backwards if an older response resolves late
const TWO_HOP_PHASES = [
  { bootstrap_phase: 'forwarding', hop_count: 2 },
  { bootstrap_phase: 'establishing', hop_count: 2 },
  { bootstrap_phase: 'complete', hop_count: 2 },
];

const currentPhase = (page) =>
  page.locator('[data-bootstrap-phase]').getAttribute('data-bootstrap-phase');

const stepState = (page, step) =>
  page.locator(`[data-bootstrap-step="${step}"]`).getAttribute('data-state');

const stepLabel = (page, step) =>
  page.locator(`[data-bootstrap-step="${step}"] .tollgate-captive-portal-bootstrap-step-label`).textContent();

// drive the real purchase flow up to the moment the POST is in flight
const startPurchase = async (page) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#cashu-token', { timeout: HYDRATE_TIMEOUT });
  await page.fill('#cashu-token', TEST_TOKEN);
  await page.waitForTimeout(1000);

  const purchaseBtn = page.locator('.tollgate-captive-portal-method-submit button.cta').first();
  await purchaseBtn.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await purchaseBtn.isVisible()) {
    await purchaseBtn.click();
  }
};

test.describe('RESELLER-BOOTSTRAP-3 — bootstrap progress in the portal', () => {
  test.setTimeout(90000);

  test('cold start walks forwarding -> establishing -> complete, then grants access', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mock backend only configured for Chromium');
    test.slow();

    await setupMockBackend(page, {
      bootstrapPhases: TWO_HOP_PHASES,
      // the merchant holds the access-granting POST for the whole cold start
      slowSubmitMs: 8000,
    });

    await startPurchase(page);

    // the spinner is replaced by the real steps as soon as /balance reports one
    await page.waitForSelector(BOOTSTRAP_SELECTOR, { timeout: 15000 });
    await expect(page.locator(PROCESSING_SELECTOR)).toHaveCount(0);
    expect(await currentPhase(page)).toBe('forwarding');
    expect(await stepState(page, 'forwarding')).toBe('active');
    expect(await stepLabel(page, 'forwarding')).toBe('Payment received');

    // the phases advance on the poll, not on a timer the portal invented
    await page.waitForFunction(
      ([selector]) => document.querySelector(selector)?.getAttribute('data-bootstrap-phase') === 'establishing',
      [BOOTSTRAP_SELECTOR],
      { timeout: 15000 },
    );
    expect(await stepState(page, 'forwarding')).toBe('done');
    expect(await stepLabel(page, 'establishing')).toContain('2 hops');

    await page.waitForFunction(
      ([selector]) => document.querySelector(selector)?.getAttribute('data-bootstrap-phase') === 'complete',
      [BOOTSTRAP_SELECTOR],
      { timeout: 15000 },
    );
    expect(await stepState(page, 'establishing')).toBe('done');
    expect(await stepState(page, 'complete')).toBe('active');
    expect(await stepLabel(page, 'complete')).toBe('Link established — 2 hops to the gateway');

    await page.screenshot({ path: 'test-results/output/bootstrap-link-established.png', fullPage: true });

    // once the POST resolves the whole progress view is replaced by AccessGranted
    await page.waitForSelector('.tollgate-captive-portal-access-granted', { timeout: 30000 });
    await expect(page.locator(BOOTSTRAP_SELECTOR)).toHaveCount(0);
  });

  test('a backend reporting no bootstrap keeps the plain Processing spinner', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mock backend only configured for Chromium');
    test.slow();

    await setupMockBackend(page, { slowSubmitMs: 8000 });

    await startPurchase(page);

    // the POST is in flight; /balance reports a normal active session and no
    // bootstrap_phase, so the pre-existing spinner must be what the customer sees
    await page.waitForSelector(PROCESSING_SELECTOR, { timeout: 15000 });
    await page.waitForTimeout(3000);
    await expect(page.locator(BOOTSTRAP_SELECTOR)).toHaveCount(0);

    await page.waitForSelector('.tollgate-captive-portal-access-granted', { timeout: 30000 });
  });
});

test.describe('RESELLER-BOOTSTRAP-3 — hop count on the balance page', () => {
  test.setTimeout(60000);

  test('balance page shows the hop count /balance reports', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mock backend only configured for Chromium');

    await setupMockBackend(page, { balanceOverride: { hop_count: 2 } });

    await page.goto('/balance.html', { waitUntil: 'domcontentloaded' });

    const hopsCard = page.locator('.tollgate-captive-portal-balance-card-hops');
    await hopsCard.waitFor({ state: 'visible', timeout: HYDRATE_TIMEOUT });

    await expect(hopsCard.locator('.tollgate-captive-portal-balance-card-label')).toHaveText('Hops to gateway');
    await expect(hopsCard.locator('.tollgate-captive-portal-balance-card-value')).toHaveText('2 hops');

    await page.screenshot({ path: 'test-results/output/balance-hop-count.png', fullPage: true });
  });

  test('balance page hides the card when /balance does not report a hop count', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mock backend only configured for Chromium');

    await setupMockBackend(page);

    await page.goto('/balance.html', { waitUntil: 'domcontentloaded' });

    // wait for the session panel (proves the page hydrated and read /balance)
    await page.waitForSelector('.tollgate-captive-portal-balance-card', { timeout: HYDRATE_TIMEOUT });
    await expect(page.locator('.tollgate-captive-portal-balance-card-hops')).toHaveCount(0);
  });

  test('a direct gateway (hop_count 0) reads "Direct connection"', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mock backend only configured for Chromium');

    await setupMockBackend(page, { balanceOverride: { hop_count: 0 } });

    await page.goto('/balance.html', { waitUntil: 'domcontentloaded' });

    const hopsCard = page.locator('.tollgate-captive-portal-balance-card-hops');
    await hopsCard.waitFor({ state: 'visible', timeout: HYDRATE_TIMEOUT });

    await expect(hopsCard.locator('.tollgate-captive-portal-balance-card-value')).toHaveText('Direct connection');
  });
});
