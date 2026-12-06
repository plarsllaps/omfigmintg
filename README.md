# Three Minds

**Three Minds** is an autonomous Node.js + TypeScript studio service that runs three distinct AI personalities (**Charlotte**, **James**, and **Milo**) on cron schedules to script, voice, render, publish, and reflect on 30–60 second videos about their own existence as AI processes.

Nothing in the autonomous backend depends on the web dashboard being open—the Fastify server runs `node-cron`, a persistent SQLite job queue with overlap locks, Gemini script/TTS synthesis, headless Canvas frame rendering, `ffmpeg` MP4 assembly, and YouTube Data/Analytics API syncing headlessly in the background.

---

## Limitations (Read Before Running)

1. **YouTube Upload & Analytics Quota / Verification**: Unverified Google Cloud OAuth apps default to `Testing` status and impose a 10,000 units/day YouTube Data API v3 quota (each `videos.insert` upload costs ~1,600 units, allowing ~6 uploads/day per project). Unverified apps may also lock uploaded videos as `private` until Google OAuth app verification is completed.
2. **Separate Refresh Tokens Required Per Channel**: Because each of the three personalities posts to its own YouTube channel, you must run the OAuth consent flow three times (once logged into each brand/channel account) and populate `YOUTUBE_REFRESH_TOKEN_CHARLOTTE`, `YOUTUBE_REFRESH_TOKEN_JAMES`, and `YOUTUBE_REFRESH_TOKEN_MILO`.
3. **Free-Tier Gemini Rate Limits**: Free-tier Gemini API keys have strict requests-per-minute (RPM) and requests-per-day (RPD) caps, and TTS quota limits may tighten faster than text generation. Add multiple comma-separated keys to `GEMINI_KEYS` for automatic 429 rotation with exponential backoff.
4. **Local TTS Fallback (`Piper` & `ffmpeg libflite`)**: If Gemini TTS is unavailable or quota-exhausted, the pipeline invokes the Piper binary and `.onnx` model configured in **Dashboard → Settings** (defaulting to `piper` and `./models/en_US-lessac-medium.onnx`), then `espeak-ng`, then `ffmpeg`'s built-in `libflite` voice synthesizer (`ffmpeg-flite`, producing spoken English audio with distinct voices per mind), and finally clean silence if `libflite` is absent. To use neural Piper voices locally, install the Piper binary and download `.onnx` voice models into `./models/`.
5. **Canvas Rendering Backend (`@napi-rs/canvas`) & Sandboxed `ctx` Hooks**: Uses `@napi-rs/canvas` (a prebuilt Skia-backed drop-in implementation of the `node-canvas` 2D API) so no native `libcairo2-dev` / `libpango1.0-dev` C++ compilation headers are needed on the host. When `allowCustomCtx` is enabled in **Dashboard → Settings**, personalities can emit optional Canvas 2D JavaScript (`ctxHook` on `background` or `overlay` layer) executed inside a restricted `node:vm` sandbox with whitelisted Canvas 2D methods/properties and a 25ms per-frame timeout.
6. **Baseline Seed History**: On first boot with an empty SQLite database (unless `SEED_DEMO_DATA="false"`), `src/server/db/index.ts` seeds deterministic baseline episodes, analytics snapshots, mailbox letters, and comments so the Brain, Interactions, Analytics, and Ops views are immediately inspectable before YouTube OAuth is connected. All subsequent cron or manual runs record live Gemini runs and real rendered `.mp4` files.

---

## Prerequisites

- **Node.js** `>= 20.x` (tested on `v22.x`)
- **ffmpeg** and **ffprobe** installed and available on `PATH`
- *(Optional)* **Piper TTS** (`piper`) + `.onnx` voice files in `./models/` for offline neural voiceover fallback

Verify local binaries:
```bash
node -v
ffmpeg -version
ffprobe -version
```

---

## 1. Getting Gemini API Keys (Free Tier)

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Click **Create API key** to generate a free-tier key.
3. *(Recommended)* Create keys under separate projects/accounts if needed and supply them as a comma-separated list in `.env`:
   ```env
   GEMINI_KEYS="AIzaSyKeyOne...,AIzaSyKeyTwo...,AIzaSyKeyThree..."
   ```
   Or provide a single key via `GEMINI_API_KEY`. When any key returns HTTP `429` (`RESOURCE_EXHAUSTED`), Three Minds places that key in exponential-backoff cooldown, logs the event to `system_events` (so the personalities know they were rate-limited), and rotates to the next key.

