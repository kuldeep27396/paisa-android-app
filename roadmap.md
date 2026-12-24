# Roadmap

Reviewed on 24 Dec (evening). Built: the phone app (`apps/android/`), the public website pages (root), the FastAPI server (`apps/backend/`, 78 tests) and the Google Play pack (`play-store/`). A browser copy of the phone app was tried against the server: sign-up, sync of an expense, a friend request and a second phone all worked.

## Open
- Server: try a local model (`AI_PROVIDER=local`, Ollama) on real bill photos
- Card reward rates in `apps/android/lib/paisa/cards/catalog.ts` are unverified estimates; replace with checked figures or serve them from `GET /api/v1/card-offers`
- Hindi: the spoken example sentences and the built-in card conditions are still English; a few lines with changing parts may have been missed
- The hosted server runs on PostgreSQL but the tests were last run on SQLite only: run them on PostgreSQL too (`TEST_DATABASE_URL`, see `apps/backend/README.md`)

## Waiting on the user, in order
1. Allow Vercel's GitHub app on this repository, then connect the repository to the `paisa-web` and `paisa-server` projects in Vercel, so every push deploys both. Until then each deploys with `vercel deploy --prod -p <project>` from the repository root
2. Install the Android SDK (Android Studio), make the first local release build (`play-store/README.md`, "Build the app locally") and try it on a real Android phone (list at the end of `play-store/form-answers.md`)
3. A test account (email and password) created in the app on the live server, for Google's reviewers
4. The first upload to Play, then the SHA-256 signing fingerprint from Play Console for `public/.well-known/assetlinks.json` (docs/android-app-links.md); until then invite links open the website first
5. An email service's SMTP details on the server (the `SMTP_*` variables on the `paisa-server` project), so "Forgot password" and "Confirm your email" send their links
6. Google sign-in Client ID (`apps/android/lib/paisa/drive/config.ts`, and `GOOGLE_CLIENT_IDS` on the server): switches on Google sign-in and the Drive backup
7. Bill photos are not read on the hosted server (`AI_PROVIDER=none`, since Vercel cannot run the local model). Decide whether to host the model somewhere or to leave reading off
8. A read of the terms and privacy policy by someone qualified (the policy now says where the data is kept); a Hindi speaker's read of the Hindi wording
