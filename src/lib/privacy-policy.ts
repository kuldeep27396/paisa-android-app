// Keep in step with apps/android/lib/paisa/privacyPolicy.ts: the app and this page must show the same policy.
export const PRIVACY_CONTACT = 'kuldeep.pal.eng@gmail.com';
export const PRIVACY_UPDATED = '25 December 2026';

/** The same policy the store listing links to. Each entry is a heading and its paragraphs. */
export const PRIVACY_POLICY: readonly { title: string; body: readonly string[] }[] = [
  {
    title: "The short version",
    body: [
      "Paisa works on your phone without an account. If you create an account, the people, groups, expenses and payments you enter are also kept on Paisa's server, so that friends can share groups with you and confirm payments.",
      "There are no ads, no analytics and no tracking. We do not sell your data. You can export your data or delete your account at any time, in the app or on the web.",
    ],
  },
  {
    title: "Without an account",
    body: [
      "Your name, the people and groups you add, expenses, payments, budgets and settings are saved in the app's private storage on your phone. Your phone protects that storage from other apps. Nothing is sent to our server until you sign in.",
      "Paisa is left out of your phone's automatic cloud backup, so this data is not copied to a cloud account unless you turn on the Google Drive backup yourself.",
    ],
  },
  {
    title: "Your account",
    body: [
      "To create an account you give an email address, a name and a password, or you sign in through our sign-in provider (email code or Google), in which case it tells us your name and email address. Your password is never kept in readable form. If you forget your password, we email you a link to choose a new one; that email is delivered through an email service, which sees your email address and nothing else.",
      "You can add an @username and a UPI ID to your profile. Both are optional.",
      "Your sign-in is kept in your phone's protected storage so you stay signed in. Signing out removes it from the phone; your records stay on the phone.",
    ],
  },
  {
    title: "What is kept on the server",
    body: [
      "Once you are signed in, the app sends the server the people and groups you add, your expenses and how they are split, your payments and whether they are confirmed, your friends, and the invites you make. Budgets, ways to pay, categories, income, reminders and app settings stay on your phone.",
      "A guest is someone you add by name alone. Their name, and a UPI ID if you type one in, are stored with your records. Add only people who would expect you to.",
      "The server is run for Paisa on Vercel, in its Mumbai region (India), and the database on Neon, in its Singapore region. Those companies provide the machines; only the developer can read what is stored.",
    ],
  },
  {
    title: "What other people can see",
    body: [
      "Paisa has no directory of users to browse or search. Someone can find you only with an invite link or QR code you gave them, or by typing your whole @username or email address exactly.",
      "Friends you have accepted, and people in a group with you, can see your name, your @username and your UPI ID, and the expenses and payments in the groups you share. Nobody else can.",
      "An invite link works for a limited time and for whoever opens it, so send it only to the person you mean.",
    ],
  },
  {
    title: "Voice",
    body: [
      "When you speak an expense, Paisa uses the microphone only after you tap the microphone button and only until you stop. Your phone itself turns your speech into text: the sound is not recorded, not kept and not sent to any server. Paisa reads that text on your phone to fill in a draft of the expense, including who it is split between. The draft is shown to you to check, and nothing is saved until you confirm it.",
      "On the screen where you type an expense, the microphone button turns your speech into text on your phone itself, and that sound is not sent anywhere.",
    ],
  },
  {
    title: "Camera, bill photos and payment screenshots",
    body: [
      "Paisa uses the camera only when you tap \"Take a photo\", and opens your phone's photo picker when you tap \"Choose a photo\". In app builds that include on-device text recognition, Paisa reads bill photos and payment screenshots directly on your phone without uploading them.",
      "If on-device reading cannot read a photo and server reading is enabled, Paisa asks before uploading that specific photo to the server. Approved photos are sent only to be read by an AI model running on Paisa's own server (never an outside AI service) and are discarded right after. A bill photo you attach to an expense is kept in the app's private storage on your phone. Temporary payment screenshot copies are deleted right after reading or cancellation. You can clear anything the server kept from past readings in Settings, under \"Clear photo reading history\". Voice is never sent to the server, so there is no voice history to clear.",
    ],
  },
  {
    title: "Credit cards",
    body: [
      "You can tick which credit cards you have, so that Paisa can estimate what they would have given back on the expenses you paid for. Paisa keeps only the names of the cards you ticked, and the name and reward rates of any card you type in yourself. It never asks for or stores a card number, expiry date, CVV or PIN, and it does not connect to your bank or your card.",
      "If you add a card that the shared list does not have, Paisa may send its name, bank and reward rates to the server, so the shared list can grow. Nothing else goes with it, and Paisa never sends a card number, expiry date, CVV or PIN.",
      "If you use credit card bill review, statement PDFs and passwords stay strictly on your phone and are never uploaded or saved. Confirmed bill summaries (card reference, billing period, due date, total due, minimum due, fees and interest only) stay on your phone by default, are left out of file, Drive and cloud backups, and sync privately to your account only if you turn on private bill-summary sync.",
      "The estimates are worked out on your phone from typical reward rates. They leave out monthly limits and offer conditions, so they are a guide and not financial advice. Paisa is not paid by any bank for the cards it shows or suggests.",
    ],
  },
  {
    title: "UPI payments",
    body: [
      "When you choose to pay, Paisa hands the UPI ID, the amount and a short note to the UPI app on your phone, and the payment happens there. Paisa never sees your bank details or UPI PIN and cannot tell whether a payment went through.",
      "A payment is therefore written down as waiting until it is confirmed: by you when you paid a guest, or by your friend on their own phone when they have an account. If you add a screenshot of the payment, the 12-digit UPI reference read from it is kept with the payment.",
      "When you ask someone to pay you, your UPI ID and the amount are in the QR code or message that you choose to show or send.",
    ],
  },
  {
    title: "The optional AI model",
    body: [
      "On supported app builds, Paisa may download one small local AI model file from huggingface.co in the background over Wi-Fi by default. As with any download, that website sees your IP address; nothing about you or your expenses is sent with the request.",
      "The model runs on your phone. It only sees the sentence you typed or said (or text read from a bill on your phone) and figures the app has already worked out. You can delete it at any time in Settings; deleting opts out so it is not downloaded again unless you ask for it.",
    ],
  },
  {
    title: "Fingerprint and screen lock",
    body: [
      "App lock uses your phone's own unlock prompt. Paisa is only told whether it succeeded. It never sees or stores your fingerprint, face or PIN.",
    ],
  },
  {
    title: "Reminders",
    body: [
      "If you turn them on, Paisa shows reminders about money friends owe you and a monthly spending summary. They are planned by the app on your phone using your phone's own notification system, and the server is not involved. You can turn them off in the app or in your phone's settings.",
    ],
  },
  {
    title: "Backups and exports",
    body: [
      "A backup or spreadsheet export leaves your phone only when you create it and choose where to send it. The same is true of a group summary you choose to send to friends. A spreadsheet you bring in is read on your phone. You can protect a backup with a passphrase; without one, anyone who has the file can read it.",
      "If managed encrypted cloud backup is turned on in a future release and you opt in, Paisa uploads only passphrase-locked backup files (AES-256-GCM) to private cloud storage (keeping the newest three snapshots per account). Paisa never receives your passphrase and cannot unlock those files. Confirmed credit card bill summaries and bill photos are excluded from backups.",
    ],
  },
  {
    title: "Google Drive backup (optional)",
    body: [
      "Google Drive backup is off unless you turn it on. When you do, you sign in to Google in your phone's browser and choose a passphrase. Paisa never sees your Google password.",
      "About once a day, when something has changed, Paisa locks a copy of your groups, expenses, payments, budgets and settings with your passphrase and saves it as one file in a folder named \"Paisa Backups\" in your own Google Drive. It goes straight from your phone to Google, not through our server, and without your passphrase neither Google nor we can read it. Bill photos are not included.",
      "Paisa asks Google only for permission to see and change the files it created itself. It cannot see anything else in your Drive. You can turn the backup off at any time in the app. The file already in your Drive stays there until you delete it, and counts towards your Drive storage. Google handles what is stored in your Drive under its own privacy policy.",
    ],
  },
  {
    title: "Signing in with Clerk (optional)",
    body: [
      "Paisa also offers signing in through Clerk, a sign-in service run by Clerk, Inc. If you use it — with an email code, Google, or a Clerk password — your email address and sign-in activity are processed by Clerk solely to prove who you are, and Paisa's server receives your Clerk user ID and email address to link your Paisa account. Clerk sign-in is optional: the built-in email-and-password sign-in remains available, and no Clerk data is collected unless you choose it.",
    ],
  },
  {
    title: "Sharing and selling",
    body: [
      "We do not sell your data and do not use it for advertising. It is shared only with the friends and group members described above, and where the law requires it.",
    ],
  },
  {
    title: "Exporting and deleting your data",
    body: [
      "In Settings you can export your data as a spreadsheet file, clear the photo reading history, and delete your account. Before deleting, the app asks you to sign in once more so that nobody else can do it.",
      "Deleting your account removes your name, email address, @username and UPI ID, your personal expenses, your friends list and invites, and any photos. Expenses and payments in groups you shared stay for the other people in them, because they are their records too; your part is shown as \"Deleted user\".",
      "If you no longer have the app, you can ask for deletion at /delete-account on this website. Those requests are only recorded at first: we check with you by email, at the account's own address, before anything is deleted, and complete confirmed requests within 30 days. We keep a record that a request was made and how it was handled, with the email address it named, so we can show it was dealt with.",
      "We also keep the date you accepted the Terms, so that syncing was allowed. If you report someone or block them, we keep the report — who reported, who it concerned, what you wrote, and how it was handled — so it can be reviewed. Reports are not shown to other users.",
      "Without an account, uninstalling Paisa or clearing its storage in your phone's settings removes everything.",
    ],
  },
  {
    title: "Children",
    body: [
      "Paisa is not directed at children under 13, and accounts are for adults.",
    ],
  },
  {
    title: "Contact",
    body: [
      `Questions about this policy, or about your data: ${PRIVACY_CONTACT}`,
    ],
  },
  {
    title: "Changes",
    body: [
      "If this policy changes, the new version will be published here with a new date.",
    ],
  },
];
