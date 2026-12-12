import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { BING_URL, BROWSER_PROFILES, PATHS, log, sleep } from './config.js';

/**
 * Launch a persistent Chromium context backed by ./user_data so Microsoft
 * login cookies and session storage persist across desktop and mobile runs.
 *
 * @param {'desktop' | 'mobile'} mode
 * @param {{ headless?: boolean }} options
 */
export async function launchPersistentBrowser(mode = 'desktop', { headless = true } = {}) {
  const profile = BROWSER_PROFILES[mode];
  if (!profile) {
    throw new Error(`Unknown browser profile mode: ${mode}`);
  }

  await fs.mkdir(PATHS.userDataDir, { recursive: true });

  const context = await chromium.launchPersistentContext(PATHS.userDataDir, {
    headless,
    userAgent: profile.userAgent,
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
    locale: profile.locale,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  // Override navigator.webdriver on every page and frame loaded in this context
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined,
      configurable: true,
    });
  });

  const existingPages = context.pages();
  const page = existingPages.length > 0 ? existingPages[0] : await context.newPage();

  // Set reasonable navigation and action timeouts
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(45_000);

  return { context, page };
}

/**
 * Dismiss common Bing cookie consent banners if they appear.
 */
export async function dismissConsentBanner(page) {
  const consentSelectors = ['#bnp_btn_accept', 'button[id*="accept"]', '#bnp_close_link'];
  for (const selector of consentSelectors) {
    try {
      const btn = page.locator(selector).first();
      if (await btn.isVisible({ timeout: 1_500 })) {
        await btn.click({ timeout: 2_000 });
        await sleep(500);
        return;
      }
    } catch {
      // Banner not present; continue
    }
  }
}

/**
 * Verify that the persisted browser profile is currently signed in to a
 * Microsoft account on Bing before running automated searches.
 *
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {'desktop' | 'mobile'} mode
 * @returns {Promise<{ loggedIn: boolean, accountName: string | null, reason: string }>}
 */
export async function verifyBingSession(context, page, mode = 'desktop') {
  log(`Checking Microsoft account session on Bing (${BROWSER_PROFILES[mode].label})...`);

  await page.goto(BING_URL, { waitUntil: 'domcontentloaded' });
  await dismissConsentBanner(page);

  // Give Bing's header scripts a brief moment to hydrate account state
  await sleep(2_500);

  const cookies = await context.cookies(BING_URL);
  const authCookie = cookies.find(
    (c) => (c.name === '_U' || c.name === 'WLSSC') && Boolean(c.value && c.value.trim())
  );

  const domState = await page.evaluate(() => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
    };

    const nameEl = document.querySelector('#id_n');
    const signInEl = document.querySelector('#id_s');
    const signInLink = document.querySelector('#id_a');
    const rewardsCounter = document.querySelector('#id_rc');

    const accountName = nameEl?.textContent?.trim() || null;
    const signInText = (signInEl?.textContent || signInLink?.textContent || '').trim().toLowerCase();
    const signInVisible =
      (isVisible(signInEl) || isVisible(signInLink)) && signInText.includes('sign in');
    const hasRewardsCounter = Boolean(rewardsCounter && isVisible(rewardsCounter));

    return {
      accountName,
      signInVisible,
      hasRewardsCounter,
    };
  });

  if (domState.accountName) {
    return {
      loggedIn: true,
      accountName: domState.accountName,
      reason: 'Account display name detected in Bing header.',
    };
  }

  if (mode === 'desktop' && domState.signInVisible && !domState.hasRewardsCounter) {
    return {
      loggedIn: false,
      accountName: null,
      reason: 'Bing header displays the "Sign in" button.',
    };
  }

  if (authCookie) {
    return {
      loggedIn: true,
      accountName: null,
      reason: `Authenticated Bing session cookie (${authCookie.name}) is present.`,
    };
  }

  return {
    loggedIn: false,
    accountName: null,
    reason: 'No active Microsoft account session or auth cookie detected on Bing.',
  };
}

/**
 * Cleanly close the persistent browser context and pause briefly so Windows
 * releases Chromium profile lock files before reopening ./user_data.
 */
export async function closeContextSafely(context) {
  if (!context) return;
  try {
    await context.close();
  } catch (err) {
    log(`Warning while closing browser context: ${err.message}`);
  }
  await sleep(1_500);
}
