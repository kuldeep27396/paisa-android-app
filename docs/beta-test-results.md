# Beta test results — installed app ↔ API ↔ database

Started 25 December 2026 during work package 0. Use controlled/disposable test accounts. Do not paste tokens, passwords, database addresses or personal records here. Screenshots go to the owner outside the repository unless they contain made-up data.

Record each attempt as:
`YYYY-MM-DD HH:MM` · build/commit · phone + Android · account · environment (Wi-Fi/offline/data) · steps · visible result · request/result if known · database result · pass/fail/evidence link · follow-up bug

## Package 0 smoke journey

Numbered order: 1 sign-up A on phone 1, 2 add/edit offline expense, 3 add group + one split to B, 4 reconnect and push, 5 install and sign in B on phone 2, 6 pull, 7 make an offline two-person edit on phone 2, 8 reconnect both phones, 9 invite/claim, 10 pending payment and confirmation, 11 token expiry / silent refresh, 12 export, 13 profile/lookup delete/history paths, 14 photo-reader unavailable behavior, 15 logout/switch A/B, 16 deletion.

Keep a table row for every pass and fail, including retries.

| # | Build/commit | Phone / Android | Account | Steps | App/API/DB result | Pass? | Evidence / follow-up |
|---|---|---|---|---|---|---|---|
| 1 | pending current debug APK | Phone 1 | A disposable | Sign up | pending | | |
| 2 | pending current debug APK | Phone 1 | A disposable | Offline add/edit/delete expense | pending | | |
| 3 | pending current debug APK | Phone 1 | A disposable | Group + group split for B | pending | | |
| 4 | pending current debug APK | Phone 1 | A disposable | Reconnect and sync | pending | | |
| 5 | pending current debug APK | Phone 2 | B disposable | Install + sign in | pending | | |
| 6 | pending current debug APK | Phone 2 | B disposable | Pull A's shared records | pending | | |
| 7 | pending current debug APK | Phone 2 | B disposable | Offline edit + reconnect | pending | | |
| 8 | both phones | Both | A and B disposable | Resolve both phones' sync | pending | | |
| 9 | pending current debug APK | Both | A/B disposable | Invite, guest claim, invalid token | pending | | |
| 10 | pending current debug APK | Both | A/B disposable | Pending payment; only receiver confirms | pending | | |
| 11 | pending current debug APK | Phone 1 | A disposable | Access-token expiry, refresh race, failed refresh, repeated request | pending | | |
| 12 | pending current debug APK | Phone 1 | A disposable | Export CSV and backup | pending | | |
| 13 | pending current debug APK | Phone 1 | A disposable | Profile lookup/delete/history calls | pending | | |
| 14 | pending current debug APK | Phone 1 | A disposable | Bill-photo path with reader unavailable | pending | | |
| 15 | pending current debug APK | Phone 1 | A→B→A | Account switch and preserved books | pending | | |
| 16 | pending current debug APK | Phone 1 | B disposable | In-app and web deletion requests on disposable account | pending | | |

## Failures being named

| Bug ID | First found | Symptom | Root-cause hypothesis | Proposed package/test | Owner |
|---|---|---|---|---|---|
| pending | | | | | |
