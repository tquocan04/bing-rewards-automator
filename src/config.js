import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Load environment variables from the project root .env file
dotenv.config({ path: path.join(rootDir, '.env') });

/**
 * Parse a non-negative integer from an environment variable with a fallback default.
 */
function parseNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

const minDelaySec = parseNonNegativeInt(process.env.MIN_DELAY_SEC, 25);
const rawMaxDelaySec = parseNonNegativeInt(process.env.MAX_DELAY_SEC, 50);
const maxDelaySec = Math.max(minDelaySec, rawMaxDelaySec);

export const PATHS = {
  rootDir,
  userDataDir: path.join(rootDir, 'user_data'),
  dataDir: path.join(rootDir, 'data'),
  usedKeywordsFile: path.join(rootDir, 'data', 'used_keywords.json'),
  customKeywordsFile: path.join(rootDir, 'data', 'custom_keywords.txt'),
  dailyProgressFile: path.join(rootDir, 'data', 'daily_progress.json'),
};

export const BING_URL = 'https://www.bing.com';

const rawKeywordMode = (process.env.KEYWORD_MODE || 'hybrid').trim().toLowerCase();
const keywordMode = ['hybrid', 'custom-only', 'auto'].includes(rawKeywordMode)
  ? rawKeywordMode
  : 'hybrid';

const trendsGeo = (process.env.TRENDS_GEO || 'US').trim().toUpperCase() || 'US';

export const config = {
  pcSearchCount: parseNonNegativeInt(process.env.PC_SEARCH_COUNT, 30),
  mobileSearchCount: parseNonNegativeInt(process.env.MOBILE_SEARCH_COUNT, 20),
  minDelaySec,
  maxDelaySec,
  batchSize: parseNonNegativeInt(process.env.BATCH_SIZE, 0),
  // Support both BATCH_PAUSE_MIN (from .env.example) and BATCH_PAUSE_MINUTES
  batchPauseMin: parseNonNegativeInt(
    process.env.BATCH_PAUSE_MIN ?? process.env.BATCH_PAUSE_MINUTES,
    0
  ),
  keywordMode,
  trendsGeo,
  pointsCheckInterval: parseNonNegativeInt(process.env.POINTS_CHECK_INTERVAL, 15),
  keywordRetentionDays: 30,
  typingMinDelayMs: 50,
  typingMaxDelayMs: 150,
  clickResultProbability: 0.25,
};

export const BROWSER_PROFILES = {
  desktop: {
    label: 'PC',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    locale: 'en-US',
  },
  mobile: {
    label: 'Mobile',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.137 Mobile Safari/537.36',
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  },
};

/**
 * Parse supported CLI flags from process.argv.
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv);
  const login = flags.has('--login');
  const pcOnly = flags.has('--pc-only');
  const mobileOnly = flags.has('--mobile-only');
  const headed = flags.has('--headed');
  const force = flags.has('--force');
  const help = flags.has('--help') || flags.has('-h');

  if (pcOnly && mobileOnly) {
    throw new Error('Cannot combine --pc-only and --mobile-only flags.');
  }

  return {
    login,
    pcOnly,
    mobileOnly,
    headed,
    force,
    help,
  };
}

/**
 * Format the current local date as YYYY-MM-DD for daily progress tracking.
 */
export function getLocalDateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Format the current local time as YYYY-MM-DD HH:mm:ss for logs.
 */
export function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function log(message) {
  console.log(`[${formatTimestamp()}] ${message}`);
}

export function logError(message) {
  console.error(`[${formatTimestamp()}] ERROR: ${message}`);
}

/**
 * Return a random integer between min and max (inclusive).
 */
export function randomInt(min, max) {
  const low = Math.ceil(min);
  const high = Math.floor(max);
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

/**
 * Sleep for a given number of milliseconds.
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
