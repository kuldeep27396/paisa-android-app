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
2. The FastAPI server in `apps/backend/` hosted and the app pointed at it. Until then the app runs on stand-in data and must not be released; see `apps/backend/README.md`.
3. The website published, so these pages are live:
   - https://paisa-pals-spending-circle.lovable.app/privacy-policy
   - https://paisa-pals-spending-circle.lovable.app/terms
   - https://paisa-pals-spending-circle.lovable.app/delete-account
4. A test account on your server (email and password) for Google's reviewers.
5. The app tried on a real Android phone. Nothing in this pack has been tried on one; the list of what to try is at the end of `form-answers.md`.

## The steps
1. **Create the app** in Play Console with the name, language and type in `form-answers.md` section 1. The package name is `app.pb4a59ab3ebd447d6b6805a593f9fb4e4` and can never change after the first upload.
2. **Main store listing**: paste the three texts from `listing.md`, then upload `images/icon.png`, `images/feature-graphic.png` and `images/screenshot-1.png` to `screenshot-8.png` in order.
3. **Store settings**: category, tags and contact email from `form-answers.md` section 3.
4. **App content**: work down `form-answers.md` section 4 (privacy policy, app access, ads, content rating, target audience, Data safety, advertising ID, financial features). Three Data safety points and the financial features choice are marked as still open there: read Google's own wording on the form before answering them.
5. **Upload the app**: in Lovable, Publish → Play Store (Android) → Build and upload. If that row shows Download instead, download the `.aab` file and upload it under Releases in Play Console. From a plain code download without Lovable, the bundle is built with Expo's build service from the `apps/android/` folder; that route is not set up or tried in this project.
6. **Closed testing**: a personal developer account created after 13 November 2023 needs at least 12 testers opted in for 14 days in a row before Google allows a public release. The steps and a ready message for testers are in `form-answers.md` section 6.
7. **Apply for production access** from the app's Dashboard once the 14 days are done, then send the release for review.

## Keeping this pack true
- The listing text also lives in `apps/android/store.config.json` and the pictures in `apps/android/assets/play/`, which is where Lovable's Publish screen reads them. Change both places together.
- Remake the screenshots after a visible change to Home, speaking, balances, UPI, credit cards, Insights, Friends or Budgets. They are captured at 1080 x 1920 from the app opened with `?lovable-sample-data=1`, which shows the made-up book in `apps/android/lib/sample-data.ts`.
- When the app starts or stops collecting something, update the Data safety table in `form-answers.md` and the privacy policy (`apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts`) together.
