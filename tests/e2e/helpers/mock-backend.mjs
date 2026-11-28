// Shared mock-backend setup for Playwright e2e tests.
//
// Stubs @cashu/cashu-ts validateToken + submitToken so tests can reach
// AccessGranted without a real Cashu mint. Mocks backend endpoints on
// port 2121 (whoami, tollgate details, /usage, /balance).

const MOCK_TOLLGATE_DETAILS = {
  kind: 10021,
  id: '0'.repeat(64),
  pubkey: 'a'.repeat(64),
  created_at: 0,
  tags: [
    ['metric', 'milliseconds'],
    ['step_size', '600000'],
    ['step_purchase_limits', '1', '0'],
    ['price_per_step', 'cashu', '210', 'sat', 'https://mint.minibits.cash', 1],
  ],
  content: '',
  sig: 'b'.repeat(128),
};

const CASHU_HELPER_STUB = (slowSubmitMs = 0) => `
export const validateToken = (token, mint, i18n) => {
  if (!token || typeof token !== 'string' || !token.startsWith('cashu')) {
    return { status: 0, code: 'CU101', label: 'Invalid', message: 'bad token' };
  }
  return { status: 1, value: { amount: 420, unit: 'sat', isValid: true, hasProofs: true, proofCount: 1 } };
};
export const submitToken = async () => {
  ${slowSubmitMs > 0 ? `await new Promise((resolve) => setTimeout(resolve, ${slowSubmitMs}));` : ''}
  return { status: 1, label: 'ok', message: 'ok' };
};
export const extractProofsFromToken = () => [];
// Cashu.jsx imports these too; a stub that omits one makes the browser refuse to
// load the module ("does not provide an export named …") and the whole SPA
// renders blank, so every e2e spec that touches the portal dies at hydration.
// The synthetic test token does not decode, which is exactly the real
// behaviour these mirror: no mint to auto-select, no "submit anyway" offer.
export const canSubmitAnyway = () => false;
export const mintUrlFromToken = () => null;
export const findMintOption = () => null;
`;

export const TEST_TOKEN = 'cashuBtest123MockTokenForE2E';

export async function setupMockBackend(page, options = {}) {
  const {
    usageResponse = '60000/600000',
    usageExpired = false,
    usageHang = false,
    metricOverride = null,
    // extra fields merged into the /balance response (e.g. { hop_count: 2 })
    balanceOverride = null,
    // reseller bootstrap (issue #239 phase 3): a script of /balance payloads
    // served one per poll, the last one repeating, with session_active forced
    // false (the customer is not authorized until the merchant POST returns).
    // e.g. [{ bootstrap_phase: 'forwarding', hop_count: 2 },
    //       { bootstrap_phase: 'establishing', hop_count: 2 },
    //       { bootstrap_phase: 'complete', hop_count: 2 }]
    bootstrapPhases = null,
    // how long the stubbed submitToken (the access-granting POST) stays in
    // flight — the window in which the portal polls /balance for the phase
    slowSubmitMs = 0,
  } = options;

  const details = metricOverride
    ? { ...MOCK_TOLLGATE_DETAILS, tags: MOCK_TOLLGATE_DETAILS.tags.map(t => t[0] === 'metric' ? ['metric', metricOverride] : t) }
    : MOCK_TOLLGATE_DETAILS;

  // /balance poll counter, so bootstrapPhases advances one step per request
  let balancePolls = 0;

  await page.route('**/*', async (route, request) => {
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === '/src/helpers/cashu.js') {
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: CASHU_HELPER_STUB(slowSubmitMs),
      });
    }

    if (url.port === '2121') {
      if (path === '/whoami') {
        return route.fulfill({
          status: 200,
          contentType: 'text/plain',
          body: 'mac=00:11:22:33:44:55',
        });
      }
      if (path === '/' || path === '') {
        if (method === 'POST') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: '{}',
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(details),
        });
      }
      if (path === '/usage') {
        if (usageHang) return;
        if (usageExpired) {
          return route.fulfill({
            status: 200,
            contentType: 'text/plain',
            body: '-1/-1',
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'text/plain',
          body: usageResponse,
        });
      }
      if (path === '/balance') {
        const body = {
          session_active: true,
          metric: 'milliseconds',
          remaining: 540000,
          usage: 60000,
          allotment: 600000,
          start_time: 1,
        };

        if (balanceOverride) {
          Object.assign(body, balanceOverride);
        }

        // reseller bootstrap (#239 phase 3): hand out one scripted phase per
        // poll so the portal's progress view can be observed step by step
        if (bootstrapPhases && bootstrapPhases.length > 0) {
          const index = Math.min(balancePolls, bootstrapPhases.length - 1);
          balancePolls += 1;
          body.session_active = false;
          Object.assign(body, bootstrapPhases[index]);
        }

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      }
      if (path === '/ln-invoice') {
        // capability probe is a GET without a quote; a real purchase is a POST
        if (method === 'POST') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              status: 1,
              quote: 'test-quote',
              invoice: 'lnbc1mockinvoice',
              mint_url: 'https://mint.minibits.cash/Bitcoin',
              amount: 210,
              expiry: 0,
              state: 'UNPAID',
            }),
          });
        }
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ status: 0, error: 'quote is required' }),
        });
      }
    }

    return route.continue();
  });
}
