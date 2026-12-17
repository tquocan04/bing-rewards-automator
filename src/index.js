import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { BING_URL, config, log, logError, parseCliArgs } from './config.js';
import { getKeywords, loadUsedKeywords } from './keywords.js';
import { loadDailyProgress, markModeCompleted, recordSearchCompletion } from './progress.js';
import { fetchRewardsSearchPoints, formatPointsSummary } from './rewards.js';
import {
  closeContextSafely,
  dismissConsentBanner,
  launchPersistentBrowser,
  verifyBingSession,
} from './browser.js';
import { runSearchRoutine } from './search.js';

let activeContext = null;

function printHelp() {
  console.log(`
Bing Rewards Automator (Playwright / Node.js ESM)

Usage:
  npm run login                 Launch headed Chromium to sign in once and save ./user_data
  npm run start                 Run desktop + mobile searches in headless mode
  node src/index.js [options]

Options:
  --login         Open Bing in a visible browser to sign in manually (including 2FA)
  --pc-only       Run only desktop (PC) searches
  --mobile-only   Run only mobile searches
  --headed        Show the browser window during automated searches (for debugging)
  --force         Ignore today's saved progress checkpoint and run full search counts
  --help, -h      Show this help message
`);
}

/**
 * Interactive login flow: opens Bing in headed mode with persistent ./user_data
 * so the user can complete Microsoft sign-in and 2FA once.
 */
async function runLoginMode() {
  log('Launching Chromium in headed mode for manual Microsoft login...');
  const { context, page } = await launchPersistentBrowser('desktop', { headless: false });
  activeContext = context;

  await page.goto(BING_URL, { waitUntil: 'domcontentloaded' });
  await dismissConsentBanner(page);

  console.log('');
  console.log('====================================================================');
  console.log('  1. Sign in to your Microsoft account on Bing (complete 2FA if asked).');
  console.log('  2. Confirm your name/Rewards icon appears in the top-right corner.');
  console.log('  3. Return to this terminal and press ENTER to save & close.');
  console.log('====================================================================');
  console.log('');

  const rl = readline.createInterface({ input, output });
  try {
    await rl.question('Press ENTER after you have finished signing in... ');
  } finally {
    rl.close();
  }

  await closeContextSafely(context);
  activeContext = null;
  log('Session saved to ./user_data. You can now run "npm run start".');
}

/**
 * Main automated search routine: reuses the single ./user_data profile first in
 * Desktop mode, closes it cleanly, then reopens it in Mobile mode.
 */
