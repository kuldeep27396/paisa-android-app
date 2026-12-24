# Paisa — Google Play form answers

Checked on 24 December 2026 against the app as it is built today. Fill the Play Console forms in this order. The guide that goes with this page is `README.md` in this folder.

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
| Full description | `listing.md` in this folder | 3,254 of 4,000 characters; no emojis, prices or other apps' names |
| App icon | `images/icon.png` | 512 x 512, 32-bit PNG, 221 KB, square corners, no shadow |
| Feature graphic | `images/feature-graphic.png` | 1024 x 500 PNG |
| Phone screenshots | `images/screenshot-1.png` to `screenshot-8.png` | eight at 1080 x 1920, each under 8 MB, made-up people and made-up cards only |

The pictures are in `images/` in this folder, and Lovable shows the same ones in Publish → Edit app info. Tablet and Chromebook screenshots are optional; none are made.

## 3. Store settings
- Category: Finance
- Tags: pick the closest ones Play Console offers, such as Budgeting and Expense tracker
- Email: kuldeep.pal.eng@gmail.com
- Website and phone: optional, leave empty

## 4. App content
### Privacy policy
- https://paisa-pals-spending-circle.lovable.app/privacy-policy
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
- Users can interact or exchange content with each other through the app: Yes. Friends in a group see each other's names and the expenses entered there. There is no chat and no public content.
- Shares the user's location: No
- Lets users buy digital goods: No

### Target audience
- 18 and over. It is a personal finance tool and is not designed for children.

### Data safety
This section changed completely on 24 December, when Paisa got accounts and a server. The answers below describe the app once your FastAPI server is connected. Check each against what your server really does before you submit.

- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? Yes, as long as your server is reached over https only.
- Do you provide a way for users to request that their data is deleted? Yes.
- Account creation: Yes, with email and password, and with Google.
- Delete account URL: https://paisa-pals-spending-circle.lovable.app/delete-account

Data types to declare as collected (purpose: App functionality and Account management; not used for advertising or analytics):

| Play Console data type | What it is in Paisa | Required or optional |
|---|---|---|
| Personal info → Name | Display name, and the names of people you add | Required for an account |
| Personal info → Email address | Sign-in | Required for an account |
| Personal info → User IDs | The @username | Optional |
| Financial info → Other financial info | Expenses, splits, balances and payments | Optional (only when signed in) |
| Financial info → User payment info | The UPI ID. Pick this only if Play Console's own description of the type fits a UPI ID; otherwise use "Other financial info" | Optional |
| Photos and videos → Photos | Bill photos and payment screenshots sent to be read | Optional |
| App activity → Other user-generated content | The name, bank and reward rates of a card you add yourself, offered to the shared list | Optional (only when signed in and only for a card you add) |
| Audio → Voice or sound recordings | Not collected since 24 Dec: the phone turns speech into text itself and no audio is sent or kept. Leave this type unticked | n/a |

Still open, and only you can answer:
- Shared with third parties: none, as long as the server runs with `AI_PROVIDER=local`. Bill photos and payment screenshots are then read by a model on your own server and go to no outside AI service. If you ever switch to an outside service, this answer and the privacy policy both change.
- Data that is only processed briefly: Google's form has its own wording for data that is used and not kept. I have not checked it, so read it before deciding whether photos must be listed.
- The notification part of the app includes Google's messaging library, but no push service is set up. I have not read Google's data notes for that library.

Not collected: location, contacts, messages (the app never reads SMS), browsing history, device IDs, advertising ID.

### Advertising ID
- Does your app use an advertising ID? No. The app is built with that permission blocked.

### Government apps, News apps, Health apps
- No to each.

### Financial features
- Choose "My app doesn't provide any financial features".
- Reason: Paisa records expenses. It does not hold money, lend, give advice or process payments; UPI payments happen inside the person's own UPI app.
- Check the list of features on that form when you fill it in. If one of them describes an expense tracker, pick that one instead and tell me.

## 5. Permissions the installed app asks Android for
| Permission | Why |
|---|---|
| Microphone | Speaking an expense. The phone turns the speech into text itself; no audio is sent or kept |
| Camera | Taking a bill photo, which is sent to be read when you use "Photo of a bill" |
| Notifications | Optional reminders |
| Run at startup | Putting planned reminders back after the phone restarts |
| Fingerprint and biometrics | App lock |
| Internet, network state, Wi-Fi state | Signing in and syncing with your server, the optional AI model download (checking for Wi-Fi first) and the optional Google Drive backup |
| Vibrate | Small taps when you press buttons |

Storage, draw-over-other-apps and advertising ID permissions are blocked. The app asks for no storage or photo-library permission; a bill photo is picked through the phone's own picker. None of these permissions needs an extra declaration form in Play Console.

## 6. Upload and testing
1. In Lovable, open Publish → Play Store (Android), connect your Play Console account and press **Build and upload**. This puts the app on the internal testing track as a draft. If that row shows **Download** instead, download the file on a computer and upload it under Releases in Play Console.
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
- Host the FastAPI server in `apps/backend/` and point the app at it (`apps/backend/README.md`). Until then the app runs in demo mode on stand-in data, and must not be released like that.
- Decide where the server is hosted, so the privacy policy can name the country your data is kept in.
- Publish the website again so /privacy-policy, /terms and /delete-account are live.
- Try on a real Android phone: sign-in, speaking an expense, a bill photo from camera and gallery, an invite link opening the app, a UPI app opening with the amount, copying the UPI ID, a reminder appearing, saving a backup and a CSV file, the AI model download, app lock.
- Have the terms of use and the privacy policy read by someone qualified. I wrote them from how the app works; they are not legal advice.
- A Hindi speaker's read of the Hindi wording.

## Changed on 24 Dec (evening)
- Voice: speech is turned into text on the phone, so "Voice or sound recordings" is no longer collected. Photos (bills, payment screenshots) are unchanged.
- Credit cards: the names of the cards a person ticks stay on the phone; the name, bank and reward rates of a card they add themselves may be offered to the shared card list (the new privacy-policy line covers this). No card number, expiry date, CVV or PIN is ever asked for, so "Financial info → Credit or debit card number" stays unticked; a card name is not financial data in Google's taxonomy, so the "Financial info" answer stays as it is.
- Financial features declaration: the app now shows estimated card rewards and suggests a card. It gives no loans and takes no payments. Read Play's "Financial features" options again with this in mind before submitting; I have not checked which option Google expects for card suggestions.
