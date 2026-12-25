# Paisa — Google Play form answers

Checked on 25 December 2026 against the beta build as it is configured today: bill-photo reading switched off (`AI_PROVIDER=none`, and the app now checks availability before asking for a photo), direct Google sign-in removed in favor of Clerk, and Drive backup not switched on (no client ID set yet). Where an answer would change when those are switched on, it says so. Fill the Play Console forms in this order. The guide that goes with this page is `README.md` in this folder.

## 1. Create the app in Play Console
- App name: Paisa: Split Bills & Budgets
- Default language: English (United States)
- App or game: App. Free or paid: Free.
- Package name (asked at the first upload): `app.pb4a59ab3ebd447d6b6805a593f9fb4e4`. Google never lets this change later.

## 2. Main store listing
| Item | What to use | Checked |
|---|---|---|
| App name | Paisa: Split Bills & Budgets | 28 of 30 characters |
| Short description | Split bills with friends, settle by UPI and track your spending in rupees. | 74 of 80 characters |
| Full description | `listing.md` in this folder | 3,157 of 4,000 characters; no emojis, prices or other apps' names |
| App icon | `images/icon.png` | 512 x 512, 32-bit PNG, 221 KB, square corners, no shadow |
| Feature graphic | `images/feature-graphic.png` | 1024 x 500 PNG |
| Phone screenshots | `images/screenshot-1.png` to `screenshot-8.png` | eight at 1080 x 1920, each under 8 MB, made-up people and made-up cards only |

The pictures are in `images/` in this folder. Tablet and Chromebook screenshots are optional; none are made.

## 3. Store settings
- Category: Finance
- Tags: pick the closest ones Play Console offers, such as Budgeting and Expense tracker
- Email: kuldeep.pal.eng@gmail.com
- Website and phone: optional, leave empty

## 4. App content
### Privacy policy
- https://paisa-pals.vercel.app/privacy-policy
- The older address ending in /privacy still works and lands on the same page.

### App access
- Choose "All or some functionality is restricted", because friends, invites and syncing need a sign-in. Everything else works without one.
- Give Google's reviewers a test account: an email address and password that work on your server. Create it once the server is live.
- Instructions to add: "Open the app, enter any name, then Settings → Sign in or create account. Expenses, groups and budgets work without signing in."

### Ads
- No, the app does not contain ads.

### Content rating
- Email: kuldeep.pal.eng@gmail.com
- Category: All other app types
- Violence, sexual content, strong language, drugs, gambling: No to all
- Users can interact or exchange content with each other through the app: Yes. Friends in a group see each other's names and the expenses entered there. There is no chat and no public content. Users can report other users or a shared entry and can block other users from inside the app; reports go to the developer for review.
- Shares the user's location: No
- Lets users buy digital goods: No

### Target audience
- 18 and over. It is a personal finance tool and is not designed for children.

### Data safety
This section changed completely on 24 December, when Paisa got accounts and a server. The answers below describe the app once your FastAPI server is connected. Check each against what your server really does before you submit.

- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? Yes, as long as your server is reached over https only.
- Do you provide a way for users to request that their data is deleted? Yes.
- Account creation: Yes, with email and password, and optionally with Clerk (email code, Google through Clerk, or Clerk password).
- Delete account URL: https://paisa-pals.vercel.app/delete-account

Data types to declare as collected (purpose: App functionality and Account management; not used for advertising or analytics):

| Play Console data type | What it is in Paisa | Required or optional |
|---|---|---|
| Personal info → Name | Display name, and the names of people you add | Required for an account |
| Personal info → Email address | Sign-in | Required for an account |
| Personal info → User IDs | The account ID, and the @username | Required for an account (the ID itself; the @username is optional) |
| Financial info → Other financial info | Expenses, splits, balances and payments | Optional (only when signed in) |
| Financial info → User payment info | The UPI ID. Pick this only if Play Console's own description of the type fits a UPI ID; otherwise use "Other financial info" | Optional |
| Photos and videos → Photos | Not sent anywhere in the beta build: photo reading is switched off and the app says so before asking for a photo. A bill photo the person attaches stays in the app's private storage on the phone. If photo reading is switched on later, declare bill photos and payment screenshots here as collected, processed briefly by a model on the developer's own server and discarded after reading | Optional |
| App activity → Other user-generated content | The name, bank and reward rates of a card you add yourself, offered to the shared list | Optional (only when signed in and only for a card you add) |
| App activity → Other user-generated content | The free text of a report about a person or shared entry, and who reported whom | Optional (only when a report is sent) |
| Audio → Voice or sound recordings | Not collected since 24 Dec: the phone turns speech into text itself and no audio is sent or kept. Leave this type unticked | n/a |