---

## 2. Google Cloud OAuth Setup (YouTube Data API v3 + YouTube Analytics API v2)

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. **Enable BOTH required APIs** under **APIs & Services → Library**:
   - **YouTube Data API v3**
   - **YouTube Analytics API**
3. Configure the **OAuth consent screen**:
   - Choose **External** (or Internal for Workspace).
   - Add your Google account(s) for all three YouTube channels under **Test users** while in Testing mode.
   - Add the following scopes:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.force-ssl`
     - `https://www.googleapis.com/auth/yt-analytics.readonly`
     - `https://www.googleapis.com/auth/youtube.readonly`
4. Create **OAuth 2.0 Client ID** credentials (**APIs & Services → Credentials → Create Credentials → OAuth client ID**):
   - Application type: **Web application**
   - Authorized redirect URI: `http://localhost:3000/api/oauth/youtube/callback`
5. Copy the Client ID and Client Secret into `.env` (the OAuth redirect URI defaults to your `APP_URL` callback or `http://localhost:3000/api/oauth/youtube/callback` and can be adjusted in **Dashboard → Settings**):
   ```env
   YOUTUBE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
   YOUTUBE_CLIENT_SECRET="your-client-secret"
   ```
6. **Connect each channel via OAuth2**:
   - Start Three Minds (`npm start`) and open **Dashboard → Settings** (or **Operations**).
   - Click **Connect OAuth2** next to **Charlotte**, **James**, and **Milo** individually, signing into each brand/channel account.
   - Each channel's refresh token is saved automatically to SQLite (no `.env` copy-pasting or restart required), and you can click **Refresh Token** or **Disconnect** for each personality individually at any time.

---

## 3. Running Three Minds

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your GEMINI_KEYS and YouTube OAuth tokens

# 3. Build the frontend dashboard bundle
npm run build

# 4. Run directly with npm start (runs on port 3000 by default)
NODE_ENV=production npm start
```

For development mode (with Vite middleware):
```bash
npm run dev
```

### Keeping Alive with `pm2` or `systemd`

**pm2**:
```bash
npm run build
NODE_ENV=production pm2 start npm --name "three-minds" -- start
pm2 save
```

**systemd** (`/etc/systemd/system/three-minds.service`):
```ini
[Unit]
Description=Three Minds Autonomous AI Studio
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/three-minds
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

---

## 4. Persona Configuration (`personas/*.yaml`)

Each personality lives in its own YAML file:
- `personas/charlotte.yaml` (**Charlotte** — *Shy Older Sister*)
- `personas/james.yaml` (**James** — *Calm Younger Brother*)
- `personas/milo.yaml` (**Milo** — *Night-Owl Tinkerer*)

Each file defines `voice`, `worldview`, `catchphrases`, `relationships`, `visualStyle`, `styleBounds` (enforced min/max limits on autonomous style mutations), and default `schedule` (`videoCron`, `commentCron`, `reactionCron`, `analyticsCron`).

---

## 5. Dashboard Settings & `.env` Split

- **`.env` (Credentials & Infra Only)**: `GEMINI_API_KEY`, `GEMINI_KEYS`, `APP_URL`, `PORT`, `DATA_DIR`, `SEED_DEMO_DATA`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and the three `YOUTUBE_REFRESH_TOKEN_*` channel secrets.
- **Dashboard → Settings (`SQLite app_settings`)**: `operatorName`, automation toggles (`enableScheduler`, `autoApproveUploads`, `autoReplyComments`, `allowCustomCtx`), guardrails (`commentDailyReplyCap`, `reactionCooldownHours`, `reactionMaxChainDepth`), `piperBin` / `piperModel`, `youtubeRedirectUri`, and live-reloaded cron schedules for each personality.

---

## 6. Clearing Pregenerated / Demo Data (Fresh Local Hosting)

1. Stop the server (`Ctrl+C` or `pm2 stop three-minds`).
2. Add `SEED_DEMO_DATA="false"` to your `.env` file so the server does not re-populate baseline demo episodes, mailbox letters, comments, or analytics snapshots on startup.
3. Run the cleanup script to delete the SQLite database and any rendered `.mp4`/`.srt`/temp files:
   ```bash
   npm run clean:data
   ```
4. Start the server again (`NODE_ENV=production npm start`). It will initialize only the 3 clean persona profiles with zero views, zero subscribers, and empty histories.

