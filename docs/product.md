# Paisa — Product Document

Written 24 Dec 2026. One page to review what the phone app looks like and what it does today.

Status words used below:
- **Works in the preview** — I ran it in the preview and it did what it should.
- **Needs a real phone** — built, but it uses the microphone, camera, fingerprint, files or another app, so it has not been tried end to end.
- **Stand-in data** — the screen works, but against a pretend server inside the app until your FastAPI server is connected.

---

## 1. What Paisa is

A phone app for India to record what you spend and split bills with friends. The main idea: **say the expense out loud**, watch it fill in on screen, fix anything that is wrong, and save.

- Platform: Android for the first release.
- Works on the phone's own data before any sign-in. Sign-in is only needed for friends, invites and syncing.
- Languages: English by default, Hindi as a choice. The Hindi wording now covers every screen but has not been read by a Hindi speaker.
- No ads, no analytics, no reading of SMS.

---

## 2. Frontend design

### Overall look
A dark "ledger" look inspired by CRED, kept in **both dark and light**. Dark is the reference; light is the same design turned over. The appearance is chosen in Settings (System / Light / Dark).

| | Dark | Light |
| --- | --- | --- |
| Background | near-black `#0A0A0C` | paper `#F4F4F1` |
| Cards | `#141417`, raised `#1C1C21` | white |
| Main button | white with near-black bold text | black with white text |
| Text | white, grey `#8E8E98` for secondary | near-black, grey for secondary |

### Color carries meaning only
- **Green `#00D09C`** — money owed to you, or something confirmed.
- **Red `#FF5C5C`** — money you owe, or an action that cannot be undone.
- **Champagne gold `#E5C07B`** — voice, and anything the AI drafted.
- No bright gradients, no color per person.

### Type
- **Plus Jakarta Sans** for words.
- **JetBrains Mono** with fixed-width digits for every rupee figure, UPI ID, payment reference and time, so columns of numbers line up.
- Section and card labels are tiny capitals.
- Rupees are shown the Indian way: ₹1,23,456.50.

### Controls
- **Tactile main buttons**: crisp corners with a hard ledge underneath that sinks when pressed.
- **Slide to confirm** for the two actions that matter most: marking a UPI payment as paid/received, and saving an AI-drafted expense.
- **Floating bottom dock** on smoked glass: Home, Groups, Friends, Settings, with the **microphone raised in the middle inside a thin gold ring**.
- **Sheets** that rise from the bottom for short tasks (add income, edit a card, confirm a delete), over a smoked scrim.
- **Status pills**: Synced, Pending, AI draft, Voice, Receipt.
- **People** are shown as plain initials tiles.
- **Undo** message at the bottom after a delete, for 6 seconds, instead of "Are you sure?" pop-ups.
- Loading shows a shimmer in the shape of what is coming, not a spinner.
- Buttons and rows are at least 44 px tall for thumbs.

---

## 3. Screens

### Bottom dock
| Tab | What is on it |
| --- | --- |
| **Home** | Your net balance (what you are owed minus what you owe), sync status, filter All / Just me / Shared, recent expenses with badges, pending payments to confirm, backup reminder, credit card savings card, camera button for a bill photo |
| **Groups** | Your groups with each one's balance; open a group for expenses, balances, members, settle up and a shareable summary |
| **Microphone** (middle) | Speak an expense |
| **Friends** | One total per friend across all groups, friend requests, add a friend |
| **Settings** | Profile, your UPI ID, appearance, language, your lists, reminders, app lock, AI model, backup, export, privacy, terms, delete account |

### Other screens
| Screen | Purpose |
| --- | --- |
| Welcome | Name, language choice, "I have a backup" |
| Add chooser | Speak, type, bill photo, or fill the form |
| Speak an expense | Live words on top, draft card filling in underneath |
| Quick type | Type one line such as "450 dinner with Rohan" |
| Bill photo | Photograph or pick a bill to get a draft |
| Expense form | Amount, description, category, payer, date, group, four split types, split by items, repeat, duplicate |
| Group | Expenses, balances, members, simplify debts, trip dates, share summary |
| Settle up / UPI | Pay or request with amount filled in, QR code, copy UPI ID, "Did it go through?" |
| Friend | Everything between you and one friend, settle the lot |
| Add friend | Invite link and QR, or exact @username / email / phone |
| Invite | Opens from an invite link |
| Insights | Spending by category and month, budgets, income vs spending, credit card savings |
| Ask your money | Chat with questions about your own spending |
| Credit cards | Tick the cards you have, add or edit a card |
| People, Ways to pay, Categories, Budgets, Repeating expenses, Income, Search | Your lists |
| Backup and export | Locked backup file, Google Drive backup, spreadsheet export and import |
| On-device AI | Download or remove the AI model |
| Sign in, Profile, Delete account | Account |
| Privacy policy | Shown inside the app |

