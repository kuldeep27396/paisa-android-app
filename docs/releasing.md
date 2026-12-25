# Releasing Paisa

## Versioning & channels

- User-facing versions follow semantic versioning in `apps/android/app.json`.
- Google Play `versionCode` increases strictly monotonically on every uploaded `.aab`.
- **Debug APK (`.github/workflows/android-apk.yml`):** signed with Expo's debug key, retained for 30 days. Internal testing only — never advertise as a stable public download or promise in-place upgrade to a Play-signed build.
- **Direct Release APK (`.github/workflows/android-release.yml`):** manual `workflow_dispatch` with `tag` (e.g. `v1.0.0-beta.1`) and `version_code`. Keeps `minSdkVersion 26` and `armeabi-v7a,arm64-v8a`, runs `:paisa-pdf-reader:testDebugUnitTest`, signs with the owner's `PLAY_UPLOAD_*` secrets, verifies with `apksigner` and `zipalign -v -c -P 16 4`, and publishes `paisa-<tag>.apk`, `paisa.apk`, and `.sha256` checksums on GitHub Releases. Set `DIRECT_APK_TAG` to the exact tag (GitHub's `/releases/latest/download/...` 404s on prereleases) and flip `DIRECT_APK_READY = true` in `src/lib/site.ts` only after the repository is Public **and** an anonymous HEAD check on `DIRECT_APK_URL` returns `200`/`302`. Note: switching later from a GitHub APK to Google Play requires reinstalling because Play App Signing uses a different key.
- **Signed Play bundle (`.github/workflows/android-play.yml`):** manual `workflow_dispatch`, requires all four `PLAY_UPLOAD_*` secrets, validates `targetSdkVersion >= 36` on the built `.aab` via `bundletool dump manifest`, verifies the signature and 16 KB page alignment on `universal.apk`, and retains `paisa-play-bundle` + symbols for 30 days.

## Release record template

For each release candidate, record in `docs/beta-test-results.md`:
- Tag / commit SHA / `versionName` / `versionCode`
- CI run IDs (`Checks`, `Android APK`, `Android Play bundle`)
- Migration head (`0012` at current baseline)
- Physical device results (low-memory + recent Android, English + Hindi, dark + light, upgrade install)
- Rollback plan (disable optional feature flags/capabilities, restore prior compatible backend app, retain additive schema — never run an untested destructive downgrade on production)

## Stop conditions

Halt rollout immediately for any unexplained data change, cross-owner visibility, unapproved upload, invented amount, startup crash, failed migration or broken recovery path.
