import fs from 'node:fs/promises';
import { PATHS, getLocalDateKey, log } from './config.js';

/**
 * Load today's daily search progress from ./data/daily_progress.json.
 * Automatically resets counts to 0 when the local calendar date changes.
 *
 * @returns {Promise<{ date: string, pcDone: number, mobileDone: number }>}
 */
export async function loadDailyProgress() {
  const today = getLocalDateKey();
  const emptyProgress = {
    date: today,
    pcDone: 0,
    mobileDone: 0,
    pcCompleted: false,
    mobileCompleted: false,
  };

  await fs.mkdir(PATHS.dataDir, { recursive: true });

  try {
    const content = await fs.readFile(PATHS.dailyProgressFile, 'utf8');
    const parsed = JSON.parse(content);

    if (parsed && parsed.date === today) {
      return {
        date: today,
        pcDone: Number.isInteger(parsed.pcDone) && parsed.pcDone >= 0 ? parsed.pcDone : 0,
        mobileDone:
          Number.isInteger(parsed.mobileDone) && parsed.mobileDone >= 0 ? parsed.mobileDone : 0,
        pcCompleted: Boolean(parsed.pcCompleted),
        mobileCompleted: Boolean(parsed.mobileCompleted),
      };
    }

    // New day: persist fresh progress immediately
    await saveDailyProgress(emptyProgress);
    return emptyProgress;
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log(`Warning: Could not parse daily_progress.json (${err.message}); resetting today's progress.`);
    }
    return emptyProgress;
  }
}

/**
 * Persist today's daily progress to ./data/daily_progress.json.
 */
export async function saveDailyProgress(progress) {
  await fs.mkdir(PATHS.dataDir, { recursive: true });
  await fs.writeFile(PATHS.dailyProgressFile, JSON.stringify(progress, null, 2), 'utf8');
}

/**
 * Increment completed count for 'desktop' or 'mobile' and persist immediately
 * so progress survives sleep, shutdown, or crashes.
 *
 * @param {{ date: string, pcDone: number, mobileDone: number }} progress
 * @param {'desktop' | 'mobile'} mode
 */
export async function recordSearchCompletion(progress, mode) {
  const today = getLocalDateKey();
  if (progress.date !== today) {
    progress.date = today;
    progress.pcDone = 0;
    progress.mobileDone = 0;
    progress.pcCompleted = false;
    progress.mobileCompleted = false;
  }

  if (mode === 'desktop') {
    progress.pcDone += 1;
  } else if (mode === 'mobile') {
    progress.mobileDone += 1;
  }

  await saveDailyProgress(progress);
}

/**
 * Mark a mode ('desktop' or 'mobile') as completely maxed out for today
 * (e.g. when Rewards points reach 90/90 or 60/60) so auto-resume skips it.
 */
export async function markModeCompleted(progress, mode) {
  const today = getLocalDateKey();
  if (progress.date !== today) {
    progress.date = today;
    progress.pcDone = 0;
    progress.mobileDone = 0;
    progress.pcCompleted = false;
    progress.mobileCompleted = false;
  }

  if (mode === 'desktop') {
    progress.pcCompleted = true;
  } else if (mode === 'mobile') {
    progress.mobileCompleted = true;
  }

  await saveDailyProgress(progress);
}
