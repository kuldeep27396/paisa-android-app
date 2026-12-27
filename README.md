<p align="center">
  <img src="play-store/images/icon.png" alt="Paisa app icon" width="88">
</p>

# Paisa

**Track expenses your way. Split bills with your group.**

Type an expense, say it aloud or scan a receipt with OCR. Check the draft, save it and see who owes what. Paisa also recommends credit cards based on estimated rewards for the expenses you record.

Start offline on Android without an account. Paisa doesn't connect to your bank, read your SMS messages or automatically collect transactions.

**Pre-release · Built for India · English and Hindi · Google Play release planned**

[Visit the Paisa website](https://paisa-pals.vercel.app/)

![Paisa: a preview of the Android app](play-store/images/feature-graphic.png)

## From dinner to a settled bill

> "I paid ₹1,200 for dinner yesterday and this should be divided between Rohan and Priya."

Paisa prepares a draft for you to check. Once you save, Rohan and Priya each owe you ₹600. When Rohan pays, confirm that you received the money and Paisa updates the balance.

## See it in action

| Home | Voice draft | Group balances | UPI request |
| --- | --- | --- | --- |
| ![Net balance](play-store/images/screenshot-1.png) | ![Spoken expense draft](play-store/images/screenshot-2.png) | ![Who owes whom](play-store/images/screenshot-3.png) | ![UPI request and QR code](play-store/images/screenshot-4.png) |

| Card rewards | Insights | Friends | Budgets |
| --- | --- | --- | --- |
| ![Estimated card rewards](play-store/images/screenshot-5.png) | ![Monthly spending insights](play-store/images/screenshot-6.png) | ![Balances by friend](play-store/images/screenshot-7.png) | ![Category budgets](play-store/images/screenshot-8.png) |

All screenshots use fictional data.

## Everyday uses

- **Voice entry:** say "₹250 for petrol yesterday" in English or Hinglish, then check the draft.
- **Receipt scanning:** choose a receipt photo and check the details that text recognition (OCR) picks up.
- **Flatmates:** share rent, Wi-Fi and groceries. Set regular bills to repeat.
- **Trips and dinners:** split equally, by amount, percentage, shares or individual items.
- **Settling up:** open your preferred UPI app or share a QR code. Payments need confirmation.
- **Credit card recommendations:** compare estimated rewards for groceries, dining or travel using expenses you paid for. Actual rewards depend on your card's terms and limits.
- **Budgets:** set a category limit and compare your recorded spending across months.
- **Salary month (upcoming, after beta.2):** choose **Settings → Month starts on** to align spending, income, budgets, card estimates and reminders with payday. Day 1 restores calendar months. The choice stays on your phone.
- **Ask Paisa:** ask "Who owes me?" or "How much did I spend on groceries last month?" by typing or speaking — code calculates every rupee and the optional local model only rephrases verified facts.
- **Credit card statement review (built, pending device verification):** choose a password-protected statement PDF to extract labeled totals offline on Android (manual entry stays available everywhere). PDFs and passwords never leave your phone, and bill-summary sync stays disabled in the first PDF APK.

## How voice & on-device AI work

Paisa combines native Android speech/OCR/PDF reading with deterministic parsers and an optional offline language model (**Qwen3 0.6B**, `Q4_K_M`, ~378 MB, Apache-2.0, downloaded over Wi-Fi only and verified by exact byte size + `GGUF` magic header).

```mermaid
flowchart LR
  V["Voice (English / Hinglish)<br/>Android speech-to-text"] --> P["On-phone rules & parsers"]
  R["Receipt photo<br/>ML Kit OCR"] --> P
  S["Statement PDF (password)<br/>On-device PDFBox"] --> P
  Q["Ask Paisa question<br/>(typed or spoken)"] --> M["Deterministic math & facts"]
  P --> A["Optional Qwen3 0.6B (offline)<br/>fills gaps only"]
  M --> G["Numeric, direction & currency<br/>guards (plain-fact fallback)"]
  A --> G
  G --> C["User checks & confirms<br/>nothing auto-saves"]
```

- **Zero audio upload:** speech-to-text runs on your phone; audio never touches a server.
- **No external AI services:** optional server bill reading (`AI_PROVIDER=local`) runs strictly on a self-hoster's own server and asks permission per photo.
- **Guarded output:** `numbersGrounded` and `semanticsPreserved` reject any invented figure, flipped trend direction, or swapped currency symbol and fall back cleanly to plain labeled facts.

## Data privacy and control

- **Voice:** your phone turns speech into text. Paisa never sends your audio to a server.
- **Receipts:** supported builds read photos on your phone. If optional server reading is available, Paisa asks before sending each photo to its own server. You can always type instead.
- **AI:** an optional on-device model can help fill gaps in a draft. You confirm what gets saved. Paisa calculates shares and balances from your records.
- **Sync:** without an account, your records stay on your phone unless you export or back them up. When you sign in, Paisa syncs people, groups, expenses and payments with its server. Group members can see the expenses and payments you share with them.
- **Credit card statements:** password-protected statement PDFs are decrypted and parsed locally on Android (never uploaded or logged). Confirmed summaries keep only structured totals, stay out of backups, and remain local-only in the first PDF APK.
- **Recovery:** export a CSV or save a backup file protected with a passphrase. Keep the passphrase somewhere safe.

Paisa has no ads or behavioral analytics. Payments happen in your UPI app, and you confirm them in Paisa.

[Privacy policy](https://paisa-pals.vercel.app/privacy-policy) · [Terms](https://paisa-pals.vercel.app/terms) · [Delete an account](https://paisa-pals.vercel.app/delete-account)

## Try Paisa

Paisa is preparing for Google Play testing. The [Android APK workflow](.github/workflows/android-apk.yml) produces internal development test builds for authorized testers (debug-signed, 30-day retention). Use fictional data with these builds.

Our release path is internal testing, applicable closed testing, then production review. We will link the verified public listing here when it is available.

## Run a development preview

From the repository root, with Bun installed:

```sh
cd apps/android
bun install --frozen-lockfile
EXPO_PUBLIC_USE_MOCK_API=true bun run dev
```

This opens the browser preview with stand-in API data. An installed Android build is needed to verify native features such as microphone access, app lock and UPI handoff.

### Backend

From the repository root, with Python 3.11 or later:

```sh
cd apps/backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
uvicorn app.main:app --reload
```

See [backend setup](apps/backend/README.md) and [development guide](docs/development.md) for configuration and database instructions.

### Website

From the repository root:

```sh
bun install --frozen-lockfile
bun run dev
```

## Where the code lives

| Directory | Responsibility |
| --- | --- |
| [apps/android](apps/android/) | React Native and Expo app, local book, financial rules, voice and OCR |
| [apps/backend](apps/backend/) | FastAPI service, authentication, sharing, sync and migrations |
| [packages/api-contract](packages/api-contract/) | Exported OpenAPI contract checked for drift in CI |
| [src](src/) | Public website, product homepage, policies, invitations and deletion requests |
| [docs](docs/) | Product behavior, architecture, development, self-hosting and API documentation |
| [play-store](play-store/) | Listing, screenshots and publishing checklist |

## Tests

| Working directory | Commands |
| --- | --- |
| `apps/android` | `bun test`, `bun run lint`, `bun run typecheck` |
| `apps/backend` | `pytest -q` in the development environment |
| Repository root | `bun run test`, `bun run build`, `git diff --check` |

Use disposable databases for backend tests. The fixtures drop and recreate tables.

## What we are working on

- **Automated on-device PDF statement review — built, pending device verification:** bundled native Android module (`apps/android/modules/paisa-pdf-reader`, `pdfbox-android` Apache-2.0) supports password-protected text PDFs with strict size/page/memory bounds and manual-entry fallback. Real-phone testing across Indian bank layouts and Dex/R8 verification remain open before promoting to "Available".
- **Optional managed encrypted cloud backup — disabled by default:** migrated to the official `vercel-blob` Python SDK with Hobby-safe storage/operation caps, server + client SHA-256 verification, Android `CloudBackup` UI, scheduled cleanup endpoint, and cross-runtime AES-256-GCM restore rehearsal fixture. Stays behind `BACKUP_STORAGE_PROVIDER=none` until the owner enables a private store.
- **Real-device testing, repository visibility review, and Google Play release preparation.**

[Roadmap](roadmap.md) · [Product guide](docs/product.md) · [API contract](docs/api-contract.md) · [Architecture](docs/architecture.md) · [Publishing guide](play-store/README.md)

## Contributing and licensing

We are preparing the project for open-source contributions. Useful areas include Hindi wording, speech examples, financial tests, accessibility and offline reliability. Please use fictional data in examples and reports. Keep receipts, account details and credentials private.

See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md).

The project license is pending final owner approval (proposed: Apache-2.0 for original code). We will publish the final `LICENSE` file and open external contributions after review.
