// Keep in step with src/lib/terms.ts: the app and the website must show the same terms.
import { PRIVACY_CONTACT } from './privacyPolicy';

export const TERMS_UPDATED = "25 December 2026";

/** The terms of use. Each entry is a heading and its paragraphs. */
export const TERMS: readonly { title: string; body: readonly string[] }[] = [
  {
    title: "What Paisa is",
    body: [
      "Paisa is an app for keeping track of what you spend and for splitting shared costs with other people. It is a record-keeping tool. It is not a bank, a wallet or a payment service, and it gives no financial advice.",
    ],
  },
  {
    title: "Your account",
    body: [
      "You can use Paisa on your phone without an account. To add friends, send invites and keep your records on the server you need an account, and before records sync or are shared you accept these terms. Keep your password to yourself, give correct details, and use one account per person. You must be 18 or older to create an account.",
    ],
  },
  {
    title: "Payments happen outside Paisa",
    body: [
      "Paisa never moves money. When you pay someone, your own UPI app makes the payment, under the terms of that app and your bank. Paisa cannot see whether a payment succeeded, and a payment marked as confirmed in Paisa is only what you or your friend told it.",
      "Check the name and UPI ID before you pay. A UPI ID that was typed in by hand may be wrong. We are not responsible for a payment sent to the wrong person or for a dispute between you and someone you split with.",
    ],
  },
  {
    title: "Balances are a record, not a debt",
    body: [
      "The amounts Paisa shows are worked out from what the people in a group entered. They are a shared record to help you settle up. They are not a legal claim, and Paisa does not collect money for anyone.",
    ],
  },
  {
    title: "Voice and photo drafts",
    body: [
      "When you speak an expense or photograph a bill, Paisa makes a draft for you to check. Drafts can be wrong. Nothing is saved until you confirm it, and what you confirm is your responsibility.",
    ],
  },
  {
    title: "Other people's details",
    body: [
      "You may add people by name as guests. Only add people who would expect you to, and do not enter anything about them that you would not want entered about you.",
    ],
  },
  {
    title: "What you may not do",
    body: [
      "Do not use Paisa to harass anyone, to demand money that is not owed, to pretend to be someone else, to try to get at other people's data, or to break the law. We may suspend an account that does.",
    ],
  },
  {
    title: "Reporting and blocking",
    body: [
      "If someone harasses you, or a shared entry is abusive, you can report the person or the entry from inside the app. A report goes to us for review and does not attach your records or messages. We may dismiss a report, or block the reported account from contacting you. We review reports as we can; we cannot promise action within a set time. If anyone is in immediate danger, contact local emergency services.",
      "You can also block a person yourself. Blocking stops new friend requests and invites either way, and stops their UPI ID being shown to you. Expenses and payments already shared stay as recorded, so balances you both rely on do not change, but nothing new is shared through friendship or invites.",
    ],
  },
  {
    title: "Ending your account",
    body: [
      "You can delete your account at any time in the app, or by asking on the account deletion page of this website. What is removed and what stays is described in the privacy policy.",
    ],
  },
  {
    title: "No warranty",
    body: [
      "Paisa is provided as it is. We work to keep it correct and available, but we do not promise that it will be free of mistakes or always reachable. Keep your own backup of anything important; the app can make one for you.",
      "As far as the law allows, we are not liable for losses that come from relying on the amounts shown, from a missed or wrong payment, or from the app being unavailable.",
    ],
  },
  {
    title: "Changes and contact",
    body: [
      "If these terms change, the new version will be published here with a new date. These terms are governed by the laws of India.",
      `Questions: ${PRIVACY_CONTACT}`,
    ],
  },
];
