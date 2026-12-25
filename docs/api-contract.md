# Paisa — what the app expects from the FastAPI server (v5, 25 Dec 2026)

This is the contract the phone app (`apps/android/services/api.ts`) and the website (`src/services/api.ts`) speak. Build the server to it and the app works without code changes.

The server is in `apps/backend/` in this repository. Where this contract leaves a choice open, `apps/backend/README.md` says which way the server went.

**Changed in v2** (each is marked **v2** below): two-way pull sync, `refresh_token` and `POST /auth/refresh`, new fields on synced expenses and groups, `updated_at` on every synced record, `category` and `line_items` on the bill-photo draft, and a lookup answer with no `upi_vpa`.

**Changed in v5 (25 Dec 2026)**: `terms_accepted_at` on the user, `POST /users/me/accept-terms`, and a `403` from sync, friend requests and invites until the terms are accepted; `POST /friends/block` and `/friends/unblock` for accepted friends; `POST /users/me/reports`; `GET /ai/capabilities`; the owner-only deletion/report queues under `/api/v1/admin` (not used by the app); and `429` ceilings on sign-up, lookup, friend requests, invites, reports and website deletion requests. All additive: older clients keep working, except that syncing waits for terms acceptance.

**Changed in v6 (25 Dec 2026)**: Clerk as a second sign-in provider. `POST /auth/clerk` exchanges a Clerk session token for a Paisa session (**v6** rows below), `user` gains `clerk_id`, and `/auth/reauth` accepts `clerk_token`. Dormant until `CLERK_JWKS_URL` is set on the server and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` in the app build.

## Switching the app from demo mode to your server
- Phone app and website: the server's address is `SERVER_ADDRESS` in `apps/android/services/config.ts` and in `src/lib/site.ts` (https, no trailing slash; today `https://paisa-server.vercel.app`). `EXPO_PUBLIC_API_BASE_URL` and `VITE_API_BASE_URL` win over it.
- Phone app, from the environment: `EXPO_PUBLIC_API_BASE_URL` is the same address. `EXPO_PUBLIC_USE_MOCK_API=true` forces demo mode back on.
- Website: set `VITE_API_BASE_URL` (and `VITE_USE_MOCK_API=true` to force demo mode).
- Invite links are built from `EXPO_PUBLIC_INVITE_BASE_URL`, which defaults to the published website.

## Rules for every request
- JSON in and out, `snake_case` field names.
- Money is always an integer in minor units (paise): `amount_minor`, `owed_minor`. Never a decimal.
- Times are ISO-8601 UTC strings (`2026-12-24T13:05:00.000Z`); days are `YYYY-MM-DD`.
- `Authorization: Bearer <access_token>` on every request after sign-in.
- Every write (`POST`, `PUT`, `PATCH`, `DELETE`) carries a client-made UUIDv7 in the `Idempotency-Key` header and as `idempotency_key` in the body (or as a form field on uploads). The same key means the same write: apply it once and answer the same way again. **A request retried after a token refresh carries the same key.**
- Errors: `401` access token missing or expired, `403` terms not yet accepted (**v5**, with `detail`), `404` not found, `409` already done, `400`/`422` not accepted, `429` too many tries (with `detail`), anything else is shown as a server problem. For `400`, `403`, `409`, `422` and `429` the app shows `detail` when it is a plain string, so write it for the person using the app.
- The server holds the AI keys. The app never has them.

