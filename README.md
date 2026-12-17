# Bing Rewards Automator

A local Node.js (ESM) automation tool using Playwright (Chromium) to perform natural Bing searches for Microsoft Rewards on Windows without needing Microsoft Edge open.

## Features

- **Single-Session Reuse:** Persists your Microsoft login in `./user_data`. Runs Desktop searches first, cleanly closes the context, then reopens the same session with a Mobile Android User-Agent, mobile viewport, and touch emulation.
- **Natural Keyword Sourcing:** Prioritizes your own keywords in `./data/custom_keywords.txt`, then pulls real-time trending searches from Google Trends RSS and a curated list of meaningful everyday topics, with 30-day deduplication (`./data/used_keywords.json`).
- **Human-like Behavior:** Types into Bing's search box (`#sb_form_q`) with randomized keystroke delays (50–150ms), scrolls search results, occasionally visits a non-ad organic result, and supports randomized intervals plus optional cooldown batching.
- **Session Verification:** Checks that your Microsoft account is still signed in before searching and exits with a non-zero code if re-login is needed.

## Project Structure

```text
bing-rewards-automator/
├── src/
│   ├── config.js       # Environment config, browser profiles, CLI parser, logging
│   ├── keywords.js     # Google Trends + Wikipedia fetcher, fallback list, 30-day history
│   ├── browser.js      # Persistent Chromium context, anti-detection, session check
│   ├── search.js       # Human-like typing, scrolling, organic clicks, batching
│   └── index.js        # CLI entry point (login & automated search orchestration)
├── run-hidden.ps1      # Background PowerShell launcher for Windows Task Scheduler
├── .env.example        # Sample configuration
└── package.json
```

## Installation

1. **Prerequisites:** [Node.js](https://nodejs.org/) v18 or newer.
2. **Install dependencies and Playwright Chromium:**

   ```powershell
   npm install
   npx playwright install chromium
   ```

3. **Create your `.env` file:**

   ```powershell
   Copy-Item .env.example .env
   ```

   Adjust the values in `.env` as desired:

   | Variable | Default (`.env.example`) | Description |
   | --- | --- | --- |
   | `PC_SEARCH_COUNT` | `32` | Number of desktop searches per run |
   | `MOBILE_SEARCH_COUNT` | `22` | Number of mobile searches per run |
   | `MIN_DELAY_SEC` | `180` | Minimum wait (seconds) between searches (code default: `25`) |
   | `MAX_DELAY_SEC` | `420` | Maximum wait (seconds) between searches (code default: `50`) |
   | `BATCH_SIZE` | `0` | Optional cooldown batch size (e.g. `4` searches per batch; `0` disables) |
   | `BATCH_PAUSE_MIN` | `0` | Minutes to pause after each batch (e.g. `15`; `0` disables) |
   | `KEYWORD_MODE` | `hybrid` | `hybrid` (custom file → Trends → curated), `custom-only` (only `custom_keywords.txt`), or `auto` |
   | `TRENDS_GEO` | `US` | Google Trends region code (e.g. `US`, `VN`, `GB`) |

## First-Time Login

Run the interactive login command once to sign into your Microsoft account (including 2FA):

```powershell
npm run login
```

1. A visible Chromium window will open `https://www.bing.com`.
2. Sign in to your Microsoft account and verify your name/Rewards icon appears in the top-right corner.
3. Return to the terminal and press **Enter** to close the browser and save the session to `./user_data`.

## Running Manually

```powershell
# Full headless run (Desktop + Mobile)
npm run start

# Desktop searches only
npm run start -- --pc-only

# Mobile searches only
npm run start -- --mobile-only

# Visible browser window for debugging
npm run start -- --headed
```

## Windows Task Scheduler Setup (Hidden Daily Run)

Follow these steps to run the tool automatically every day in the background:

1. Press **Win + R**, type `taskschd.msc`, and press **Enter** to open **Task Scheduler**.
2. In the right-hand **Actions** pane, click **Create Task...** (use *Create Task*, not *Create Basic Task*, so all settings are accessible).
3. **General tab:**
   - **Name:** `Bing Rewards Automator`
   - Select **Run whether user is logged on or not** (recommended so no PowerShell window ever flashes on screen; Windows will prompt for your account password when saving) — *or* select **Run only when user is logged on** and check **Hidden**.
   - Check **Hidden**.
4. **Triggers tab:**
   - Click **New...** → Choose **Daily**, set your preferred start time (e.g., `08:00:00 AM`), recur every `1` day.
   - Under **Advanced settings**, check **Repeat task every:** `30 minutes` (or `1 hour`) **for a duration of:** `1 day`, then click **OK**.
   - *(Recommended for auto-resume after Shutdown/Restart)* Click **New...** again → Choose **At log on**, check **Delay task for:** `1 minute`, and click **OK**.
   - *(Optional for instant wake-from-Sleep resume)* Click **New...** → Choose **On an event** → **Log:** `System`, **Source:** `Power-Troubleshooter`, **Event ID:** `1`, check **Delay task for:** `1 minute`, and click **OK**.
   - *Note:* Daily progress is checkpointed in `./data/daily_progress.json`. If today's quota is already finished, extra triggers exit in <1 second without launching Chromium; if interrupted by sleep or shutdown, they automatically resume from the exact remaining PC/Mobile searches.
5. **Actions tab:**
   - Click **New...**
   - **Action:** `Start a program`
   - **Program/script:** `powershell.exe`
   - **Add arguments (optional):**
     ```text
     -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "D:\bing-rewards-automator\run-hidden.ps1"
     ```
     *(Replace the path above if you move the project folder.)*
   - **Start in (optional):**
     ```text
     D:\bing-rewards-automator
     ```
   - Click **OK**.
6. **Conditions tab:**
   - Uncheck **Start the task only if the computer is on AC power** if you use a laptop.
   - Check **Start only if the following network connection is available** → **Any connection**.
7. **Settings tab:**
   - Check **Allow task to be run on demand**.
   - Check **Run task as soon as possible after a scheduled start is missed** (ensures the task runs automatically when you turn your PC on later in the day).
   - Set **If the task is already running, then the following rule applies:** to **Do not start a new instance**.
   - Click **OK** to save.

### Checking Logs

Each scheduled run appends timestamped output to `./logs/run-YYYY-MM-DD.log` (logs older than 14 days are automatically pruned). If your session expires, the log will report an authentication error with exit code `1`—simply run `npm run login` again to refresh `./user_data`.
