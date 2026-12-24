<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->
- Start with `CONTEXT.md`: product rules, UI/UX standards, how to run and test. `docs/` holds the product document, the API contract and the store answers; `roadmap.md` holds open work. Keep them current when behaviour changes.
- A rule about what the app allows, charges or computes is a pure function under `apps/android/lib/paisa/` with a `bun:test` test beside it; screens hold no sums (why: the rules are checked without a phone).
- Build screens from `apps/android/components/paisa/kit.tsx` and `apps/android/components/ui/`, with semantic color classes and the spacing and radius steps, in both dark and light; never a hex color in a screen.
- Every call to the user's FastAPI server goes through one typed layer: `apps/android/services/api.ts` in the phone app and `src/services/api.ts` on the website. Screens never call `fetch` themselves (why: one place adds the sign-in token and the idempotency key, and one `USE_MOCK_API` switch keeps every screen working on stand-in data until the server exists).
- The phone's saved book stays the source the screens read; `apps/android/lib/sync.ts` sends changes to the server afterwards and pulls what changed there, with the rules in `apps/android/lib/paisa/sync/` (`sync.ts` push bodies, `pull.ts` merge, `authRetry.ts` token renewal). A pull never overwrites a record with an unsent change (why: the app must work offline and before sign-in).
- The website at the repo root (`src/`) hosts only public pages: `/privacy-policy`, `/terms`, `/delete-account`, `/invite/$token`. Its policy text in `src/lib/privacy-policy.ts` mirrors `apps/android/lib/paisa/privacyPolicy.ts`; change both together.
- Things that need the phone (microphone, unlock prompt, files, the AI engine) live in `apps/android/lib/device/` and are loaded only when the installed app has them (`modules.ts`, `lib/speech.ts`); screens show an "unavailable" state otherwise (why: an older installed shell must still open).
- `apps/android/lib/sample-data.ts` is a made-up book held in memory for store screenshots, turned on by `?lovable-sample-data=1`; it never touches saved data.

- App wording is written in English in the screens; `Text`, `Input`, toasts and the wrappers in `apps/android/components/native/index.tsx` swap it for the chosen language from `apps/android/lib/paisa/i18n/` (why: one dictionary file per language, no keys to maintain). Pass `raw` to `Text` for anything the person typed.
- Rules added after v1 (repeating expenses, friend totals, trips, income, import, reminder planning) live in `apps/android/lib/paisa/extras.ts` as pure functions over the saved book, with tests beside the other rule tests.
- The optional Google Drive backup talks to Google straight from the phone (`apps/android/lib/paisa/drive/` for the rules, `apps/android/lib/device/drive.ts` for the phone part); it must never go through the server (why: the backup is locked so only the person can read it).
- Speech is read on the phone: the phone's own speech-to-text gives the words and `apps/android/lib/paisa/voice/spoken.ts` turns them into a draft by rules; the optional on-device model (`apps/android/lib/device/model.ts`) may only fill gaps afterwards. No audio goes to the server (why: the owner wants models that run on the phone).
- Credit card rules live in `apps/android/lib/paisa/cards/` (`catalog.ts` is the built-in list, `rewards.ts` the sums); screens read the list through `apps/android/lib/cards.ts`, which swaps in the server's list from `api.listCardOffers()` when there is one.
- The server is `apps/backend/` (FastAPI, SQLAlchemy, Alembic) and follows `docs/api-contract.md`; change the contract, the server and both API layers together, with a pytest test per rule in `apps/backend/tests/` (why: the phone, the website and the server are built separately and only the contract ties them).
- Bill photos are read only by a model on the owner's own server (`AI_PROVIDER=local`); never add an outside AI service for user data without the owner's say (why: their privacy decision).
