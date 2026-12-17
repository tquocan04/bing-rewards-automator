import { log, sleep } from './config.js';

const REWARDS_USER_INFO_API = 'https://rewards.bing.com/api/getuserinfo?type=1';
const REWARDS_BREAKDOWN_URL = 'https://rewards.bing.com/pointsbreakdown';

/**
 * Sum pointProgress and pointProgressMax across a Rewards counter array.
 */
function sumCounterGroup(items) {
  if (!Array.isArray(items) || items.length === 0) return null;

  let current = 0;
  let max = 0;

  for (const item of items) {
    const progress = Number(item?.pointProgress);
    const progressMax = Number(item?.pointProgressMax);
    if (!Number.isNaN(progress) && !Number.isNaN(progressMax) && progressMax > 0) {
      current += progress;
      max += progressMax;
    }
  }

  return max > 0 ? { current, max } : null;
}

/**
 * Primary method: query the authenticated Microsoft Rewards dashboard API
 * using the persistent browser context's cookies (fast, no extra tab needed).
 */
async function fetchViaApi(context) {
  const response = await context.request.get(REWARDS_USER_INFO_API, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://rewards.bing.com/',
    },
    timeout: 15_000,
  });

  if (!response.ok()) {
    throw new Error(`Rewards API returned HTTP ${response.status()}`);
  }

  const text = await response.text();
  if (!text.trim().startsWith('{')) {
    throw new Error('Rewards API did not return JSON (session redirect or login required).');
  }

  const data = JSON.parse(text);
  const counters = data?.dashboard?.userStatus?.counters;
  if (!counters) {
    throw new Error('Rewards API response missing userStatus.counters.');
  }

  const pc = sumCounterGroup(counters.pcSearch);
  const mobile = sumCounterGroup(counters.mobileSearch);

  if (!pc && !mobile) {
    throw new Error('No PC or Mobile search counters found in Rewards API response.');
  }

  return { pc, mobile, source: 'api' };
}

/**
 * Fallback method: open https://rewards.bing.com/pointsbreakdown in a temporary
 * tab and parse the "Desktop Bing search" / "Mobile Bing search" X/Y counters.
 */
async function fetchViaBreakdownPage(context) {
  const tab = await context.newPage();
  try {
    await tab.goto(REWARDS_BREAKDOWN_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await sleep(3_000);

    const bodyText = await tab.evaluate(() => document.body?.innerText || '');

    const parsePair = (patterns) => {
      for (const regex of patterns) {
        const match = bodyText.match(regex);
        if (match) {
          const current = Number.parseInt(match[1], 10);
          const max = Number.parseInt(match[2], 10);
          if (!Number.isNaN(current) && !Number.isNaN(max) && max > 0) {
            return { current, max };
          }
        }
      }
      return null;
    };

    const pc = parsePair([
      /Desktop\s+Bing\s+search[\s\S]{0,60}?(\d+)\s*\/\s*(\d+)/i,
      /PC\s+search[\s\S]{0,60}?(\d+)\s*\/\s*(\d+)/i,
    ]);

    const mobile = parsePair([
      /Mobile\s+Bing\s+search[\s\S]{0,60}?(\d+)\s*\/\s*(\d+)/i,
      /Mobile\s+search[\s\S]{0,60}?(\d+)\s*\/\s*(\d+)/i,
    ]);

    if (!pc && !mobile) {
      throw new Error('Could not find Desktop/Mobile points breakdown text on page.');
    }

    return { pc, mobile, source: 'breakdown-page' };
  } finally {
    await tab.close().catch(() => {});
  }
}

/**
 * Fetch today's Microsoft Rewards search points for Desktop and Mobile.
 * Never throws: returns null if points cannot be retrieved so searches continue safely.
 *
 * @param {import('playwright').BrowserContext} context
 * @returns {Promise<{
 *   pc: { current: number, max: number } | null,
 *   mobile: { current: number, max: number } | null,
 *   source: string
 * } | null>}
 */
export async function fetchRewardsSearchPoints(context) {
  try {
    return await fetchViaApi(context);
  } catch (apiErr) {
    try {
      return await fetchViaBreakdownPage(context);
    } catch (pageErr) {
      log(
        `Warning: Unable to check Rewards points (API: ${apiErr.message}; Page: ${pageErr.message}).`
      );
      return null;
    }
  }
}

/**
 * Format a Rewards points snapshot for clear logging.
 */
export function formatPointsSummary(points) {
  if (!points) return 'unavailable';
  const pcText = points.pc ? `Desktop ${points.pc.current}/${points.pc.max}` : 'Desktop N/A';
  const mobileText = points.mobile
    ? `Mobile ${points.mobile.current}/${points.mobile.max}`
    : 'Mobile N/A';
  return `${pcText}, ${mobileText}`;
}