### Website (public pages only)
`/privacy-policy`, `/terms`, `/delete-account`, `/invite/…`. The live site is behind the app right now and needs publishing again.

---

## 4. Features

### 4.1 Adding an expense
| Feature | What it does | Status |
| --- | --- | --- |
| **Speak an expense** | Say "I paid 1200 for dinner, split between Rohan and Priya". Amount, what for, category, who paid, who shares it, group and date fill in as you speak. Slide to save, or "Edit details". | Works in the preview with a written example. **Needs a real phone** for a real voice. |
| Names it does not know | A name not in your book, or not in the chosen group, is flagged and blocks saving until fixed. | Works in the preview |
| Quick type | One typed line in English or Hinglish becomes a draft. | Works in the preview |
| Bill photo | A photo becomes a draft to review, with the category and the bill's lines filled in for split by items when the server reads them. | Sample bill works in the preview; needs a real phone and your server |
| Form | Full manual entry. | Works in the preview |
| Split types | Equal, exact amounts, percent, shares. Always adds up to the paisa. | Works in the preview, tested |
| Split by items | Each line shared by who had it; tax and tip spread in proportion. | Tested |
| Repeating expenses | Weekly, monthly, yearly; missed ones are written when the app next opens; pause and resume. | Tested |
| Duplicate | Copy an old expense as a new one. | Built |

Nothing an AI or the microphone drafts is saved until you confirm it.

### 4.2 Groups, friends and balances
| Feature | What it does | Status |
| --- | --- | --- |
| Groups | Members, expenses, balances worked out live (never stored). | Works in the preview |
| Simplify debts | Fewest payments to settle a group; off by default. | Tested |
| Trip mode | Dates on a group, with a trip total. | Built |
| Share summary | Send a group's summary as a message. | Needs a real phone |
| Friend totals | One figure per friend across every group. | Works in the preview |
| Friends with accounts | Invite by link or QR, or find by exact @username, email or phone. No open list of users. | Stand-in data |
| Guests | A friend without the app is still a person in your book. | Works in the preview |

### 4.3 UPI
| Feature | What it does | Status |
| --- | --- | --- |
| Pay | Opens your UPI app with the friend, amount and note filled in. | Needs a real phone |
| Request | Shows a QR code and a message with your UPI ID. | Works in the preview |
| Manual confirmation | Paisa cannot see whether a payment went through, so it asks "Did it go through?" and records it only on yes, with Undo. | Works in the preview |
| Waiting payments | A payment to a friend with an account waits until they confirm on their phone. | Stand-in data |
| Payment screenshot | Reads the reference number from a screenshot. | Stand-in data |
| UPI IDs | Optional on you and on every friend. | Works in the preview |

### 4.4 Credit cards
| Feature | What it does | Status |
| --- | --- | --- |
| Tick your cards | Choose from a starter list of 10 Indian cards. **No card number, expiry, CVV or PIN is ever asked for.** | Works in the preview |
| **Add your own card** (new) | "Add a card that is not listed": type the name, bank, percent back on most spending, and any higher or lower rate for eating out, groceries, transport, bills, shopping, entertainment, travel. It is ticked straight away. | Works in the preview |
| **Edit a card** (new) | The pencil on any row changes its rates. A listed card can be set back to the listed rates; a card you added can be removed, with Undo. | Works in the preview |
| "You would have saved" | For the month: what your cards could have given back on what you paid, which card to use for what, and what each card alone would have given. | Works in the preview |
| Suggested card | The one card you do not have that would add the most. | Works in the preview |
| Where it shows | Home card, Insights, and under the card list. Always with a note that figures are estimates. | Works in the preview |

Rules: the whole bill you paid counts (not just your share); rent is left out; the starter list's rates are **my estimates and have not been checked against the banks**.

