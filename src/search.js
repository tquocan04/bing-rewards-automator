import { BING_URL, BROWSER_PROFILES, config, log, randomInt, sleep } from './config.js';
import { dismissConsentBanner } from './browser.js';
import { markKeywordUsed } from './keywords.js';
import { fetchRewardsSearchPoints, formatPointsSummary } from './rewards.js';

const SEARCH_INPUT_SELECTOR = '#sb_form_q';

/**
 * Type text into the focused element one character at a time with randomized
 * per-keystroke delays (50-150ms by default) to simulate natural human typing.
 */
async function humanType(page, text) {
  for (const char of text) {
    await page.keyboard.type(char);
    await sleep(randomInt(config.typingMinDelayMs, config.typingMaxDelayMs));
  }
}

/**
 * Perform light, natural scrolling down (and occasionally slightly up) the page.
 */
async function performRandomScrolling(page) {
  const scrollSteps = randomInt(2, 4);
  for (let i = 0; i < scrollSteps; i += 1) {
    const distance = randomInt(180, 480);
    await page.evaluate((y) => {
      window.scrollBy({ top: y, behavior: 'smooth' });
    }, distance);
    await sleep(randomInt(600, 1_500));
  }

  // Occasionally scroll slightly back up as a reader would
  if (Math.random() < 0.4) {
    const upDistance = -randomInt(120, 300);
    await page.evaluate((y) => {
      window.scrollBy({ top: y, behavior: 'smooth' });
    }, upDistance);
    await sleep(randomInt(500, 1_000));
  }
}

/**
 * Occasionally click a non-ad organic search result, spend a few seconds reading
 * with light scrolling, and return to the Bing search page.
 */
async function maybeClickOrganicResult(context, page, label) {
  if (Math.random() >= config.clickResultProbability) {
    return;
  }

  try {
    const candidateHref = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('li.b_algo h2 a[href]'));
      const organic = links.filter((link) => {
        if (link.closest('.b_ad, .b_adTop, .b_adBottom, .sb_add')) return false;
        const href = link.getAttribute('href') || '';
        if (!href.startsWith('http://') && !href.startsWith('https://')) return false;
        if (href.includes('bing.com/aclick') || href.includes('doubleclick.net')) return false;
        return true;
      });

      if (organic.length === 0) return null;
      const topPool = organic.slice(0, 5);
      const chosen = topPool[Math.floor(Math.random() * topPool.length)];
      return chosen.getAttribute('href');
    });

    if (!candidateHref) return;

    const targetLocator = page.locator(`li.b_algo h2 a[href="${candidateHref.replace(/"/g, '\\"')}"]`).first();
    if (!(await targetLocator.isVisible({ timeout: 2_000 }))) return;

    const pagesBefore = context.pages().length;
    const popupPromise = context.waitForEvent('page', { timeout: 4_000 }).catch(() => null);

    await targetLocator.scrollIntoViewIfNeeded().catch(() => {});
    await sleep(randomInt(300, 700));
    await targetLocator.click({ timeout: 5_000 });

    const popupPage = await popupPromise;

    if (popupPage) {
      // Result opened in a new tab
      await popupPage.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {});
      await sleep(randomInt(3_500, 7_500));
      await performRandomScrolling(popupPage).catch(() => {});
      await popupPage.close().catch(() => {});
    } else if (context.pages().length === pagesBefore) {
      // Result navigated in the current tab
      await page.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {});
      await sleep(randomInt(3_500, 7_500));
      await performRandomScrolling(page).catch(() => {});
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(async () => {
        await page.goto(BING_URL, { waitUntil: 'domcontentloaded' });
      });
    }

    log(`[${label}] Visited an organic result and returned to Bing.`);
  } catch {
    // Non-critical: if clicking or returning fails, ensure we are back on Bing for the next query
    if (!page.url().includes('bing.com')) {
      await page.goto(BING_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
  }
}

/**
 * Ensure the Bing search input (#sb_form_q) is visible, clear any previous query,
 * type the new query with human-like timing, and submit with Enter.
 */
async function executeSingleSearch(page, query) {
  let searchInput = page.locator(SEARCH_INPUT_SELECTOR).first();

  // Navigate back to Bing homepage if the search input is missing
  if (!(await searchInput.isVisible({ timeout: 3_000 }).catch(() => false))) {
    await page.goto(BING_URL, { waitUntil: 'domcontentloaded' });
    await dismissConsentBanner(page);
    searchInput = page.locator(SEARCH_INPUT_SELECTOR).first();
    await searchInput.waitFor({ state: 'visible', timeout: 15_000 });
  }

  // Scroll to top so the search bar is naturally in view
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await sleep(randomInt(250, 600));

  await searchInput.click({ timeout: 10_000 });
  await sleep(randomInt(150, 350));

  // Clear existing input value cleanly
  const currentValue = await searchInput.inputValue().catch(() => '');
  if (currentValue) {
    await page.keyboard.press('Control+A');
    await sleep(randomInt(80, 180));
    await page.keyboard.press('Backspace');
    await sleep(randomInt(100, 250));

    // Fallback clear if mobile search box retained text
    const remaining = await searchInput.inputValue().catch(() => '');
    if (remaining) {
      await searchInput.fill('');
      await sleep(randomInt(100, 200));
    }
  }

  await humanType(page, query);
  await sleep(randomInt(250, 650));

  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {}),
    page.keyboard.press('Enter'),
  ]);

  // Allow search results to settle
  await sleep(randomInt(1_500, 3_000));
}

