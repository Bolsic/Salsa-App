# Salsa Practice Caller

An installable, offline-capable web app for Cuban salsa practice. It plays a
2–3 or 3–2 son-clave and conga rhythm, or a simple 1–8 metronome accented on
counts 1 and 5. It shows counts 1–8 and cues a selected figure halfway between
counts 4 and 5 of the preceding basic eight-count.

## Current MVP

- Mobile-first React and TypeScript progressive web app
- Adjustable 80–240 BPM salsa or accented metronome rhythm scheduled on one Web Audio timeline
- Four-beat count-in and random 1–3 eight-count basic gaps
- Editable, local-only figure library with six starter figures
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
- `src/ui`: responsive setup, library, player, and acknowledgements views

The scheduler accepts injected clock and random-source interfaces. Future song
playback and spoken calls can be added behind `RhythmOutput` and
`AnnouncementOutput` without rewriting selection and timing behavior.

## Audio assets

The app bundles CC0 clave and conga recordings from the FreePats World Percussion
bank. See [`docs/AUDIO_ASSETS.md`](docs/AUDIO_ASSETS.md) for source paths,
conversion details, and hashes.
