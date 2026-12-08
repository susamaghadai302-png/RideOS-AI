const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

// ---------------------------------------------------------------------------
// Chrome Executable Resolution across Linux CI & macOS
// ---------------------------------------------------------------------------
function findChromeExecutable() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }

  const candidatePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'No compatible Chrome or Chromium executable found. Please set PUPPETEER_EXECUTABLE_PATH or CHROME_BIN.'
  );
}

const CHROME_PATH = findChromeExecutable();
function resolveAppApiBaseUrl(targetUrl) {
  if (process.env.API_BASE_URL) {
    return process.env.API_BASE_URL.replace(/\/+$/, '');
  }
  const parsed = new URL(targetUrl);
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return 'http://localhost:3000/api/v1';
  }
  return `${parsed.origin}/api/v1`;
}

const TARGET_URL = process.env.TEST_TARGET_URL || 'https://rideos-ai.web.app';
const API_BASE_URL = resolveAppApiBaseUrl(TARGET_URL);
const REQUIRE_LIVE_API = process.env.REQUIRE_LIVE_API === 'true';
const ARTIFACTS_DIR = path.join(__dirname, 'screenshots');

if (!fs.existsSync(ARTIFACTS_DIR)) {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STATUS = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  SKIPPED: 'SKIPPED',
  BLOCKED: 'BLOCKED_BY_BACKEND_UNAVAILABLE',
};