async function runAutomatedMode(flags) {
  const headless = !flags.headed;
  const runPcRequested = !flags.mobileOnly && config.pcSearchCount > 0;
  const runMobileRequested = !flags.pcOnly && config.mobileSearchCount > 0;

  if (!runPcRequested && !runMobileRequested) {
    log('Both PC and Mobile search counts are 0 or excluded by flags. Nothing to do.');
    return;
  }

  const dailyProgress = await loadDailyProgress();

  const pcTarget = runPcRequested ? config.pcSearchCount : 0;
  const mobileTarget = runMobileRequested ? config.mobileSearchCount : 0;

  const pcStartOffset = flags.force ? 0 : Math.min(dailyProgress.pcDone, pcTarget);
  const mobileStartOffset = flags.force ? 0 : Math.min(dailyProgress.mobileDone, mobileTarget);

  const pcCount = flags.force
    ? pcTarget
    : dailyProgress.pcCompleted
      ? 0
      : Math.max(0, pcTarget - dailyProgress.pcDone);
  const mobileCount = flags.force
    ? mobileTarget
    : dailyProgress.mobileCompleted
      ? 0
      : Math.max(0, mobileTarget - dailyProgress.mobileDone);

  if (pcCount === 0 && mobileCount === 0) {
    log(
      `Today's search quota (${dailyProgress.date}) is already complete (PC: ${dailyProgress.pcDone}/${config.pcSearchCount}${
        dailyProgress.pcCompleted ? ' [maxed]' : ''
      }, Mobile: ${dailyProgress.mobileDone}/${config.mobileSearchCount}${
        dailyProgress.mobileCompleted ? ' [maxed]' : ''
      }). Exiting.`
    );
    return;
  }

  const isResuming = !flags.force && (dailyProgress.pcDone > 0 || dailyProgress.mobileDone > 0);
  log(
    `${isResuming ? 'Resuming' : 'Starting'} Bing Rewards Automator (mode: ${
      headless ? 'headless' : 'headed'
    } | Remaining PC: ${pcCount}/${pcTarget}, Mobile: ${mobileCount}/${mobileTarget} | Delay: ${
      config.minDelaySec
    }-${config.maxDelaySec}s${
      config.batchSize > 0 && config.batchPauseMin > 0
        ? ` | Batch: ${config.batchSize} / ${config.batchPauseMin}m pause`
        : ''
    })`
  );

  const usedMap = await loadUsedKeywords();
  const allKeywords = await getKeywords(pcCount + mobileCount, usedMap);
  const pcKeywords = allKeywords.slice(0, pcCount);
  const mobileKeywords = allKeywords.slice(pcCount, pcCount + mobileCount);

  let sessionVerified = false;

  // Phase 1: Desktop (PC) searches
  if (pcCount > 0) {
    const { context, page } = await launchPersistentBrowser('desktop', { headless });
    activeContext = context;

    try {
      const session = await verifyBingSession(context, page, 'desktop');
      if (!session.loggedIn) {
        logError(`Microsoft account is not signed in on Bing (${session.reason}).`);
        logError('Please run "npm run login" to sign in again, then re-run this tool.');
        process.exitCode = 1;
        return;
      }

      sessionVerified = true;
      log(
        `Session verified${session.accountName ? ` as "${session.accountName}"` : ''} (${session.reason}).`
      );

      let skipPc = false;
      if (!flags.force && config.pointsCheckInterval > 0) {
        const initialPoints = await fetchRewardsSearchPoints(context);
        if (initialPoints) {
          log(`Initial Rewards points (${initialPoints.source}): ${formatPointsSummary(initialPoints)}`);
          if (initialPoints.pc && initialPoints.pc.current >= initialPoints.pc.max) {
            log(
              `[PC] Already at daily Rewards cap (${initialPoints.pc.current}/${initialPoints.pc.max}). Skipping straight to Mobile.`
            );
            await markModeCompleted(dailyProgress, 'desktop');
            skipPc = true;
          }
          if (initialPoints.mobile && initialPoints.mobile.current >= initialPoints.mobile.max) {
            await markModeCompleted(dailyProgress, 'mobile');
          }
        }
      }

      if (!skipPc) {
        await runSearchRoutine({
          context,
          page,
          mode: 'desktop',
          keywords: pcKeywords,
          usedMap,
          startOffset: pcStartOffset,
          targetTotal: pcTarget,
          onSearchSuccess: () => recordSearchCompletion(dailyProgress, 'desktop'),
          onPointsMaxed: () => markModeCompleted(dailyProgress, 'desktop'),
        });
      }
    } finally {
      await closeContextSafely(context);
      activeContext = null;
    }
  }

  // Phase 2: Mobile searches (reusing the exact same ./user_data directory)
  const shouldRunMobile = mobileCount > 0 && (flags.force || !dailyProgress.mobileCompleted);
  if (shouldRunMobile) {
    const { context, page } = await launchPersistentBrowser('mobile', { headless });
    activeContext = context;

    try {
      if (!sessionVerified) {
        const session = await verifyBingSession(context, page, 'mobile');
        if (!session.loggedIn) {
          logError(`Microsoft account is not signed in on Bing (${session.reason}).`);
          logError('Please run "npm run login" to sign in again, then re-run this tool.');
          process.exitCode = 1;
          return;
        }
        log(
          `Session verified${session.accountName ? ` as "${session.accountName}"` : ''} (${session.reason}).`
        );
      }

      let skipMobile = false;
      if (!flags.force && config.pointsCheckInterval > 0) {
        const mobileCheckPoints = await fetchRewardsSearchPoints(context);
        if (mobileCheckPoints) {
          log(
            `Rewards points before Mobile (${mobileCheckPoints.source}): ${formatPointsSummary(mobileCheckPoints)}`
          );
          if (
            mobileCheckPoints.mobile &&
            mobileCheckPoints.mobile.current >= mobileCheckPoints.mobile.max
          ) {
            log(
              `[Mobile] Already at daily Rewards cap (${mobileCheckPoints.mobile.current}/${mobileCheckPoints.mobile.max}). Stopping.`
            );
            await markModeCompleted(dailyProgress, 'mobile');
            skipMobile = true;
          }
        }
      }

      if (!skipMobile) {
        await runSearchRoutine({
          context,
          page,
          mode: 'mobile',
          keywords: mobileKeywords,
          usedMap,
          startOffset: mobileStartOffset,
          targetTotal: mobileTarget,
          onSearchSuccess: () => recordSearchCompletion(dailyProgress, 'mobile'),
          onPointsMaxed: () => markModeCompleted(dailyProgress, 'mobile'),
        });
      }
    } finally {
      await closeContextSafely(context);
      activeContext = null;
    }
  }

  log('All scheduled search routines finished successfully.');
}

async function handleShutdown(signal) {
  log(`Received ${signal}. Closing browser cleanly...`);
  if (activeContext) {
    await closeContextSafely(activeContext);
    activeContext = null;
  }
  process.exit(130);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

async function main() {
  let flags;
  try {
    flags = parseCliArgs();
  } catch (err) {
    logError(err.message);
    printHelp();
    process.exit(1);
  }

  if (flags.help) {
    printHelp();
    return;
  }

  if (flags.login) {
    await runLoginMode();
  } else {
    await runAutomatedMode(flags);
  }
}

main().catch(async (err) => {
  logError(err?.stack || err?.message || String(err));
  if (activeContext) {
    await closeContextSafely(activeContext);
    activeContext = null;
  }
  process.exit(1);
});
