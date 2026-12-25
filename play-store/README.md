# Paisa — Google Play pack

Everything needed to put Paisa on Google Play is in this folder, so it travels with the code.

| File | Use it for |
|---|---|
| `README.md` | This guide: the steps in order |
| `listing.md` | App name, short and full description, release notes, and which picture is which |
| `form-answers.md` | The answer to every Play Console form (App content, Data safety, permissions), plus the tester message |
| `images/` | App icon, feature graphic and eight phone screenshots, at Google's sizes |

## Before you start
1. A Google Play Console developer account (Google charges a one-time fee and checks your identity).
2. The FastAPI server in `apps/backend/` hosted and the app pointed at it. Both are done: the server runs on Vercel and the app is built against it; see `apps/backend/README.md` and section 8 of `CONTEXT.md`.
3. The website published (it is on Vercel too), so these pages are live:
   - https://paisa-pals.vercel.app/privacy-policy
   - https://paisa-pals.vercel.app/terms
   - https://paisa-pals.vercel.app/delete-account
4. A test account on your server (email and password) for Google's reviewers.
5. The app tried on a real Android phone. Nothing in this pack has been tried on one; the list of what to try is at the end of `form-answers.md`.

## The steps
1. **Create the app** in Play Console with the name, language and type in `form-answers.md` section 1. The package name is `app.pb4a59ab3ebd447d6b6805a593f9fb4e4` and can never change after the first upload.
2. **Main store listing**: paste the three texts from `listing.md`, then upload `images/icon.png`, `images/feature-graphic.png` and `images/screenshot-1.png` to `screenshot-8.png` in order.
3. **Store settings**: category, tags and contact email from `form-answers.md` section 3.
4. **App content**: work down `form-answers.md` section 4 (privacy policy, app access, ads, content rating, target audience, Data safety, advertising ID, financial features). The financial-features answer was re-evaluated on 25 Dec 2026 (see there) with one check left that only the console can settle; read Google's own wording on the Data safety form before answering it.
5. **Upload the app**: build the Android App Bundle ("Build the app" below), then upload the `.aab` under Releases in Play Console.
6. **Closed testing**: a personal developer account created after 13 November 2023 needs at least 12 testers opted in for 14 days in a row before Google allows a public release. The steps and a ready message for testers are in `form-answers.md` section 6.
7. **Apply for production access** from the app's Dashboard once the 14 days are done, then send the release for review.

## Build the app
**To try it on a phone: the "Android APK" workflow on GitHub**, with nothing to install on a computer. It runs on
every push that changes `apps/android/`, or by hand: Actions → Android APK → Run workflow. About an hour later the
run holds a `paisa-apk` artifact. Download it, unzip it, and install the `.apk` on the phone (allow "install
unknown apps" for whatever you open it with). It is a release build for arm64 and armv7 phones, signed with Expo's
public debug key: right for trying the app, wrong for Google Play.

**For Google Play: an App Bundle signed with your own upload key.** The workflow exists (`.github/workflows/android-play.yml`, run by hand with the next version code); it refuses to build until the upload-key secrets below are set, checks target API 36+, validates the bundle with bundletool, verifies the generated APK's signature with `apksigner`, and checks 16 KB page alignment of the native libraries. Nothing is built on your own Mac.

1. **Signing key (made once, kept outside the repository):**
   `keytool -genkeypair -v -keystore ~/paisa-upload.jks -alias paisa -keyalg RSA -keysize 2048 -validity 10000`.
   Losing it means asking Play Console to reset the upload key. Store a backup somewhere safe that is not this repository.
   For builds installed from Play, the SHA-256 that belongs in `public/.well-known/assetlinks.json` is the **Play app-signing** certificate's (Play Console → App signing), once Play enrolment signs for you; your upload key's SHA-256 covers builds you sign and install yourself (`docs/android-app-links.md`).
2. **Repository secrets** (Settings → Secrets and variables → Actions), encoding the keystore once:
   `base64 -i ~/paisa-upload.jks | pbcopy`, then set `PLAY_UPLOAD_KEYSTORE_BASE64`, `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEY_PASSWORD` and `PLAY_UPLOAD_STORE_PASSWORD`.
3. **Build the bundle:** Actions → Android Play bundle → Run workflow → version code higher than any already uploaded (app.json is at 2, so the first Play build is 3 or higher). Download the `paisa-play-bundle` artifact and check the run log's `apksigner` output shows your key.
4. Upload the `.aab` in Play Console under Releases, internal testing track first.

The app is built against the live server (`SERVER_ADDRESS` in `apps/android/services/config.ts`). For a build that
runs on stand-in data instead, set `EXPO_PUBLIC_USE_MOCK_API=true` before the command.


- The listing text also lives in `apps/android/store.config.json` (a machine-readable copy) and the pictures in `apps/android/assets/play/`. Change both places together.
- Remake the screenshots after a visible change to Home, speaking, balances, UPI, credit cards, Insights, Friends or Budgets. They are captured at 1080 x 1920 from the app opened with `?sample-data=1`, which shows the made-up book in `apps/android/lib/sample-data.ts`.
- When the app starts or stops collecting something, update the Data safety table in `form-answers.md` and the privacy policy (`apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts`) together.