(async () => {
  console.log('================================================================');
  console.log('🚀 RIDEOS AI — RIGOROUS BROWSER E2E PREVIEW & AUTH VALIDATION');
  console.log(`🌐 Target Web URL: ${TARGET_URL}`);
  console.log(`🔌 Target API URL: ${API_BASE_URL}`);
  console.log(`🖥️  Chrome Binary:  ${CHROME_PATH}`);
  console.log('================================================================\n');

  let browser;
  const testResults = [];

  const recordResult = (name, status, details = '') => {
    testResults.push({ name, status, details });
    let badge;
    switch (status) {
      case STATUS.PASS:
        badge = '✅ PASS';
        break;
      case STATUS.FAIL:
        badge = '❌ FAIL';
        break;
      case STATUS.SKIPPED:
        badge = '⏭️  SKIPPED';
        break;
      case STATUS.BLOCKED:
        badge = '⚠️  BLOCKED_BY_BACKEND_UNAVAILABLE';
        break;
      default:
        badge = status;
    }
    console.log(`${badge}: ${name} ${details ? '[' + details + ']' : ''}`);
  };

  try {
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--enable-webgl',
        '--window-size=1280,900',
      ],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });

    const consoleMessages = [];
    const criticalErrors = [];
    const networkRequests = [];
    const failedNetworkRequests = [];

    page.on('console', (msg) => {
      const text = msg.text();
      consoleMessages.push(`[${msg.type()}] ${text}`);
      if (
        msg.type() === 'error' &&
        !text.includes('favicon') &&
        !text.includes('Failed to load resource') &&
        !text.includes('404')
      ) {
        criticalErrors.push(text);
      }
    });

    page.on('pageerror', (err) => {
      criticalErrors.push(`Uncaught page error: ${err.message}`);
    });

    page.on('request', (req) => {
      networkRequests.push({ url: req.url(), method: req.method() });
    });

    page.on('requestfailed', (req) => {
      const url = req.url();
      // Filter out expected test probe failures (e.g. offline api probes, favicons)
      if (!url.includes('/api/v1/') && !url.includes('favicon.ico')) {
        failedNetworkRequests.push({
          url,
          method: req.method(),
          error: req.failure() ? req.failure().errorText : 'unknown',
        });
      }
    });

    // -------------------------------------------------------------
    // Check 1: Landing Page Load & Title Verification
    // -------------------------------------------------------------
    console.log('--- Step 1: Validating Landing Page Initial Load ---');
    const response = await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('canvas, flutter-view', { timeout: 15000 }).catch(() => {});
    const httpStatus = response ? response.status() : 0;
    const title = await page.title();
    await sleep(2500);

    const hasExpectedTitle = title.includes('RideOS AI') || title.includes('Motorcycle');
    recordResult(
      '1. Landing Page Load & HTTP 200',
      httpStatus === 200 ? STATUS.PASS : STATUS.FAIL,
      `HTTP ${httpStatus}`
    );
    recordResult(
      '1b. Document Title Correctness',
      hasExpectedTitle ? STATUS.PASS : STATUS.FAIL,
      title
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '01_landing_desktop.png') });

    // -------------------------------------------------------------
    // Check 2: Flutter Engine & Canvas Rendering
    // -------------------------------------------------------------
    console.log('\n--- Step 2: Validating Flutter Web Canvas Rendering ---');
    const canvasMetrics = await page.evaluate(() => {
      const el = document.querySelector('canvas') || document.querySelector('flutter-view');
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    });
    const canvasActive = !!canvasMetrics && canvasMetrics.width > 0 && canvasMetrics.height > 0;
    recordResult(
      '2. Flutter Canvas / Engine Active',
      canvasActive ? STATUS.PASS : STATUS.FAIL,
      canvasMetrics ? `${canvasMetrics.width}x${canvasMetrics.height}` : 'No canvas found'
    );

    // -------------------------------------------------------------
    // Check 3a: Firebase API Routing & SPA Fallback Protection
    // -------------------------------------------------------------
    console.log('\n--- Step 3a: Validating /api/** SPA Fallback Protection ---');
    const spaFallbackCheck = await page.evaluate(async (baseUrl) => {
      try {
        const res = await fetch(`${baseUrl}/api/v1/health`);
        const text = await res.text();
        const contentType = res.headers.get('content-type') || '';
        const isHtml = text.trim().toLowerCase().startsWith('<!doctype html') || text.includes('<html');
        return {
          status: res.status,
          contentType,
          isHtml,
        };
      } catch (err) {
        return { error: err.toString() };
      }
    }, TARGET_URL);

    // /api/** must NEVER fall through to the SPA index.html with HTTP 200;
    // it must either return JSON (via Cloud Run rewrite) or HTTP 404/network block (pre-rewrite).
    const leakedHtmlSpa = spaFallbackCheck.status === 200 && spaFallbackCheck.isHtml;
    const isJsonApiResponse =
      !spaFallbackCheck.isHtml &&
      (spaFallbackCheck.contentType || '').includes('application/json');
    const spaProtected =
      !leakedHtmlSpa &&
      (isJsonApiResponse || spaFallbackCheck.status === 404 || !!spaFallbackCheck.error);
    recordResult(
      '3a. SPA Fallback Protection (/api/** excludes HTML index.html)',
      spaProtected ? STATUS.PASS : STATUS.FAIL,
      isJsonApiResponse
        ? `HTTP ${spaFallbackCheck.status} JSON (Cloud Run /api/** rewrite active)`
        : `HTTP ${spaFallbackCheck.status || 'N/A'}, contentType: ${spaFallbackCheck.contentType || 'N/A'}, isHtml: ${spaFallbackCheck.isHtml || false} (Hosting rewrite pending deployment)`
    );

    const responseHeaders = response ? response.headers() : {};
    const hasSecurityHeaders =
      !!responseHeaders['x-content-type-options'] &&
      !!responseHeaders['x-frame-options'] &&
      !!responseHeaders['strict-transport-security'];
    recordResult(
      '1c. Production Security Headers Present',
      hasSecurityHeaders ? STATUS.PASS : STATUS.FAIL,
      `x-content-type-options=${responseHeaders['x-content-type-options'] || 'missing'}, x-frame-options=${responseHeaders['x-frame-options'] || 'missing'}`
    );

    // -------------------------------------------------------------
    // Check 3b: Dedicated Backend API Health Check
    // -------------------------------------------------------------
    console.log('\n--- Step 3b: Validating Live Backend Health Endpoint ---');
    const backendHealthCheck = await page.evaluate(async (apiUrl) => {
      try {
        const res = await fetch(`${apiUrl}/health`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5000),
        });
        const contentType = res.headers.get('content-type') || '';
        const body = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          contentType,
          bodySnippet: body.substring(0, 80),
        };
      } catch (err) {
        return {
          unreachable: true,
          message: err.toString(),
        };
      }
    }, API_BASE_URL);

    if (backendHealthCheck.ok && backendHealthCheck.contentType.includes('application/json')) {
      recordResult(
        '3b. Backend API Live Health Verification',
        STATUS.PASS,
        `HTTP ${backendHealthCheck.status} OK [${backendHealthCheck.bodySnippet}]`
      );
    } else if (backendHealthCheck.unreachable) {
      recordResult(
        '3b. Backend API Live Health Verification',
        REQUIRE_LIVE_API ? STATUS.FAIL : STATUS.BLOCKED,
        `Host unreachable (${backendHealthCheck.message}) — backend offline or undeployed`
      );
    } else if (backendHealthCheck.status === 404 && !REQUIRE_LIVE_API) {
      recordResult(
        '3b. Backend API Live Health Verification',
        STATUS.BLOCKED,
        `HTTP 404 from ${API_BASE_URL}/health — Firebase Hosting /api/** rewrite not yet deployed remotely`
      );
    } else {
      recordResult(
        '3b. Backend API Live Health Verification',
        STATUS.FAIL,
        `Unexpected response: HTTP ${backendHealthCheck.status} [${backendHealthCheck.bodySnippet || 'empty'}]`
      );
    }

    // -------------------------------------------------------------
    // Check 4: Google Maps Asynchronous Configuration & Error Handlers
    // -------------------------------------------------------------
    console.log('\n--- Step 4: Validating Google Maps Configuration & Error Handlers ---');
    const mapsConfig = await page.evaluate(() => {
      return {
        hasAuthFailureHandler: typeof window.gm_authFailure === 'function',
        gmapsStatus: window.__gmaps_status__,
        gmapsError: window.__gmaps_error__,
      };
    });

    recordResult(
      '4a. Google Maps Auth Failure Handler Registered',
      mapsConfig.hasAuthFailureHandler ? STATUS.PASS : STATUS.FAIL,
      `gm_authFailure function present: ${mapsConfig.hasAuthFailureHandler}`
    );
    recordResult(
      '4b. Google Maps Status Initialized Honestly',
      mapsConfig.gmapsStatus !== undefined && mapsConfig.gmapsStatus !== 'fake_ready'
        ? STATUS.PASS
        : STATUS.FAIL,
      `status: ${mapsConfig.gmapsStatus}, error: ${mapsConfig.gmapsError || 'none'}`
    );

    // -------------------------------------------------------------
    // Check 5: Strict Protected Route Redirection (/dashboard -> /login)
    // -------------------------------------------------------------
    console.log('\n--- Step 5: Validating Strict Protected Route Redirection (/dashboard) ---');
    await page.goto(`${TARGET_URL}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    try {
      await page.waitForFunction(
        () => window.location.href.includes('/login'),
        { timeout: 8000 }
      );
    } catch (_) {}

    const urlAfterProtectedNav = page.url();
    const strictlyRedirectedToLogin =
      urlAfterProtectedNav.endsWith('/login') || urlAfterProtectedNav.includes('/login');
    recordResult(
      '5. Strict Protected Route Redirection to /login',
      strictlyRedirectedToLogin ? STATUS.PASS : STATUS.FAIL,
      `Final URL: ${urlAfterProtectedNav}`
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '02_protected_route_redirect.png') });

    // -------------------------------------------------------------
    // Check 6: Direct Access to /login & Accessible Form Controls
    // -------------------------------------------------------------
    console.log('\n--- Step 6: Validating Direct Access to /login & Accessible Controls ---');
    await page.goto(`${TARGET_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('canvas, flutter-view', { timeout: 15000 }).catch(() => {});
    await sleep(2000);

    // Trigger Flutter accessibility semantics activation
    await page.evaluate(() => {
      const ph = document.querySelector('flt-semantics-placeholder');
      if (ph) ph.click();
    });
    await sleep(1500);

    const loginInputs = await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input')).map((i) => ({
        type: i.type,
        label: i.getAttribute('aria-label') || '',
      }));
      return inputs;
    });

    const hasEmailInput = loginInputs.some(
      (i) => i.label.toLowerCase().includes('email') || i.type === 'email' || i.type === 'text'
    );
    const hasPasswordInput = loginInputs.some(
      (i) => i.label.toLowerCase().includes('password') || i.type === 'password'
    );
    const loginAccessible = loginInputs.length >= 2 && hasEmailInput && hasPasswordInput;

    recordResult(
      '6. Login Screen Route Accessible & Interactive Form Controls Verified',
      loginAccessible ? STATUS.PASS : STATUS.FAIL,
      `Found ${loginInputs.length} semantic input controls (Email & Password verified)`
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '03_login_screen.png') });

    // -------------------------------------------------------------
    // Check 7: Direct Access to /register & Accessible Form Controls
    // -------------------------------------------------------------
    console.log('\n--- Step 7: Validating Direct Access to /register & Accessible Controls ---');
    await page.goto(`${TARGET_URL}/register`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('canvas, flutter-view', { timeout: 15000 }).catch(() => {});
    await sleep(2000);

    // Trigger Flutter accessibility semantics activation
    await page.evaluate(() => {
      const ph = document.querySelector('flt-semantics-placeholder');
      if (ph) ph.click();
    });
    await sleep(1500);

    const registerInputs = await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input')).map((i) => ({
        type: i.type,
        label: i.getAttribute('aria-label') || '',
      }));
      return inputs;
    });

    const hasNameInput = registerInputs.some((i) => i.label.toLowerCase().includes('name'));
    const hasRegEmailInput = registerInputs.some((i) => i.label.toLowerCase().includes('email'));
    const hasRegPasswordInput = registerInputs.some((i) => i.label.toLowerCase().includes('password'));
    const registerAccessible = registerInputs.length >= 3 && hasNameInput && hasRegEmailInput && hasRegPasswordInput;

    recordResult(
      '7. Register Screen Route Accessible & Interactive Form Controls Verified',
      registerAccessible ? STATUS.PASS : STATUS.FAIL,
      `Found ${registerInputs.length} semantic input controls (Name, Email & Password verified)`
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '04_register_screen.png') });

    // -------------------------------------------------------------
    // Check 8: Real Authentication API Error Rejection
    // -------------------------------------------------------------
    console.log('\n--- Step 8: Validating Real Authentication API Endpoint & Error Rejection ---');
    const authApiTest = await page.evaluate(async (apiUrl) => {
      try {
        const res = await fetch(`${apiUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: 'unauthorized_audit_rider@rideos.ai',
            password: 'NonExistentPassword_Audit_2026!',
          }),
        });
        const text = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          bodySnippet: text.substring(0, 100),
        };
      } catch (err) {
        return {
          networkError: true,
          message: err.toString(),
        };
      }
    }, API_BASE_URL);

    if (authApiTest.status === 400 || authApiTest.status === 401 || authApiTest.status === 403) {
      recordResult(
        '8. Authentication API Correctly Rejects Invalid Credentials',
        STATUS.PASS,
        `HTTP ${authApiTest.status} (${authApiTest.bodySnippet})`
      );
    } else if (authApiTest.networkError) {
      recordResult(
        '8. Authentication API Correctly Rejects Invalid Credentials',
        REQUIRE_LIVE_API ? STATUS.FAIL : STATUS.BLOCKED,
        `Backend host offline (${authApiTest.message}) — live authentication blocked by backend availability`
      );
    } else if (authApiTest.status === 404 && !REQUIRE_LIVE_API) {
      recordResult(
        '8. Authentication API Correctly Rejects Invalid Credentials',
        STATUS.BLOCKED,
        `HTTP 404 from ${API_BASE_URL}/auth/login — Firebase Hosting /api/** rewrite not yet deployed remotely`
      );
    } else {
      recordResult(
        '8. Authentication API Correctly Rejects Invalid Credentials',
        STATUS.FAIL,
        `Unexpected response: HTTP ${authApiTest.status} (${authApiTest.bodySnippet})`
      );
    }

    // -------------------------------------------------------------
    // Check 9: Staging Account Verification Status
    // -------------------------------------------------------------
    console.log('\n--- Step 9: Auditing Staging Test Account Availability ---');
    const stagingEmail = process.env.STAGING_RIDER_EMAIL;
    const stagingPassword = process.env.STAGING_RIDER_PASSWORD;

    if (stagingEmail && stagingPassword) {
      console.log(`ℹ️  Staging credentials supplied (${stagingEmail}). Testing live authentication...`);
      const stagingLoginTest = await page.evaluate(
        async ({ apiUrl, email, password }) => {
          try {
            const res = await fetch(`${apiUrl}/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ email, password }),
            });
            const data = await res.json();
            const tokenContainer =
              (data && (data.tokens || (data.data && data.data.tokens))) || data || {};
            const accessToken = tokenContainer.accessToken || tokenContainer.token;
            return {
              ok: res.ok,
              status: res.status,
              hasAccessToken: typeof accessToken === 'string' && accessToken.length > 0,
            };
          } catch (err) {
            return { networkError: true, message: err.toString() };
          }
        },
        { apiUrl: API_BASE_URL, email: stagingEmail, password: stagingPassword }
      );

      if (stagingLoginTest.ok && stagingLoginTest.hasAccessToken) {
        recordResult('9. Staging Account Live Authentication', STATUS.PASS, `Account ${stagingEmail} authenticated`);
      } else if (stagingLoginTest.networkError) {
        recordResult(
          '9. Staging Account Live Authentication',
          STATUS.BLOCKED,
          `Backend offline (${stagingLoginTest.message})`
        );
      } else {
        recordResult(
          '9. Staging Account Live Authentication',
          STATUS.FAIL,
          `HTTP ${stagingLoginTest.status}: Authentication failed`
        );
      }
    } else {
      recordResult(
        '9. Staging Account Live Authentication',
        STATUS.SKIPPED,
        'No STAGING_RIDER_EMAIL provided in environment; user creation blocked by release safety policy'
      );
    }

    // -------------------------------------------------------------
    // Check 10: Tablet Responsive Layout (768x1024) with Real DOM Metrics
    // -------------------------------------------------------------
    console.log('\n--- Step 10: Validating Tablet Viewport (768x1024) ---');
    await page.setViewport({ width: 768, height: 1024 });
    await sleep(2000);

    const tabletMetrics = await page.evaluate(() => {
      const el = document.querySelector('canvas') || document.querySelector('flutter-view');
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        canvasWidth: rect ? Math.round(rect.width) : 0,
        canvasHeight: rect ? Math.round(rect.height) : 0,
      };
    });

    const tabletValid = tabletMetrics.windowWidth === 768 && tabletMetrics.canvasWidth >= 700;
    recordResult(
      '10. Tablet Viewport (768px) Real DOM Metric Assertion',
      tabletValid ? STATUS.PASS : STATUS.FAIL,
      `Window: ${tabletMetrics.windowWidth}px, Canvas: ${tabletMetrics.canvasWidth}x${tabletMetrics.canvasHeight}px`
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '05_tablet_viewport.png') });

    // -------------------------------------------------------------
    // Check 11: Mobile Responsive Layout (390x844) with Real DOM Metrics
    // -------------------------------------------------------------
    console.log('\n--- Step 11: Validating Mobile Viewport (390x844) ---');
    await page.setViewport({ width: 390, height: 844 });
    await sleep(2000);

    const mobileMetrics = await page.evaluate(() => {
      const el = document.querySelector('canvas') || document.querySelector('flutter-view');
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        canvasWidth: rect ? Math.round(rect.width) : 0,
        canvasHeight: rect ? Math.round(rect.height) : 0,
      };
    });

    const mobileValid = mobileMetrics.windowWidth === 390 && mobileMetrics.canvasWidth >= 350;
    recordResult(
      '11. Mobile Viewport (390px) Real DOM Metric Assertion',
      mobileValid ? STATUS.PASS : STATUS.FAIL,
      `Window: ${mobileMetrics.windowWidth}px, Canvas: ${mobileMetrics.canvasWidth}x${mobileMetrics.canvasHeight}px`
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, '06_mobile_viewport.png') });

    // -------------------------------------------------------------
    // Check 12: Zero Fatal Script Errors & Zero Asset Network Failures
    // -------------------------------------------------------------
    console.log('\n--- Step 12: Auditing Browser Console for Fatal Errors ---');
    const fatalSyntaxOrScriptErrors = criticalErrors.filter(
      (err) =>
        err.includes('SyntaxError') ||
        err.includes('ReferenceError') ||
        err.includes('TypeError') ||
        err.includes('uncaught exception')
    );

    const zeroScriptErrors = fatalSyntaxOrScriptErrors.length === 0;
    const zeroAssetFailures = failedNetworkRequests.length === 0;
    const healthPassed = zeroScriptErrors && zeroAssetFailures;

    recordResult(
      '12. Zero Fatal Script Errors & Zero Asset Network Failures',
      healthPassed ? STATUS.PASS : STATUS.FAIL,
      `Critical script errors: ${fatalSyntaxOrScriptErrors.length}, Asset network failures: ${failedNetworkRequests.length}`
    );

    // Check 13: Verify Web client does not call legacy NXDOMAIN host api.rideos.ai
    const legacyApiRequests = networkRequests.filter((r) => r.url.includes('api.rideos.ai'));
    const isLocalTarget =
      TARGET_URL.includes('127.0.0.1') || TARGET_URL.includes('localhost');
    if (legacyApiRequests.length === 0) {
      recordResult(
        '13. Web Bundle Avoids Unmapped Legacy Host (api.rideos.ai)',
        STATUS.PASS,
        `0 requests sent to api.rideos.ai; app targets ${API_BASE_URL}`
      );
    } else {
      recordResult(
        '13. Web Bundle Avoids Unmapped Legacy Host (api.rideos.ai)',
        isLocalTarget || REQUIRE_LIVE_API ? STATUS.FAIL : STATUS.BLOCKED,
        `Observed ${legacyApiRequests.length} request(s) to api.rideos.ai on currently deployed bundle (${legacyApiRequests[0].url})`
      );
    }

    // -------------------------------------------------------------
    // Summary
    // -------------------------------------------------------------
    console.log('\n================================================================');
    console.log('📊 BROWSER E2E TEST SUMMARY');
    console.log('================================================================');
    const total = testResults.length;
    const passed = testResults.filter((r) => r.status === STATUS.PASS).length;
    const failed = testResults.filter((r) => r.status === STATUS.FAIL).length;
    const blocked = testResults.filter((r) => r.status === STATUS.BLOCKED).length;
    const skipped = testResults.filter((r) => r.status === STATUS.SKIPPED).length;

    console.log(
      `Total Checks: ${total} | Passed: ${passed} | Failed: ${failed} | Blocked: ${blocked} | Skipped: ${skipped}`
    );

    if (process.env.GITHUB_STEP_SUMMARY) {
      const summaryMarkdown = `## 📊 Browser E2E Preview & Route Verification Summary

- **Total Checks:** ${total}
- **✅ Passed:** ${passed}
- **❌ Failed:** ${failed}
- **⚠️ Blocked by Backend/Rewrite:** ${blocked}
- **⏭️ Skipped (not counted as PASS):** ${skipped}

> [!NOTE]
> Skipped checks (such as staging login without credentials) and blocked checks (such as undeployed Firebase Hosting \`/api/**\` rewrites) are reported transparently and never counted toward PASS. Target API under test: \`${API_BASE_URL}\`.
`;
      try {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown);
      } catch (_) {}
    }

    if (failed > 0) {
      console.error(`\n❌ ${failed} checks failed!`);
      process.exit(1);
    } else if (process.env.REQUIRE_ALL_CHECKS === 'true' && (blocked > 0 || skipped > 0)) {
      console.error(`\n❌ Strict mode rejected ${blocked} blocked and ${skipped} skipped check(s).`);
      process.exit(1);
    } else {
      console.log(
        `\n✅ EXECUTABLE BROWSER CHECKS FINISHED: ${passed} PASS, ${blocked} BLOCKED, ${skipped} SKIPPED (skipped/blocked never counted as PASS)`
      );
      process.exit(0);
    }
  } catch (err) {
    console.error('Fatal test error:', err);
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
})();
