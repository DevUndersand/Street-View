# Street View

Street View is a browser-based, character-driven visual novel RPG. It runs a city, character library, calendar, phone/messaging apps, dynamic scenes, and an LLM-backed story engine through any OpenAI-compatible provider.

Built with Vite, React, TypeScript, Zustand, and Vitest.

## Getting started

Requires Node.js 18+ (Node 20 recommended).

```bash
cd app
npm install
npm run dev
```

Then open `http://127.0.0.1:5173/` and connect a provider in **Settings → Engine**.

## Scripts

Run these from `app/`:

- `npm run dev` — start the local Vite dev server (also serves local data/save folders via the Vite plugins)
- `npm run build` — typecheck and build to `app/dist/`
- `npm run preview` — preview the production build
- `npm run typecheck` — TypeScript check
- `npm run lint` — ESLint
- `npm run test` / `npx vitest run` — run the Vitest suite
- `npx prettier --check "config/*.json" "src/**/*.{ts,tsx}" "*.{ts,json}"` — formatting check

## Project layout

```
app/
  config/        prompts, settings, templates, apartment, tone/pace config
  public/        static assets (favicon)
  src/           React app, engines, scene pipeline, repositories, stores, tests
  vite-plugin-*.ts  local file APIs for characters, city/places, saves & debug log
  index.html
  package.json
  package-lock.json
```

## Local data & saves

These are intentionally not committed:

- `app/Data/` — local city, place, and character library data (including imported character cards/images)
- `app/Saves/` — one folder per save (`save.json` + `slots.json`)
- `app/debug.json` — rolling LLM request debug log

When you run the app locally, the dev server creates and serves these folders automatically. On static hosting without the local file endpoints, the app falls back to browser-local storage.

Provider API keys are entered in the app's Settings UI and stay in browser storage; do not commit `.env` files or keys.

## Configuration

- Prompts: `app/config/prompts.json`
- Default settings: `app/config/settings.json`
- Markup templates: `app/config/templates.json`
- Starting apartment: `app/config/apartment.json`
- Tone/pace: `app/config/tonePace.json`

## License

MIT — see [LICENSE](LICENSE).
