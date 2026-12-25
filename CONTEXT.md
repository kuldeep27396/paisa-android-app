# Paisa — context for whoever works on this code next

Read this first, then `AGENTS.md` (the short list of code rules), then `roadmap.md` (what is open).
Longer references are in `docs/`: `product.md` (every screen and feature, and how far each was checked),
`api-contract.md` (what the app expects from the FastAPI server), `android-app-links.md` (the invite-link file that still needs a fingerprint).
The Google Play pack is in `play-store/`: the guide, the listing text, the answers to every store form, and the icon, banner and screenshots.

## 1. What this is

Paisa is an Android phone app for India to record spending and split bills with friends. Its point is
speaking an expense: the person says what they paid, what for and who shares it, the draft fills in on
screen, they fix anything wrong and save.

- The store name is **Paisa**. Never use the word "Splitwise" anywhere: app, package id, listing, code comments shown to users.
- Android only for the first release. No home-screen widgets.
- No analytics, ads, attribution tools or SMS reading.

## 2. What is in the repository

| Path | What it is |
| --- | --- |
| `apps/android/` | The phone app: Expo SDK 58, Expo Router, NativeWind 4, TypeScript. Almost all work happens here. |
| `apps/android/app/` | Screens (file-based routes). `(tabs)/` holds Home, Groups, Friends, Settings and the dock. |
| `apps/android/components/ui/` | Base controls: `Text`, `Input`, `Button`, `PopButton`, `SlideToConfirm`, `Toast`. |
| `apps/android/components/paisa/` | The app's own parts: `kit.tsx` (rows, sheets, pills, section titles), `UpiSheet`, `CardSavings`, … |
| `apps/android/lib/paisa/` | **All rules, as pure TypeScript with no React Native imports**, with tests. Money, splits, balances, voice reading, cards, backup, sync, i18n. |
| `apps/android/lib/device/` | Everything that needs the phone (microphone, lock, files, UPI apps, AI model, Drive). Loaded only when present. |
| `apps/android/services/` | The single typed layer for the FastAPI server: `api.ts` (real), `mock.ts` (stand-in), `types.ts`, `config.ts`. |
| `apps/backend/` | The FastAPI server (Python): accounts, two-way sync, friends, invites, bill reading with a local model. Built to `docs/api-contract.md`; start with `apps/backend/README.md`. |
| `src/` | A small TanStack Start website with public pages only: `/` (product homepage), `/privacy-policy`, `/terms`, `/delete-account`, `/invite/$token`, `/reset-password/$token`, `/verify-email/$token`. |
| `roadmap.md` | Open work and what is waiting on the owner. Keep it current. |

## 3. Running and checking

```sh
# phone app
cd apps/android
bun install
bun run dev          # in the browser (a web approximation, not a phone build)
bun run start        # Metro, for a development build on a device
bun test             # the rule tests (255 at the time of writing); must stay green
bun run lint
bun run typecheck

# website (repo root)
bun install
bun run dev

# server
cd apps/backend
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
pytest               # 51 tests at the time of writing; must stay green
uvicorn app.main:app --reload
```