### 4.5 Money view
- **Settings → Month starts on** (upcoming after beta.2): choose a day from 1 to 31. The default is 1. Day 25 groups 25 November through 24 December. Day 31 starts on February’s last day, then on 31 March. Switching days regroups past reports without moving transactions, changing balances or rescheduling recurring expenses.
- **Home and Insights**: spending by category and reporting month counts your share. The previous/next controls, six-month chart, comparisons and card estimates use the same dates. Card estimates still count eligible bills you paid in full.
- **Budgets**: per category per reporting month; fine under 80%, warning from 80%, over from 100%.
- **Income**: income received in the same period minus your share of spending.
- **Search** across expenses.
- **Ask your money**: “this month” and “last month” follow the chosen day. A named month means the period starting in that calendar month, even when payday is still ahead. Day, week and rolling-day questions keep their usual dates. The app computes all figures and rejects unsupported numbers in AI text.

The start day belongs to the local book. A new book can inherit it on the same phone. Account sync and backup files omit it, and restoring keeps the receiving phone’s choice. Changing only the day does not trigger a Drive upload. No salary amount, bank connection or server change is needed.

### 4.6 AI on the phone
- Speech is turned into words by the phone itself. No audio leaves the phone.
- The app's own rules read the sentence. An optional downloadable model (the small one you chose, about 0.4 GB) may only fill gaps afterwards.
- Everything works without downloading the model.
- Status: **needs a real phone**.

### 4.7 Safety, backup and account
| Feature | What it does | Status |
| --- | --- | --- |
| App lock | Fingerprint or screen lock when the app opens. | Needs a real phone |
| Locked backup file | A passphrase-locked file you save yourself; reminder after 30 days. | Works in the preview; saving needs a real phone |
| Google Drive backup | Daily locked backup to a visible "Paisa Backups" folder in your own Drive, straight from the phone. | Built but **switched off** until you give the Google sign-in ID |
| Spreadsheet export / import | Export everything; import rows as your own expenses, with undo. | Tested |
| Reminders | Money owed after 14 days then weekly. If you spent money, the summary is scheduled for 9 am local time on the next month start. Tap it to open the period just ended in Insights. Both are off until enabled. | Planning tested; delivery and taps need a real phone |
| Sign in, profile | Account for friends and sync. | Stand-in data |
| Delete account and all data | In the app and on the website. | Stand-in data |
| Offline | Everything is saved on the phone first and sent to the server afterwards; a sync line shows the state. | Stand-in data |
| Two-way sync | Changes made by friends, or on your other phone, come down after sign-in, when the app opens or returns, and when you pull down on Home or Groups. Your own unsent changes are never overwritten. | Rules tested; needs your server to try for real |
| Staying signed in | An expired sign-in is renewed quietly once before asking you to sign in again. | Rules tested; needs your server |

---

## 5. Ready for your FastAPI server

- The server now exists in the `apps/backend/` folder of the code (FastAPI). Its own tests pass, and a browser copy of the app was tried against it on 24 Dec: sign-up, an expense reaching the server, a friend request by exact email, and a second phone receiving it all. It is not hosted yet, and an installed Android app has not talked to it.
- Forgot password: the sign-in screen asks the server to email a link; the link opens the website's new-password page. It needs an email service set on the server. Sign-in locks for 15 minutes after 8 wrong passwords.
- Bill photos and payment screenshots are read by an AI model that runs on your own server, not by an outside AI service.
- Every call to the server goes through one file in the app, with one switch that keeps the whole app on stand-in data until the server's address is set.
- The full list of endpoints the app expects is in the API contract document.
- The card list can be served from the server (`GET /api/v1/card-offers`); the app falls back to its built-in list.
- Cards people add themselves stay on the phone today. A way to send them to you so the shared list can grow is described in the contract but **not built**.

---

## 6. Not done yet

**Waiting on you**
- Where the FastAPI server (`apps/backend/`) is hosted, and its address for the app.
- The Google sign-in ID (switches on Google sign-in and the Drive backup).
- Publishing the website again so the latest policy pages are live.
- A fresh install and a try on a real Android phone.
- A qualified read of the terms and privacy policy, and a Hindi speaker's read of the Hindi wording.

**Still to build**
- Checked reward rates for the starter card list.
- Sending cards people add to the server.
- The signing fingerprint that lets invite links open straight in the app (`docs/android-app-links.md`).