Still open, and only you can answer:
- Shared with third parties: none in the beta build. Nothing is shared with third parties for advertising or analytics. If photo reading is switched on with `AI_PROVIDER=local`, photos are read by a model on your own server and go to no outside AI service; if you ever switch to an outside service, this answer and the privacy policy both change.
- Data that is only processed briefly: in the beta build no photo is sent to be read, so this does not arise. When photo reading is switched on, use the form's wording for data that is processed briefly and not kept (each photo is discarded as soon as it has been read) and check the current form before deciding whether photos must be listed.
- The notification part of the app includes Google's messaging library, but no push service is set up. I have not read Google's data notes for that library.
- Optional Google Drive backup, when switched on, sends an encrypted backup file straight from the phone to the person's own Google Drive — never through your server. Declare it then; while the client ID is unset the feature is off and the app says so.

Not collected: location, contacts, messages (the app never reads SMS), browsing history, device IDs, advertising ID.

### Advertising ID
- Does your app use an advertising ID? No. The app is built with that permission blocked.

### Government apps, News apps, Health apps
- No to each.

### Financial features
- Re-evaluated on 25 Dec 2026: Paisa is an expense tracker and bill splitter. It holds no money, lends nothing, gives no financial advice, processes no payments (UPI payments happen inside the person's own UPI app), and makes no investment or banking offer. Credit-card rewards shown are estimates from typical rates, clearly labelled as estimates, not offers. On that basis "My app doesn't provide any financial features" is the intended answer — but expense tracking must be checked against the console's own list at submission time: if the list as shown then includes a category covering expense trackers or budgeting apps, pick that category instead. I cannot see your console from this repository, so that one check stays with you.

## 5. Permissions the installed app asks Android for
| Permission | Why |
|---|---|
| Microphone | Speaking an expense. The phone turns the speech into text itself; no audio is sent or kept |
| Camera | Taking a bill photo to attach to an expense. Reading a photo into a draft is switched off in the beta build, so no photo is sent to be read; the app checks availability, and says so, before offering the camera |
| Notifications | Optional reminders |
| Run at startup | Putting planned reminders back after the phone restarts |
| Fingerprint and biometrics | App lock |
| Internet, network state, Wi-Fi state | Signing in and syncing with your server, the optional AI model download (checking for Wi-Fi first) and the optional Google Drive backup |
| Vibrate | Small taps when you press buttons |

Storage, draw-over-other-apps and advertising ID permissions are blocked. The app asks for no storage or photo-library permission; a bill photo is picked through the phone's own picker. None of these permissions needs an extra declaration form in Play Console.

## 6. Upload and testing
1. Build the Android App Bundle (`play-store/README.md`, "Build the app") and upload it in Play Console under Releases. This puts the app on the internal testing track as a draft.
2. An upload alone does not publish the app.
3. If your Play Console account is a personal one created after 13 November 2023, Google requires a closed test first: at least 12 testers who stay opted in for 14 days in a row. Internal testing does not count.
4. In Play Console: Closed testing → Create new release → add the uploaded bundle → add testers (an email list or a Google Group) → roll out.
5. Once the app shows as Published on that track, send testers this link: https://play.google.com/apps/testing/app.pb4a59ab3ebd447d6b6805a593f9fb4e4
6. After 14 days, press "Apply for production access" on the app's Dashboard. Google decides; the Dashboard shows the tester count and the days.

### Message for testers
> Hi! I'm testing Paisa, an Android app for splitting bills and tracking spending. It works without signing up; an account is only needed to share groups with friends.
> 1. Open this link on your Android phone, signed in with the Google account your Play Store uses: https://play.google.com/apps/testing/app.pb4a59ab3ebd447d6b6805a593f9fb4e4
> 2. Tap "Become a tester", then install Paisa from the Play Store.
> 3. Please keep it installed and open it a few times over the next two weeks.
> Tell me what breaks or confuses you by replying here or at kuldeep.pal.eng@gmail.com. Thank you!

## 7. Still to do before a public release
- Build the signed bundle with the "Android Play bundle" workflow, upload it to the internal testing track, install it from Play on a real Android phone and try it. (The debug-signed APK from the "Android APK" workflow is only for trying things early; it cannot be updated in place to a Play build.)
- Create a test account in the app on the live server, for Google's reviewers, and enter it in Play Console only.
- Try on a real Android phone: sign-in, speaking an expense, the bill-photo screen showing reading as unavailable with manual entry one tap away, an invite link opening the app, a UPI app opening with the amount, copying the UPI ID, a reminder appearing, saving a backup and a CSV file, the AI model download, app lock, signing out and into a second account without records crossing over.
- Have the terms of use and the privacy policy read by someone qualified. I wrote them from how the app works; they are not legal advice.
- A Hindi speaker's read of the Hindi wording.

## Changed on 24 Dec (evening)
- Voice: speech is turned into text on the phone, so "Voice or sound recordings" is no longer collected. Photos (bills, payment screenshots) are unchanged.
- Credit cards: the names of the cards a person ticks stay on the phone; the name, bank and reward rates of a card they add themselves may be offered to the shared card list (the new privacy-policy line covers this). No card number, expiry date, CVV or PIN is ever asked for, so "Financial info → Credit or debit card number" stays unticked; a card name is not financial data in Google's taxonomy, so the "Financial info" answer stays as it is.
- Financial features declaration: the app now shows estimated card rewards and suggests a card. It gives no loans and takes no payments. Read Play's "Financial features" options again with this in mind before submitting; I have not checked which option Google expects for card suggestions.

## Changed on 25 Dec (beta readiness)
- Photo reading: on-device ML Kit OCR (`expo-text-extractor`) handles receipts and UPI screenshots on the phone without uploading them in builds that include it. Server-side reading stays switched off in the beta build (`AI_PROVIDER=none`), and even when enabled, photos are uploaded only after explicit per-photo approval. Data safety therefore declares no automatic photo uploads for this build (see the Photos row).
- Local AI model: on supported builds, a small local model may download from `huggingface.co` in the background over Wi-Fi by default; deleting it opts out persistently on the device.
- Drive backup: still not switched on (no client ID configured yet). The listing no longer promises a daily Drive backup. When switched on, re-check the Data safety answers for the Drive transfer (phone straight to the person's Drive).
- Clerk sign-in: wired for email code and Google through Clerk (keys set on `development` instance — see `docs/beta-operations.md`). When switched on for users, declare the email address as shared with Clerk, Inc. for authentication. Direct Google sign-in was removed; legacy `provider: "google"` rows can confirm identity through Clerk or request deletion on the website.
- Account books are kept apart on the phone: signing out puts an account's book away and opens the guest book, and records made without an account are only attached to an account after the person explicitly chooses it at sign-in.
- Terms must be accepted before syncing or sharing; reports and blocking exist in the app (report a person from their screen, block accepted friends); website deletion requests are recorded and fulfilled by the owner after confirming identity by email.
- Listing corrected: no bill-photo reading claim, no daily Drive backup claim, speech input qualified to phones that offer it. Card rewards remain labelled estimates; the starter rates still need checking against issuer terms before any stronger claim (see `docs/beta-operations.md`).
- Clerk sign-in (optional, off until keys are set): people who choose it sign in with an email code, Google, or a password through Clerk; their email address is then processed by Clerk, Inc. for authentication. When switched on, declare the email address as shared with that third party for this purpose (the privacy policy already says so).