This is one repository with three parts that are built separately: the website at the root (deployed on Vercel as `paisa-web`, live at https://paisa-pals.vercel.app), the phone app in `apps/android/`, and the server in `apps/backend/` (deployed on Vercel as `paisa-server`, live at https://paisa-server.vercel.app). They share no code; the contract between them is `docs/api-contract.md`. Section 8 says how each is deployed.

- Add Expo or React Native packages with `bunx expo install <pkg>` inside `apps/android/`, never a bare `bun add`.
- The app uses native modules (speech recognition, local authentication, `llama.rn`, secure store), so it needs a development build on a device; Expo Go will not run all of it.
- A correct render in the browser does not prove the phone works. As of this file, the microphone, camera, app lock, file saving, UPI hand-off, reminders and the AI model have **not** been tried on a real Android phone.

Settings read from the environment (none are secret):

| Variable | Used by | Meaning |
| --- | --- | --- |
| `EXPO_PUBLIC_API_BASE_URL` | phone | FastAPI server address. Wins over `SERVER_ADDRESS` in `apps/android/services/config.ts`, the usual place to set it (today the Vercel server). Both empty → the app runs on stand-in data; `EXPO_PUBLIC_USE_MOCK_API=true` gets that even with an address set. |
| `EXPO_PUBLIC_USE_MOCK_API` | phone | `true` forces stand-in data. |
| `EXPO_PUBLIC_INVITE_BASE_URL` | phone | Website address used in invite links. |
| `VITE_API_BASE_URL`, `VITE_USE_MOCK_API` | website | Same, for the website; the usual place is `SERVER_ADDRESS` in `src/lib/site.ts`. |

The Google sign-in Client ID goes in `apps/android/lib/paisa/drive/config.ts`; while it is empty the Drive backup and Google sign-in stay switched off.

## 4. How the app is put together

- **The saved book on the phone is the source of truth.** Screens read it through `useDb()` and change it with `act()` from `apps/android/lib/paisa/store.ts`, calling pure functions in `services.ts`, `extras.ts` and the folders beside them. The app works offline and before sign-in.
- **The server comes second.** `apps/android/lib/sync.ts` sends changes afterwards and pulls what changed on the server (`GET /api/v1/sync/pull`) after sign-in, on opening, on coming to the foreground and on pull-to-refresh. A pulled record never overwrites one with an unsent change on the phone (`apps/android/lib/paisa/sync/pull.ts`). An expired access token is renewed once, silently, with the refresh token (`sync/authRetry.ts`). Screens never call `fetch`; they call `api.*` from `apps/android/services/api.ts`. With no server address, `mock.ts` answers instead, so every screen keeps working.
- **Rules are pure functions with tests.** A new rule about what the app allows, charges or computes goes in `apps/android/lib/paisa/` with a `*.test.ts` beside it (`bun:test`). Screens hold no sums.
- **Phone features are optional at runtime.** Load a native module only through `apps/android/lib/device/`, and show an "unavailable" state that names the reason when it is missing.
- **Wording** is written in plain English in the screens; `Text`, `Input` and toasts translate it through `apps/android/lib/paisa/i18n/`. Pass `raw` to `Text` for anything the person typed (names, notes, card names).
- **The privacy policy exists twice** (`apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts`). Change both together, and whenever what the app collects or sends changes.

## 5. Rules of the product (do not break these)

Money
- Money is always whole paise. At most two decimals are accepted; an amount must be more than zero.
- Rupees are shown the Indian way: ₹1,23,456.50.
- Four split types: equal, exact (must add up), percent (must add to 100 within 0.05), shares. Leftover paise go by largest remainder; shares always add up to the total.
- Balances are never stored; they are worked out from expenses and payments, and everyone's positions add to zero.
- "My spending" means my share, not what I paid up front.
- Budgets: fine under 80%, warning from 80%, over from 100%.

Voice and AI
- Speech is turned into words on the phone and read by rules in `apps/android/lib/paisa/voice/spoken.ts`. No audio goes to a server.
- "Between Rohan and Priya" means just those two; I am included only when I say "me" or "us", or when one other person is named.
- A name not in the book, or not in the chosen group, blocks saving until fixed.
- Nothing drafted by voice, a photo or AI is saved without the person confirming it.
- The AI never computes a number and never overrides an amount found by the rules. The on-device model (the small Qwen3 0.6B, chosen by the owner) may only fill gaps.
- AI keys never go in the app.

UPI
- A UPI ID is optional on every person. Paisa cannot see whether a payment went through, so a payment is recorded only when the person confirms it by hand, with Undo. Never mark one settled automatically.

Credit cards
- Only a card's name and reward rates are kept. Never ask for or store a card number, expiry, CVV or PIN.
- Every figure from card rates is shown with the estimate note (`CARD_NOTE`). Rent is left out; the whole bill I paid counts.
- The built-in rates in `cards/catalog.ts` are unverified estimates.

Accounts and privacy
- No open directory of users: friends are found only by invite link/QR or an exact @username, email or phone. A lookup or a pending request never carries a UPI ID (`LookupUser`); a UPI ID comes only with an accepted friend or someone in a shared group.
- The Google Drive backup goes straight from the phone to the person's own Drive, always passphrase-locked, never through the server.
- Deleting something offers Undo for 6 seconds rather than asking "Are you sure?"; confirm only what cannot be undone.

## 6. UI and UX standards

Follow what the existing screens do; build new screens from `components/paisa/kit.tsx` and `components/ui/` rather than new one-off controls.

Look
- Dark "ledger" look, kept in **both dark and light**. Dark is the reference; light is the same design turned over. Every screen must read correctly in both.
- Dark: canvas `#0A0A0C`, card `#141417`, raised `#1C1C21`, text `#FFFFFF` / `#8E8E98`. Light: paper `#F4F4F1`, white cards, black main button.
- Color carries meaning only: green `#00D09C` = owed to you / confirmed; red `#FF5C5C` = you owe / cannot be undone; gold `#E5C07B` = voice and anything AI drafted. No bright gradients, no color per person.
- Never write a hex color in a screen. Use the semantic classes (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-gold`, …) or `useThemeColors()` / `useTone()`. Colors are defined in `apps/android/global.css` and `apps/android/lib/theme.ts`.

Type
- Plus Jakarta Sans for words. JetBrains Mono with fixed-width digits for every rupee figure, UPI ID, payment reference and time: pass `mono` to `Text`.
- Section and card labels are tiny capitals (`SectionTitle`, `Kicker`, `Field`).
- Sizes used: 13, 15, 17, 22, 28, 34.

Spacing and shape
- Spacing steps only: `inline` 4, `stack` 8, `item` 12, `inset` 16, `margin` 20, `group` 32, `pause` 48 (`gap-item`, `px-margin`, …).
- Corners: `rounded-control` 8, `rounded-card` 12, `rounded-hero` 20.
- Everything tappable is at least 44×44 px, written in pixels (`min-h-[44px]`), not rem utilities.

Controls
- The main action is the tactile `Button` / `PopButton` at the bottom of the screen, within thumb reach.
- `SlideToConfirm` for marking a UPI payment and saving an AI draft.
- Short tasks open in a `Sheet` from the bottom.
- Lists that grow use `FlatList`; rows are plain lines on the ground with a hairline, not boxed cards.
- People are plain initials tiles (`Avatar`). Status is a small `Pill`.
- Loading shows a shimmer in the shape of the content (`components/paisa/remote.tsx`), never a full-screen spinner. A failure says what failed in plain words with Retry.
- The bottom dock is drawn by the app: Home, Groups, Friends, Settings, with the microphone raised in the middle in a gold ring. No badges on it.

Words
- Plain English by default; no Hindi or Hinglish words on English screens ("Home", not "Khata"). Hindi appears only when chosen in Settings. Typed or spoken Hinglish is still understood.
- Say what something does for the person; keep technical words out of the app.

## 7. Where things stand

See `docs/product.md` for the full list with status, and `roadmap.md` for open work. In short: the app runs
end to end on stand-in data; the FastAPI server in `apps/backend/` passes its own tests and is hosted on Vercel; on 24 Dec a browser copy of the app was tried against the server and sign-up, expense sync, a friend request and a second phone receiving it all worked; Google sign-in and the Drive backup wait
for a Client ID; the Hindi wording exists for every screen but has not been read by a Hindi speaker; nothing has been tried on a real phone yet.

Since then (24 Dec, later): sign-in lock (8 wrong passwords → 15 minutes), a Forgot-password flow (needs an email service on the server before real mails go out), email verification, an hourly limit on photo reads and card suggestions. The website and the server are live on Vercel, so `/privacy-policy`, `/terms` and `/delete-account` answer again. All suites re-verified: `apps/android` 257 bun tests, `apps/backend` 78 pytest, website 1 vitest.

On 25 Dec 2026 the Play beta readiness plan's code work landed (see `docs/superpowers/plans/2026-12-25-play-beta-readiness.md` and `docs/beta-test-results.md`), followed by the 9-task Play beta hardening pass (`d2f8b3f..66db6c0`), backend security hardening (`fd497e7`), and the launch-readiness implementation pass (`4cf5409..HEAD`): `universal.apk` Play validation fix, function-scoped DB commits before `2xx` responses with isolated counters, aligned `10_000_000_000_000` minor-unit cap and `BIGINT` amounts (migration `0009`), preserved historical currencies, owner-scoped Drive backup isolation (`drive/owner.ts`), disabled-by-default managed encrypted backup API/client (`BACKUP_STORAGE_PROVIDER=none`, migration `0010`), bundled referenced groups on pull pages with per-record merge outcomes, non-blocking per-record-version push queue with backoff, idempotency payload hashing, UTC timestamps and server revisions (`0011`), reference dinner ledger & deterministic multi-device sync tests, model pref recovery gating, temp receipt cleanup, duplicate delete card fix & Hindi session-open error strings, Pydantic sync schemas, OpenAPI drift check (`packages/api-contract/openapi.json`), split `app/sync/` package, `Decimal`/Pydantic AI parsing with semantic guards and bounded non-blocking inference, local credit card bill review with backup exclusion & opt-in private `card_bill_reviews` sync (`0012`), `/ready` probe, `python -m app.ops cleanup` CLI, concurrency test, shareable public homepage at `/`, product-first `README.md`, and community/dev/self-hosting/releasing docs. Note: direct Google sign-in was removed; Clerk sign-in (`development` keys configured, `production` still pending a custom domain) requires `CLERK_JWKS_URL` + `CLERK_SECRET_KEY` on the server and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` at build time. Legacy `provider: "google"` rows remain readable. Still open: real-phone verification, Play Console upload + SHA-256 App Links fingerprint, Clerk production domain, verified SMTP domain, owner approval for repository visibility/license, paid commercial hosting, managed Blob backup enablement, and native PDF reader bundling.

This moved to a monorepo layout on 24 Dec 2026: the phone app is `apps/android/` (was `expo/`), the server `apps/backend/` (was `backend/`), and the website stays at the root (`src/`). The same day the project left Lovable: its build plugin is replaced by a plain `vite.config.ts`, and its name is gone from the app's files. New work starts from this layout; the three parts still share no code — `docs/api-contract.md` is the contract.

## 8. Where things are hosted
The project left Lovable on 24 Dec 2026. Everything is deployed by Vercel from this repository, on the team "Kuldeep Pal's projects": both projects are connected to the GitHub repository `kuldeep27396/paisa-android-app`, so every push to `main` builds and deploys both. `vercel deploy --prod -p <project>` from the repository root still deploys one by hand.

- **Website**: Vercel project `paisa-web`, built from the repository root by Vite and Nitro (preset `vercel`), live at https://paisa-pals.vercel.app. `vercel deploy --prod -p paisa-web` from the repository root deploys it.
- **Server**: Vercel project `paisa-server` with `apps/backend` as its root directory, the FastAPI framework, entry point `app.main:app` and a build step that runs `alembic upgrade head` (both in `apps/backend/pyproject.toml`), live at https://paisa-server.vercel.app. `vercel deploy --prod -p paisa-server` from the repository root deploys it. Its settings are environment variables on that project (`JWT_SECRET`, `ENVIRONMENT`, `CORS_ORIGINS`, `WEBSITE_URL`), and its database is a PostgreSQL from Vercel's marketplace (Neon, `paisa-db`, Singapore) linked to the production environment. Preview deployments have no database.
- **Android app**: the "Android APK" workflow (`.github/workflows/android-apk.yml`) builds a release APK on GitHub on request and on every push under `apps/android/`; the run keeps it as the `paisa-apk` artifact (about an hour, signed with Expo's debug key, so for phones and not for Play). The Play bundle workflow (`.github/workflows/android-play.yml`) builds the signed `.aab` on GitHub and refuses to run until the upload-key secrets are set (`docs/beta-operations.md`). The app is built against the server address in `apps/android/services/config.ts`.
