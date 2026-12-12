import fs from 'node:fs/promises';
import { PATHS, config, log } from './config.js';

const FETCH_TIMEOUT_MS = 10_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function getGoogleTrendsRssUrl(geo = config.trendsGeo) {
  return `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;
}

/**
 * Curated fallback list of realistic everyday search topics used when
 * online keyword APIs are unavailable or return insufficient unique terms.
 */
const FALLBACK_TOPICS = [
  'best espresso beans for home brewing',
  'how to sharpen kitchen knives properly',
  'easy weeknight pasta recipes',
  'national parks to visit in autumn',
  'beginner strength training routine at home',
  'how do solar panels work in winter',
  'history of the silk road trade routes',
  'difference between arabica and robusta coffee',
  'how to care for indoor monstera plant',
  'top science fiction novels of the decade',
  'how to improve sleep hygiene naturally',
  'sourdough starter feeding schedule',
  'fastest trains in the world',
  'how noise cancelling headphones work',
  'best ergonomic office chairs for lower back',
  'classic french onion soup recipe',
  'how to read a topographic map',
  'deepest ocean trenches on earth',
  'tips for learning a new language faster',
  'what causes northern lights aurora borealis',
  'how to organize a small home office',
  'mediterranean diet meal prep ideas',
  'most visited museums in europe',
  'how mechanical keyboards switches differ',
  'beginner guide to astrophotography',
  'how lithium ion batteries degrade over time',
  'homemade ramen broth from scratch',
  'famous bridges around the world',
  'how to brew matcha tea traditionally',
  'best board games for two players',
  'how weather satellites forecast hurricanes',
  'easy container gardening vegetables',
  'history of jazz music in new orleans',
  'how to pack light for a weeklong trip',
  'difference between oled and mini led displays',
  'healthy high protein breakfast ideas',
  'how coral reefs form and grow',
  'beginner watercolour painting techniques',
  'how to descale a drip coffee maker',
  'ancient wonders of the world',
  'how electric vehicle regenerative braking works',
  'homemade guacamole authentic recipe',
  'best hiking trails in the pacific northwest',
  'how to back up photos securely',
  'life cycle of monarch butterflies',
  'how induction cooktops heat pans',
  'classic italian tiramisu recipe',
  'what is the james webb space telescope discovering',
  'how to choose running shoes for flat feet',
  'best documentaries about nature and wildlife',
  'how to make cold brew coffee concentrate',
  'interesting facts about honeybees',
  'how fiber optic cables transmit data',
  'easy vegetarian stir fry sauce',
  'history of the olympic games',
  'how to clean cast iron skillet without rust',
  'best podcasts for history lovers',
  'how submarines dive and surface',
  'beginner chess opening principles',
  'how to grow herbs on a kitchen windowsill',
  'famous impressionist painters and works',
  'how air fryers cook food faster',
  'simple stretches for desk workers',
  'how volcanoes create new islands',
  'best way to store fresh avocados',
  'history of printing press invention',
  'how gps satellites calculate location',
  'easy homemade banana bread recipe',
  'largest freshwater lakes in the world',
  'how to tie a bowline knot',
  'difference between baking soda and baking powder',
  'how migratory birds navigate long distances',
  'beginner woodworking projects for the garage',
  'how to remove coffee stains from fabric',
  'most scenic train rides in the world',
  'how wind turbines generate electricity',
  'easy sheet pan chicken dinner',
  'history of ancient egyptian pyramids',
  'how to calibrate a computer monitor',
  'best houseplants for low light rooms',
  'how chocolate is made from cacao beans',
  'beginner guide to composting at home',
  'how earthquakes are measured on richter scale',
  'classic greek salad dressing recipe',
  'famous lighthouses along the atlantic coast',
  'how to tune an acoustic guitar by ear',
  'benefits of walking thirty minutes a day',
  'how glaciers shape mountain valleys',
  'easy lentil soup slow cooker recipe',
  'history of commercial aviation',
  'how heat pumps warm houses in cold climates',
  'best camera settings for sunset photography',
  'how to fold a fitted sheet neatly',
  'interesting facts about octopuses',
  'how barometers predict weather changes',
  'homemade pesto sauce with fresh basil',
  'top architectural landmarks in japan',
  'how to maintain a bicycle chain',
  'beginner guide to personal budgeting',
  'how tides are affected by the moon',
  'easy roasted garlic mashed potatoes',
  'history of the renaissance period',
  'how microwave ovens heat food evenly',
  'best stretches before a morning run',
  'how paper is recycled step by step',
  'homemade blueberry muffins recipe',
  'deep space probes currently operating',
  'how to brew loose leaf oolong tea',
  'famous botanical gardens around the world',
  'how smart thermostats save energy',
];

const QUERY_SUFFIXES = ['overview', 'guide', 'explained', 'facts', 'tips', 'history'];

/**
 * Decode basic XML/HTML entities found in RSS feeds.
 */
function decodeHtmlEntities(text) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

/**
 * Normalize a keyword for deduplication lookups.
 */
function normalizeKeyword(query) {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Clean a raw API title into a natural search string.
 */
function cleanQuery(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = decodeHtmlEntities(raw)
    .replace(/\s*\([^)]*\)\s*$/g, '') // Remove Wikipedia disambiguation suffixes like "(film)"
    .replace(/["<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 3 || cleaned.length > 90) return '';
  return cleaned;
}

/**
 * Fisher-Yates shuffle returning a new array.
 */
function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Fetch a URL with a timeout and a polite User-Agent header.
 */
async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'BingRewardsAutomator/1.0 (Local Personal Tool)',
        Accept: 'application/json, application/xml, text/xml, */*',
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch trending search terms from Google Trends RSS feed for the configured region.
 */
async function fetchGoogleTrendsKeywords() {
  try {
    const xml = await fetchWithTimeout(getGoogleTrendsRssUrl(config.trendsGeo));
    const results = [];
    const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);

    for (const match of itemMatches) {
      const itemBlock = match[1];
      const titleMatch = itemBlock.match(/<title>([\s\S]*?)<\/title>/i);
      if (titleMatch) {
        const query = cleanQuery(titleMatch[1]);
        if (query) results.push(query);
      }
    }

    return results;
  } catch (err) {
    log(`Google Trends RSS unavailable (${err.message}); falling back to curated topics.`);
    return [];
  }
}

/**
 * Load user-provided meaningful keywords from ./data/custom_keywords.txt
 * (one query per line; blank lines and lines starting with # are ignored).
 */
export async function loadCustomKeywords() {
  try {
    const content = await fs.readFile(PATHS.customKeywordsFile, 'utf8');
    const lines = content.split(/\r?\n/);
    const keywords = [];

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const cleaned = cleanQuery(trimmed);
      if (cleaned) keywords.push(cleaned);
    }

    return keywords;
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log(`Warning: Could not read custom_keywords.txt (${err.message}).`);
    }
    return [];
  }
}

/**
 * Load used keywords from ./data/used_keywords.json and prune entries older than 30 days.
 * Returns a plain object mapping normalized query -> ISO timestamp string.
 */
export async function loadUsedKeywords() {
  await fs.mkdir(PATHS.dataDir, { recursive: true });

  let rawMap = {};
  try {
    const content = await fs.readFile(PATHS.usedKeywordsFile, 'utf8');
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      rawMap = parsed;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log(`Warning: Could not parse used_keywords.json (${err.message}); starting fresh.`);
    }
    rawMap = {};
  }

  const cutoffMs = Date.now() - config.keywordRetentionDays * MS_PER_DAY;
  const pruned = {};
  let prunedCount = 0;

  for (const [key, isoDate] of Object.entries(rawMap)) {
    const timestamp = Date.parse(isoDate);
    if (!Number.isNaN(timestamp) && timestamp >= cutoffMs) {
      pruned[key] = isoDate;
    } else {
      prunedCount += 1;
    }
  }

  if (prunedCount > 0) {
    log(`Pruned ${prunedCount} keyword(s) older than ${config.keywordRetentionDays} days.`);
    await saveUsedKeywords(pruned);
  }

  return pruned;
}

/**
 * Persist the used keywords map to ./data/used_keywords.json.
 */
export async function saveUsedKeywords(usedMap) {
  await fs.mkdir(PATHS.dataDir, { recursive: true });
  await fs.writeFile(PATHS.usedKeywordsFile, JSON.stringify(usedMap, null, 2), 'utf8');
}

/**
 * Record a single keyword as used right away so progress survives interruptions.
 */
export async function markKeywordUsed(usedMap, query) {
  const normalized = normalizeKeyword(query);
  usedMap[normalized] = new Date().toISOString();
  await saveUsedKeywords(usedMap);
}

/**
 * Gather `count` unique, meaningful search queries according to KEYWORD_MODE:
 * - 'hybrid' (default): ./data/custom_keywords.txt first -> Google Trends -> curated topics
 * - 'custom-only': strictly ./data/custom_keywords.txt (recycles oldest if exhausted)
 * - 'auto': Google Trends -> curated topics
 */
export async function getKeywords(count, usedMap) {
  if (count <= 0) return [];

  const selected = [];
  const seen = new Set(Object.keys(usedMap));
  const selectedNorms = new Set();

  const addCandidates = (candidates) => {
    let added = 0;
    for (const candidate of shuffle(candidates)) {
      if (selected.length >= count) break;
      const norm = normalizeKeyword(candidate);
      if (!norm || seen.has(norm) || selectedNorms.has(norm)) continue;
      seen.add(norm);
      selectedNorms.add(norm);
      selected.push(candidate);
      added += 1;
    }
    return added;
  };

  log(`Fetching ${count} search keyword(s) (mode: ${config.keywordMode})...`);

  // 1. Prioritize user-supplied custom keywords in 'hybrid' and 'custom-only' modes
  if (config.keywordMode === 'hybrid' || config.keywordMode === 'custom-only') {
    const customKeywords = await loadCustomKeywords();
    const addedCustom = addCandidates(customKeywords);
    if (addedCustom > 0) {
      log(`Loaded ${addedCustom} unused keyword(s) from data/custom_keywords.txt.`);
    }

    if (config.keywordMode === 'custom-only') {
      if (customKeywords.length === 0) {
        throw new Error(
          `KEYWORD_MODE is "custom-only", but no keywords were found in ${PATHS.customKeywordsFile}.`
        );
      }

      // If more keywords are needed than unused custom ones, recycle the oldest-used custom entries
      if (selected.length < count) {
        const recyclable = [...customKeywords].sort((a, b) => {
          const tsA = Date.parse(usedMap[normalizeKeyword(a)] || '') || 0;
          const tsB = Date.parse(usedMap[normalizeKeyword(b)] || '') || 0;
          return tsA - tsB;
        });

        let recycled = 0;
        for (const candidate of recyclable) {
          if (selected.length >= count) break;
          const norm = normalizeKeyword(candidate);
          if (!norm || selectedNorms.has(norm)) continue;
          selectedNorms.add(norm);
          selected.push(candidate);
          recycled += 1;
        }
        if (recycled > 0) {
          log(`Recycled ${recycled} oldest-used keyword(s) from data/custom_keywords.txt.`);
        }
      }

      return selected;
    }
  }

  // 2. Fetch real-time human trending searches from Google Trends RSS
  if (selected.length < count) {
    const trendsTerms = await fetchGoogleTrendsKeywords();
    const addedTrends = addCandidates(trendsTerms);
    if (addedTrends > 0) {
      log(`Loaded ${addedTrends} trending keyword(s) from Google Trends (${config.trendsGeo}).`);
    }
  }

  // 3. Fill remaining searches from curated meaningful everyday topics
  if (selected.length < count) {
    const needed = count - selected.length;
    log(`Supplementing ${needed} keyword(s) from curated meaningful topic list.`);
    addCandidates(FALLBACK_TOPICS);
  }

  // 4. Final safeguard: combine curated topics with natural suffixes if offline for >30 days
  if (selected.length < count) {
    const variations = [];
    for (const topic of shuffle(FALLBACK_TOPICS)) {
      for (const suffix of shuffle(QUERY_SUFFIXES)) {
        variations.push(`${topic} ${suffix}`);
      }
    }
    addCandidates(variations);
  }

  return selected;
}
