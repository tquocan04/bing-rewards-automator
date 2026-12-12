import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { BING_URL, config, log, logError, parseCliArgs } from './config.js';
import { getKeywords, loadUsedKeywords } from './keywords.js';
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
  const runPc = !flags.mobileOnly && config.pcSearchCount > 0;
  const runMobile = !flags.pcOnly && config.mobileSearchCount > 0;

  if (!runPc && !runMobile) {
    log('Both PC and Mobile search counts are 0 or excluded by flags. Nothing to do.');
    return;
  }

  const pcCount = runPc ? config.pcSearchCount : 0;
  const mobileCount = runMobile ? config.mobileSearchCount : 0;

  log(
    `Starting Bing Rewards Automator (mode: ${headless ? 'headless' : 'headed'} | PC: ${pcCount}, Mobile: ${mobileCount} | Delay: ${config.minDelaySec}-${config.maxDelaySec}s${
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
  if (runPc) {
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

      await runSearchRoutine({
        context,
        page,
        mode: 'desktop',
        keywords: pcKeywords,
        usedMap,
      });
    } finally {
      await closeContextSafely(context);
      activeContext = null;
    }
  }

  // Phase 2: Mobile searches (reusing the exact same ./user_data directory)
  if (runMobile) {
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

      await runSearchRoutine({
        context,
        page,
        mode: 'mobile',
        keywords: mobileKeywords,
        usedMap,
      });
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