## Sign-in
| Method and path | Body | Answer |
|---|---|---|
| `POST /api/v1/auth/signup` | `email`, `password`, `display_name`, **v5** `terms_accepted` (true when the person ticked the box) | **v2** `{ access_token, refresh_token, user }` |
| `POST /api/v1/auth/login` | `email`, `password` | **v2** `{ access_token, refresh_token, user }` |
| **v6** `POST /api/v1/auth/clerk` | `token` (a Clerk session token from the phone), `terms_accepted` | `{ access_token, refresh_token, user }`. The server verifies the token against Clerk's JWKS (`CLERK_JWKS_URL`), finds or links the account by `clerk_id` / verified email, else creates it (`provider: "clerk"`) |
| **v2** `POST /api/v1/auth/refresh` | `refresh_token` (no `Authorization` header, no idempotency key) | `{ access_token, refresh_token }` |
| `POST /api/v1/auth/logout` | **v2** `refresh_token` (so you can end it) | `204` |
| `POST /api/v1/auth/reauth` | `password` or `clerk_token` | `{ reauth_token }`, short-lived |
| **v3** `POST /api/v1/auth/password-reset` | `email` | `204` whether or not the address has an account. `400` with `detail` while the server has no email set up |
| **v3** `POST /api/v1/auth/password-reset/confirm` (called by the website's `/reset-password/<token>` page) | `token`, `password` | `204`; `400` when the link is expired or used |
| **v4** `POST /api/v1/auth/verify-email` (signed in) | — | `204` (also when already confirmed). `400` with `detail` while the server has no email set up; `429` over the hourly limit |
| **v4** `POST /api/v1/auth/verify-email/confirm` (called by the website's `/verify-email/<token>` page) | `token` | `204`; `400` when the link is expired or used |

**v3 (24 Dec, evening):** the two password-reset rows above, and `POST /auth/login` answers **`429`** with `detail` after 8 wrong passwords for one email address within 15 minutes. The app shows the `detail` of a `429` like it does for `400`.

**v4 (24 Dec, night):** the two email-verification rows above. `email_verified` is true once the person opened the link in a confirmation email. A false value never blocks sign-in.

`user` is `{ id, email, display_name, username, upi_vpa, provider, email_verified, terms_accepted_at, clerk_id }` with `provider` `"email"`, `"clerk"`, or legacy `"google"` (for older rows created before direct Google sign-in was removed; clients calling the removed `POST /api/v1/auth/google` must upgrade). **v5:** `terms_accepted_at` is when the person accepted the terms, or `null` until they have. **v6:** `clerk_id` is the Clerk user id or `null`; `CLERK_JWKS_URL` and `CLERK_SECRET_KEY` are required together on the server when enabling `POST /api/v1/auth/clerk`, and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` is passed at app build time.

### Silent token refresh (v2)
- The phone keeps `access_token` and `refresh_token` together in its protected storage.
- When any signed-in request answers **`401`**, the app calls `POST /auth/refresh` once, then sends the same request one more time with the new access token. Requests refused at the same moment share one refresh.
- `/auth/refresh` answering `2xx` without a `refresh_token` is fine: the app keeps the one it has (no rotation). Sending a new one rotates it.
- `/auth/refresh` answering any `4xx` means the refresh token is no longer good: the person is signed out on the phone. A `5xx`, or no connection, does **not** sign them out.
- A second `401` on the retried request signs the person out.
- A sign-in saved before this change has no refresh token; its first `401` signs the person out, as before.
- `signup`, `login` and `logout` are never refreshed or retried. A wrong email or password there may be `401` or `400`; `detail` is shown either way.
- **Wrong password on `/auth/reauth` must be `400` (with `detail`), not `401`**: a `401` there is treated like any other expired access token.

## The signed-in person
| Method and path | Notes |
|---|---|
| `GET /api/v1/users/me` | `user` |
| `PATCH /api/v1/users/me` | `display_name`, `username` (3–30 of a–z, 0–9, `_`; `409` if taken), `upi_vpa`. Answer: `user` |
| `GET /api/v1/users/me/export` | `text/csv` |
| `POST /api/v1/users/me/accept-terms` | **v5:** records terms acceptance (idempotent). Answer: `user` | 
| `POST /api/v1/users/me/reports` | **v5:** `target_user_id` (or null), `kind` (`user`\|`expense`\|`settlement`\|`group`), `reference_id` (or null), `details` (or null). `201 { received, id }`; `429` over the daily limit |
| `DELETE /api/v1/users/me/ai-history` | Removes anything kept from bill and screenshot reading (voice is read on the phone and never sent). `204` |
| `DELETE /api/v1/users/me` | Needs the `X-Reauth-Token` header. Hard-delete name, email, username, UPI ID, personal expenses, friends, invites, media. In shared groups keep the records and show the person as "Deleted user". `204` |

`upi_vpa` may be returned only to accepted friends and people in a group with the person.

## Sync

### Sending the phone's records (push)
`PUT /api/v1/sync/{collection}/{id}` with the record as the body. `collection` is `people`, `groups`, `expenses` or `settlements`. The phone sends them in that order, one at a time. `"deleted": true` means the record was deleted on the phone. Every body also carries `id` and `idempotency_key`. **v5:** the caller must have accepted the terms, or the push answers `403` with `detail` (the records stay drafts on the phone).

**v2: every record now carries `updated_at`**, the time it last changed on the phone.

| Collection | Fields |
|---|---|
| `people` | `id`, `display_name`, `is_me`, `is_guest`, `linked_user_id`, `upi_vpa`, **v2** `updated_at`, `deleted` |
| `groups` | `id`, `name`, `emoji`, `simplify_debts`, `archived`, `member_ids`, **v2** `trip_start_date`, **v2** `trip_end_date`, **v2** `updated_at`, `deleted` |
| `expenses` | `id`, `group_id`, `title`, `amount_minor`, `currency`, `payer_id`, `split_method`, `shares`, `date`, `note`, `source`, **v2** `category`, **v2** `items`, **v2** `updated_at`, `deleted` |
| `settlements` | `id`, `group_id`, `from_id`, `to_id`, `amount_minor`, `currency`, `status`, `utr`, `date`, `note`, **v2** `updated_at`, `deleted` |

- `people`: a guest (shadow member) has `is_guest: true` and no `linked_user_id`. **The record with `is_me: true` is the caller**, whatever `id` the phone gives it.
- `groups.trip_start_date`, `trip_end_date`: `YYYY-MM-DD` or `null`; both `null` for an ordinary group.
- `expenses.group_id`: **`null` for a personal expense.**
- `expenses.split_method`: `equal`, `exact`, `percentage`, `shares`.
- `expenses.shares`: `[{ member_id, owed_minor, split_value }]`. `owed_minor` always adds up to `amount_minor`.
- `expenses.source`: `manual`, `voice`, `receipt`, `chat`, `import`, `recurring`.
- `expenses.category`: the category's **name** as a string (for example `"Food & Drink"`), or `null`.
- `expenses.items`: `null`, or for a split by items `[{ name, amount_minor, member_ids }]` (who had each line).
- `settlements.status`: `PENDING_CONFIRMATION`, `CONFIRMED`, `NOT_RECEIVED`.

### Bringing down what changed (pull) — v2
`GET /api/v1/sync/pull?since=<cursor>`

```json
{
  "cursor": "opaque string, sent back as `since` next time",
  "people": [SyncPerson],
  "groups": [SyncGroup],
  "expenses": [SyncExpense],
  "settlements": [SyncSettlement],
  "has_more": false
}
```

- Without `since` (first pull after sign-in, or on a new phone): everything the caller can see. With it: only what changed after that cursor.
- `cursor` is yours to define (a timestamp, a sequence number); the phone only stores it and sends it back.
- `has_more: true` makes the phone ask again at once with the new cursor (up to 50 pages in one go).
- **Each record has exactly the shape of its push body above**, with `updated_at` as the server recorded it and `deleted: true` for something removed. `SyncPerson` may also carry `username`.
- **Ids are scoped to the viewer.** The server translates shared records so that every `payer_id`, `member_id`, `member_ids`, `from_id` and `to_id` in a page refers to a `people` record this caller has or is being sent. Send a person before (or in the same page as) the records that mention them.
  - The caller's own person comes with `is_me: true`. The phone puts it on the "me" it already has, whatever `id` you send, and remembers the pairing.
  - A friend with an account comes with `linked_user_id`. If the phone already has a person linked to that user, your record lands on that person; otherwise a new person is added under your `id`.
- A personal expense comes with `group_id: null`.

What the phone does with a page (`apps/android/lib/paisa/sync/pull.ts`, tested in `apps/android/lib/paisa/__tests__/pull.test.ts`):
- Upserts each record by id. `deleted: true` hides it; a deleted record the phone never had is ignored.
- **Never overwrites a record that has an unsent change on the phone.** The phone's version is pushed, and comes back on a later pull.
- Refuses, whole, an expense or payment that names an unknown person or group, has a non-integer or non-positive amount, or whose shares do not add up to the amount.
- Leaves `category` and `items` as they are on the phone when the field is missing from the record; `null` clears them. A category name the phone does not have is added to its list.
- Marks what it wrote as already sent, so it is not pushed straight back.

When the phone pulls: after sign-in, when the app opens, each time it comes to the foreground, and on pull-to-refresh on Home and Groups. It pushes first on pull-to-refresh.

Left to you: when two phones change the same record, the last push wins on the server. If you prefer to keep the newer `updated_at`, do that on the server and answer `2xx`; the phone will receive the kept version on its next pull.

### Payments waiting for me
`GET /api/v1/settlements/incoming` → payments other people say they made to me and I have not answered: `[{ id, group_id, from_user_id, amount_minor, date, utr }]`. The app shows each as a "Confirm payment received / Not received" card, and sends my answer back as a `settlements` record with the new `status`. The same payments may also arrive through pull; the phone keeps one copy.

## Reading bills and payment screenshots
Both are `multipart/form-data` uploads. Discard the file as soon as it has been read.

| Method and path | Form fields | Answer |
|---|---|---|
| `GET /api/v1/ai/capabilities` | — (no sign-in needed) | **v5** `{ receipt_reading, screenshot_reading }`: whether reading is switched on, so the app can say so before asking for a photo |
| `POST /api/v1/ai/parse-receipt` | `image` (jpeg), `group_id` | draft |
| `POST /api/v1/ai/parse-upi-screenshot` | `image` (jpeg) | `{ amount_minor, utr }`, either may be null; `utr` is 12 digits |
| `POST /api/v1/ai/parse-voice` | `audio` (m4a), `group_id`, `member_names` (JSON list) | draft. **Not called by the app**: speech is read on the phone. Kept in the typed layer in case you want it later |

A draft is `{ title, amount_minor, currency, payer, split_method, participants, group_id, date, category, line_items }`.
- `payer` and `participants` are names as read (`"me"` for the person); anything not understood is `null` (or an empty list).
- **v2** `category`: optional, a category name or `null`. The form pre-selects it when the phone has a category with that name (case does not matter).
- **v2** `line_items`: optional, `[{ name, amount_minor }]`. The form's "Split by items" opens with these lines, each starting with everyone in the group; the person says who had what. Lines without a name or with an amount that is not a whole number above zero are dropped.
- The app never saves a draft: it opens it in the form for the person to check and confirm.

## Friends (no open directory)
| Method and path | Notes |
|---|---|
| `GET /api/v1/friends` | Accepted friends: `[{ user_id, display_name, username, upi_vpa }]` |
| `GET /api/v1/friends/requests` | `[{ id, direction, user, created_at }]`, `direction` `incoming` or `outgoing`. **v2** `user` is a `LookupUser` |
| `GET /api/v1/users/lookup?q=` | Exact match only on a whole `@username`, email or phone. **v2** One `LookupUser`, or `404`. Never partial matches or suggestions |
| `POST /api/v1/friends/requests` | `user_id` → `{ id, user, created_at }`. **v2** `user` is a `LookupUser` |
| `POST /api/v1/friends/requests/{id}/accept` \| `decline` \| `block` | `{ friend }`: the full friend object with `upi_vpa` when accepted, otherwise `null` |
| `DELETE /api/v1/friends/requests/{id}` | Cancel a request I sent |
| `POST /api/v1/friends/block` | **v5:** `user_id` → `{ blocked: true }`. Blocks an accepted friend or anyone else: no new requests or invites either way, lookups hide them, a blocked person's invite claim is refused. Shared records and balances stay as recorded |
| `POST /api/v1/friends/unblock` | **v5:** `user_id` → `{ blocked: false }`. Only the person who blocked can lift it; otherwise `404` |

**v2 `LookupUser` is `{ user_id, display_name, username }` and has no `upi_vpa`.** A UPI ID is only ever sent for an accepted friend (`GET /friends`, the answer to `accept`, an invite claim) or a person in a group with the caller (pull). If a lookup or a request does send `upi_vpa`, the app drops it.

## Invites
| Method and path | Notes |
|---|---|
| `POST /api/v1/invites` | `kind` (`friend` or `group`), `group_id` → `{ token, kind, group_id, expires_at }`. The link is `<website>/invite/{token}` |
| `GET /api/v1/invites/{token}` | Works without sign-in (the website shows it). `{ token, kind, inviter_name, group_id, group_name, member_count, guest_slots: [{ id, name }], expires_at, mine }`. `404` when expired |
| `POST /api/v1/invites/{token}/claim` | `guest_id` (the guest slot being taken over, or null) → `{ friend, group_id, claimed_guest_id }` |

Opening an invite link straight in the app needs Android App Links: see `docs/android-app-links.md`.

## Credit card list
| Endpoint | Auth | Returns |
| --- | --- | --- |
| `GET /api/v1/card-offers` | none | `[{ id, bank, name, base_percent, percents, where }]` |

- `base_percent`: percent back on ordinary spending (e.g. `1.5`).
- `percents`: an object keyed by kind of spending, only where the rate differs from the base. Keys: `dining`, `groceries`, `transport`, `bills`, `shopping`, `entertainment`, `travel`, `other`.
- `where`: one plain sentence with the condition behind the higher rates.
- The app ships with a built-in starter list and replaces it with this response when it arrives; an empty list or an error keeps the built-in one. Keep `id` values stable: the phone stores the ids the person ticked.
- Which cards a person ticked stays on the phone. Cards they typed in themselves stay on the phone too, except the name, bank and rates of one they offer to the shared list (below). No card number, expiry, CVV or PIN exists anywhere in the app.
- **v4:** `POST /api/v1/card-offers/suggestions` taking `{ bank, name, base_percent, percents }`; signed in, `204`. The phone offers a card the person typed in, once per card, with name and rates only. Rates are cleaned on the server (unknown kinds and rates equal to the base are dropped); `429` over the per-day limit. Suggestions wait for a person's review before they join the list.

## Website only
- `POST /api/v1/account-deletion-requests` with `email`, `username`, `reason`, no sign-in. **v5:** only recorded — the owner confirms identity with the requester, then fulfils it (below). `429` after 3 requests for one address in an hour. Until the website has a server address, the page hands the request over to email instead.
- **v2** The website's API layer has the same `POST /auth/refresh` and single retry on `401`. No page signs anyone in today, so it holds no tokens; it is there for when one does.

## Owner only (v5)
`X-Admin-Token: <ADMIN_TOKEN>` header. When `ADMIN_TOKEN` is not set on the server, every one of these answers `404`. The app never calls them. The working process is in `docs/beta-operations.md`.

| Method and path | Notes |
|---|---|
| `GET /api/v1/admin/deletion-requests?status=pending` | The website deletion queue |
| `POST /api/v1/admin/deletion-requests/{id}/fulfill` | Deletes the named account with the same rules as `DELETE /users/me`; `409` when the username on the request does not match |
| `POST /api/v1/admin/deletion-requests/{id}/reject` | Marks the request rejected; nothing is deleted |
| `GET /api/v1/admin/reports?status=pending` | Reports waiting for review |
| `POST /api/v1/admin/reports/{id}/resolve` | `{ action: "blocked" \| "dismissed" }`; blocking sets the block between reporter and reported person |
