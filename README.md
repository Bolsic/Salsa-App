# Salsa Practice Caller

An installable, offline-capable web app for Cuban salsa practice. It plays a
2–3 or 3–2 son-clave and conga rhythm, or a simple 1–8 metronome accented on
counts 1 and 5. It shows counts 1–8 and cues a selected figure halfway between
counts 4 and 5 of the preceding basic eight-count.

## Current MVP

- Mobile-first React and TypeScript progressive web app
- Adjustable 80–240 BPM salsa or accented metronome rhythm scheduled on one Web Audio timeline
- Four-beat count-in and random 1–3 eight-count basic gaps
- Separate Rueda and Solo figure libraries, each with editable figures and reusable named presets
- Seeded Solo figures: Echo, Son, and Cumbia, each lasting two eight-counts
- Optional English, Spanish, Serbian Latin, and Serbian Cyrillic spoken figure calls
- Optional email/password accounts for cloud backup and cross-device synchronization
- 5, 10, 15, and 30-minute or open-ended sessions
- Pause on backgrounding, screen lock, or unexpected audio interruption
- Installable from an HTTPS site and usable offline after the first visit

## Development

Install [Node.js](https://nodejs.org/) 24 or newer, then run:

```bash
npm install
npm run dev
```

The development server prints a local URL. Audio begins only after pressing
**Start practice**, as required by mobile browser autoplay rules.

Accounts are optional. With no environment file the app runs in guest mode and
stores everything in IndexedDB. To enable accounts locally, copy `.env.example`
to `.env` and fill in the Supabase project URL and publishable key.

Useful checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Playwright browsers must be installed once before the end-to-end suite:

```bash
npx playwright install chromium webkit
```

On Arch Linux, Playwright's fallback WebKit build may require system-library
versions that are unavailable locally. Use `npm run test:e2e:chromium` for the
local mobile-Chrome pass; GitHub Actions installs the supported Ubuntu
dependencies and runs both Chromium and WebKit.

## Deployment and installation

Pushes to `main` run the test suite and deploy `dist` through GitHub Pages. In
the repository settings, set **Pages > Source** to **GitHub Actions**. The Vite
production build uses `/Salsa-App/` as its base path.

### Account backend

1. Create a Supabase project and run the files in `supabase/migrations` in
   timestamp order in its SQL Editor (or apply them with the Supabase CLI).
   Existing projects must apply `20260804120000_practice_modes.sql` after the
   earlier migrations. Apply `20260804160000_spoken_calls.sql` after it before
   deploying the spoken-calls frontend.
2. Keep email/password authentication and email confirmation enabled. Set the
   Auth Site URL to `https://bolsic.github.io/Salsa-App/` and add that URL plus
   its `?reset-password=1` form to the allowed redirect URLs.
3. Add GitHub repository variables named `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY`. The Pages workflow injects them at build time.

### Azure spoken calls

Spoken calls are synthesized by an Azure Speech resource through the
`synthesize-figure` Supabase Edge Function. Set `AZURE_SPEECH_KEY` and
`AZURE_SPEECH_REGION` as Edge Function secrets, then deploy the function. Never
put either value in frontend environment variables, repository files, logs, or
GitHub Pages variables.

The function permits guests to request only the fixed starter calls. Creating
or changing a call for a custom figure requires a signed-in account, and that
rule is enforced again in the Edge Function. Generated MP3 files are cached in
a private Storage bucket and in IndexedDB on each device. Practice never waits
for a network request at cue time: selected calls are prepared before the Web
Audio timeline begins, and unavailable calls fall back to the two-tone cue.

Cached calls remain usable offline, subject to browser storage eviction. Voice
generation failures do not prevent rhythm or text-based practice.
Calls that are too long to finish before the figure begins at the selected BPM
fall back to the cue instead of overlapping the figure. Server-side generation
uses atomic per-account daily/rate limits plus a shared rate and monthly
character budget. Private server cache entries are pruned after 90 days and
bounded per locale; the device cache is also size- and count-bounded.

The publishable key is designed for browser use; access is enforced by the SQL
row-level-security policies. Never put a Supabase secret or service-role key in
the repository, GitHub variables, or frontend environment files.

Guests retain separate local Rueda and Solo libraries and can use every practice
feature. On first registration, both figure libraries, their mode-specific
presets and active selections, the active practice type, and shared session
settings become the initial account data.
Signed-in users have an isolated per-account offline cache; changes are queued
while offline and synchronized after reconnecting. Signing out returns to the
unchanged guest library.

Android Chrome can show the app's **Install app** action. On iPhone, open the
site in Safari, choose **Share**, then **Add to Home Screen**. The first visit
requires a connection so the service worker can cache the application and its
audio; later sessions work offline.

Screen Wake Lock is requested during active practice. When a browser does not
support it or refuses permission, the player warns the user to disable automatic
screen locking. Bluetooth has device-dependent latency and is not a timing
acceptance target.

## Architecture

- `src/core`: browser-independent models, deterministic scheduler, and timing math
- `src/audio`: Web Audio sample mixer and audio-clock-driven session controller
- `src/data`: versioned IndexedDB persistence through Dexie
- `src/auth`: optional Supabase authentication and offline synchronization
- `src/ui`: responsive setup, account, figure chooser, player, and acknowledgements views

The scheduler accepts injected clock and random-source interfaces. Spoken calls
are decoded before a session and scheduled through `AnnouncementOutput` on the
same Web Audio clock as the rhythm, without changing deterministic figure timing.

## Audio assets

The app bundles CC0 clave and conga recordings from the FreePats World Percussion
bank. See [`docs/AUDIO_ASSETS.md`](docs/AUDIO_ASSETS.md) for source paths,
conversion details, and hashes.