/**
 * Run a sequence of Bing searches for the given mode ('desktop' or 'mobile').
 *
 * @param {{
 *   context: import('playwright').BrowserContext,
 *   page: import('playwright').Page,
 *   mode: 'desktop' | 'mobile',
 *   keywords: string[],
 *   usedMap: Record<string, string>
 * }} params
 */
export async function runSearchRoutine({
  context,
  page,
  mode,
  keywords,
  usedMap,
  startOffset = 0,
  targetTotal = keywords.length,
  onSearchSuccess = null,
  onPointsMaxed = null,
}) {
  const label = BROWSER_PROFILES[mode].label;
  const total = keywords.length;
  const displayTotal = Math.max(targetTotal, startOffset + total);

  if (total === 0) {
    log(`[${label}] No remaining searches scheduled. Skipping.`);
    return;
  }

  log(
    `[${label}] Starting ${total} automated Bing search(es)${
      startOffset > 0 ? ` (resuming from ${startOffset}/${displayTotal})` : ''
    }...`
  );

  // Make sure we start on Bing
  if (!page.url().includes('bing.com')) {
    await page.goto(BING_URL, { waitUntil: 'domcontentloaded' });
    await dismissConsentBanner(page);
    await sleep(randomInt(1_000, 2_000));
  }

  for (let i = 0; i < total; i += 1) {
    const query = keywords[i];
    const runIndex = i + 1;
    const displayIndex = startOffset + runIndex;
    const isLast = runIndex === total;

    try {
      await executeSingleSearch(page, query);
      await markKeywordUsed(usedMap, query);
      if (onSearchSuccess) {
        await onSearchSuccess();
      }

      // Human-like reading behavior on search results
      await performRandomScrolling(page);
      await maybeClickOrganicResult(context, page, `${label} ${displayIndex}/${displayTotal}`);

      // Periodically check live Microsoft Rewards points and stop early if maxed out
      const shouldCheckPoints =
        config.pointsCheckInterval > 0 && runIndex % config.pointsCheckInterval === 0;

      if (shouldCheckPoints) {
        const points = await fetchRewardsSearchPoints(context);
        if (points) {
          log(
            `[${label} ${displayIndex}/${displayTotal}] Rewards points check (${points.source}): ${formatPointsSummary(points)}`
          );
          const modePoints = mode === 'desktop' ? points.pc : points.mobile;
          if (modePoints && modePoints.current >= modePoints.max) {
            log(
              `[${label}] Daily Rewards cap reached (${modePoints.current}/${modePoints.max})! Stopping ${label} searches early.`
            );
            if (onPointsMaxed) {
              await onPointsMaxed();
            }
            return { stoppedEarlyByPointsCap: true };
          }
        }
      }

      if (isLast) {
        log(`[${label} ${displayIndex}/${displayTotal}] Searched: "${query}" | Completed`);
        break;
      }

      // Check optional cooldown-friendly batching
      const hitBatchBoundary =
        config.batchSize > 0 && config.batchPauseMin > 0 && displayIndex % config.batchSize === 0;

      if (hitBatchBoundary) {
        const pauseMs = config.batchPauseMin * 60 * 1_000;
        log(
          `[${label} ${displayIndex}/${displayTotal}] Searched: "${query}" | Batch of ${config.batchSize} complete. Pausing ${config.batchPauseMin}m for cooldown...`
        );
        await sleep(pauseMs);
      } else {
        const delaySec = randomInt(config.minDelaySec, config.maxDelaySec);
        log(
          `[${label} ${displayIndex}/${displayTotal}] Searched: "${query}" | Waiting ${delaySec}s`
        );
        await sleep(delaySec * 1_000);
      }
    } catch (err) {
      log(
        `[${label} ${displayIndex}/${displayTotal}] Failed to search "${query}": ${err.message}`
      );

      // If the browser/page was closed (e.g. after system sleep or crash), exit cleanly so
      // Task Scheduler can restart and resume from daily_progress.json.
      if (
        page.isClosed() ||
        /Target page, context or browser has been closed|Browser has been closed/i.test(err.message)
      ) {
        throw new Error(`Browser context closed unexpectedly during ${label} routine.`);
      }

      // Recover back to Bing homepage before attempting the next query
      await page.goto(BING_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await sleep(randomInt(3_000, 6_000));
    }
  }

  log(`[${label}] Finished ${total} search(es) (${startOffset + total}/${displayTotal} today).`);
}
