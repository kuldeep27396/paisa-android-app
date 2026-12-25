# Roadmap

Reviewed on 25 Dec 2026. Built and hardened through the 9-task beta repair pass (`d2f8b3f..66db6c0`), backend security hardening (`fd497e7`), and the launch-readiness pass (`4cf5409..HEAD`): Play `universal.apk` verification fix, commit-before-`2xx` DB sessions & isolated counters, `BIGINT` amounts & shared cap (`0009`), historical currency protection, owner-scoped Drive isolation, disabled-by-default managed Blob backup scaffolding (`0010`), bundled pull groups & non-blocking push queue, idempotency hashing & server revisions (`0011`), Pydantic sync schemas & OpenAPI drift check, split `app/sync/` package, `Decimal`/Pydantic AI validation & semantic guards, local credit card bill review with opt-in private sync (`0012`), `/ready` probe & ops cleanup CLI, public homepage at `/`, product-first `README.md`, and community/self-hosting/release docs. Clerk `development` keys, `ADMIN_TOKEN`, Resend SMTP (`onboarding@resend.dev` self-test only until a domain is verified), and Play upload keystore secrets are configured. Still open for release: real-phone checks (including upgrade rehearsal & Task 20 persistence benchmarks), bundling a native offline PDF reader for automatic statement extraction, completing & uploading the Play bundle `.aab`, Play App Signing SHA-256 for `assetlinks.json`, Clerk `production` custom domain, publishing the staged Vercel WAF draft rule, owner decisions on repository visibility/license/commercial Vercel plan/managed Blob enablement, and legal/Hindi reviews.

## Open
- Server: try a local model (`AI_PROVIDER=local`, Ollama) on real bill photos
- Card reward rates are unverified estimates, now also served from `GET /api/v1/card-offers`; replace with figures checked against issuer terms, and review offered cards from the `card_suggestions` table before publishing them
- Hindi: the spoken example sentences and the built-in card conditions are still English; a few lines with changing parts may have been missed

## Waiting on the user, in order
1. Install a build on a real Android phone and try it (list at the end of `play-store/form-answers.md`): the debug APK from the "Android APK" workflow for now, or a Play internal build once the upload-key secrets are set. No Android SDK is needed on your Mac either way
2. A test account (email and password) created in the app on the live server, for Google's reviewers
3. The first upload to Play, then the SHA-256 signing fingerprint from Play Console for `public/.well-known/assetlinks.json` (docs/android-app-links.md); until then invite links open the website first
4. An email service's SMTP details on the server (the `SMTP_*` variables on the `paisa-server` project), so "Forgot password" and "Confirm your email" send their links
5. Clerk sign-in (email code, Google through Clerk, or Clerk password): Clerk keys still wait on you — see `docs/beta-operations.md` for the setup steps. Direct Google sign-in was removed; Clerk covers Google.
6. Bill photos are not read on the hosted server (`AI_PROVIDER=none`, since Vercel cannot run the local model). Decide whether to host the model somewhere or to leave reading off
7. A read of the terms and privacy policy by someone qualified (the policy now says where the data is kept); a Hindi speaker's read of the Hindi wording
