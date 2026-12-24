# Roadmap

Reviewed on 24 Dec (evening). Built: the phone app (`apps/android/`), the public website pages (root), the FastAPI server (`apps/backend/`, 75 tests) and the Google Play pack (`play-store/`). A browser copy of the phone app was tried against the server: sign-up, sync of an expense, a friend request and a second phone all worked.

## Open
- Server: try a local model (`AI_PROVIDER=local`, Ollama) on real bill photos
- Card reward rates in `apps/android/lib/paisa/cards/catalog.ts` are unverified estimates; replace with checked figures or serve them from `GET /api/v1/card-offers`
- Hindi: the spoken example sentences and the built-in card conditions are still English; a few lines with changing parts may have been missed

## Waiting on the user, in order
1. Host the server (`apps/backend/README.md`, "Host it") and give its https address: it goes in `SERVER_ADDRESS` in `apps/android/services/config.ts` and `src/lib/site.ts`. Until then the app runs on stand-in data and must not go to Play
2. An email service's SMTP details on the server, so "Forgot password" sends its link
3. A fresh app build, then a try on a real Android phone (list at the end of `play-store/form-answers.md`)
4. The first upload to Play, then the SHA-256 signing fingerprint from Play Console for `public/.well-known/assetlinks.json` (docs/android-app-links.md); until then invite links open the website first
5. Google sign-in Client ID (`apps/android/lib/paisa/drive/config.ts`, and `GOOGLE_CLIENT_IDS` on the server): switches on Google sign-in and the Drive backup
6. Where the server is hosted (country), for the privacy policy
7. A read of the terms and privacy policy by someone qualified; a Hindi speaker's read of the Hindi wording
