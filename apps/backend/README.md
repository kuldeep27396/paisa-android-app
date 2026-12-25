# Paisa backend (FastAPI)

The server the Paisa phone app and website talk to. It is built to `../docs/api-contract.md`: the app needs no
code change to use it, only the server's address.

## What was checked, and what was not
- 75 tests pass on SQLite. The first 51 also passed on PostgreSQL 16, where the server was started and answered sign-up, a push and a pull; the tests added since then were run on SQLite only.
- The phone app, built for the browser and pointed at this server, was driven through sign-up, adding an expense (it arrived here in paise), a friend request by exact email and its acceptance, and a second phone signing in and receiving the expense and the friend. No errors.
- A fresh `pip install .` followed by the container's start command (`alembic upgrade head && uvicorn …`) was run with `ENVIRONMENT=production`.
- **Not tried:** an installed Android app talking to it, Google sign-in against Google, a real email going out, a local model reading a real bill photo, and Docker itself (the steps inside the Dockerfile were run by hand). Treat those as written but unproven.

## Run it

```sh
cd apps/backend
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload          # http://localhost:8000, API pages at /docs
pytest                                  # the rule tests
```

With no settings it uses a local SQLite file (`paisa.db`), made on first start. An existing `paisa.db` from an earlier version must be upgraded with `alembic upgrade head` (or recreated) to gain new tables/columns. For PostgreSQL:

```sh
cp .env.example .env                    # fill in DATABASE_URL and JWT_SECRET
alembic upgrade head                    # creates the tables
uvicorn app.main:app --host 0.0.0.0 --port 8000
TEST_DATABASE_URL=postgresql+psycopg://user@localhost/paisa_test pytest   # same tests on PostgreSQL (use an empty database)
```

Or everything at once (server, PostgreSQL and the local AI model): `JWT_SECRET=... docker compose up --build`.

`.venv/`, `paisa.db`, `.env` and `__pycache__/` are yours alone: add them to the repository's `.gitignore` before the first commit from your machine.

After a change to `app/models.py`: `alembic revision --autogenerate -m "what changed"`, read the file it writes, then `alembic upgrade head`.

## Host it
This project hosts it on **Vercel**: a Vercel project with this folder as its root and the FastAPI framework.
`pyproject.toml`'s `[tool.vercel] entrypoint` points at the app, builds install `requirements.txt` and run
`alembic upgrade head`, and `DATABASE_URL` comes from a PostgreSQL database in Vercel's marketplace. Any Docker host works too; the steps for that follow.

1. **Database:** a PostgreSQL 16 database. Put its address in `DATABASE_URL`; a plain `postgres://` or `postgresql://` address is moved to the psycopg v3 driver automatically.
2. **Secret:** `python -c "import secrets; print(secrets.token_urlsafe(48))"` and put the result in `JWT_SECRET`. Changing it later signs everyone out.
3. **Settings:** `ENVIRONMENT=production` (refuses the built-in secret and hides `/docs`), `CORS_ORIGINS` and `WEBSITE_URL` set to the website's address.
4. **Start:** build the `Dockerfile` in this folder. Its start command brings the database up to date and serves on port 8000. On your own machine, `docker compose up --build` starts the server, PostgreSQL and the local AI model together.
5. **https:** container hosts add it for you. On your own machine put a proxy in front, for example `caddy reverse-proxy --from api.yourdomain.com --to localhost:8000`, which also gets the certificate. Android refuses plain http from an installed app.
6. **Check:** `https://<your address>/health` answers `{"ok":true}`.
7. **Email (for "Forgot password" and "Confirm your email"):** fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM` from any email service that offers SMTP. Left empty, the app tells people email is not switched on.
8. **A test account for Google's reviewers:** create one in the app once it points here, and give its email and password in Play Console under App access.

The local AI model needs real memory (about 4 GB for `gemma3:4b`, more is better). On a small host, start with `AI_PROVIDER=none`: bill photos then answer "type it in" and everything else works.

## Point the app at it
- Phone app and website: the address is `SERVER_ADDRESS` in `apps/android/services/config.ts` and in `src/lib/site.ts` (https, no trailing slash); today it is `https://paisa-server.vercel.app`. Change it there when the server moves, then build the app and deploy the website again. `EXPO_PUBLIC_API_BASE_URL` and `VITE_API_BASE_URL`, when set, win over it.
- Empty, both keep running on stand-in data.

The server must be reachable over **https** in production: sign-in tokens and money records travel through it. This project runs it on Vercel together with the website.

## Settings
All in `.env.example`, each with a line saying what it does. The two that matter first: `JWT_SECRET` (the server refuses to start in production without it) and `DATABASE_URL`. `ADMIN_TOKEN` switches on the owner-only queues for website deletion requests and reports (`docs/beta-operations.md`); unset, those endpoints answer 404.

## Reading bill photos: a model on your own machine
Chosen for privacy: photos are read by a model you run yourself and are sent to no outside AI service.
1. Install [Ollama](https://ollama.com) on the server (or use the `ollama` service in `docker-compose.yml`).
2. Download a model that can read pictures: `ollama pull gemma3:4b`.
3. Set `AI_PROVIDER=local` (and `LOCAL_AI_MODEL` if you picked another model).

The photo is held in memory for one request and never written to disk or the database. Whatever the model says is cleaned in `app/ai.py` (whole paise, valid days, a 12-digit UPI reference or nothing), and the app always shows it as a draft for the person to check. With `AI_PROVIDER=none` the endpoints answer `503` with a sentence the app shows.
How well a small local model reads Indian bills is unknown until you try it with real photos; a larger model reads better and needs more memory.

## How it is put together

| File | What it holds |
| --- | --- |
| `app/main.py` | The app, CORS, and the plain-sentence answer for requests that fail validation |
| `app/config.py` | Settings from the environment |
| `app/models.py` | The tables |
| `app/security.py` | Password hashing (Argon2), access, refresh and re-confirmation tokens, "who is calling" |
| `app/sync.py` | **The sync rules**: taking a phone's records in, and handing back what changed |
| `app/ai.py` | Reading bills and payment screenshots with the local model, and cleaning the result |
| `app/mail.py` | Sending email over SMTP: password-reset and email-confirmation links |
| `app/idempotency.py` | The same `Idempotency-Key` gets the same answer and is applied once |
| `app/routers/` | One file per area: `auth`, `users`, `sync`, `friends`, `invites`, `ai` (also the card list) |
| `migrations/` | Alembic migrations for PostgreSQL |
| `tests/` | One test per rule, speaking to the API the way the phone does |

### The one idea worth knowing: ids belong to each phone
Each phone names people by ids it made up itself, so the same friend has a different id on every phone. Shared
records therefore store a canonical key per person: `u:<user id>` for someone with an account, `g:<person id>`
for a guest. `app/sync.py` turns a phone's ids into keys on a push and back into the *caller's own* ids on a
pull, adding a person to the caller's list when they have none for that key. When a guest takes over their
place through an invite, `relink()` rewrites every record from the guest's key to the account's key.

### Choices this server makes where the contract left room
- **Newer wins.** A push older than what the server holds (by `updated_at`) is answered `200` but not applied; the kept version is handed back on that phone's next pull.
- **A link needs a connection.** A person record that claims to be someone's account is only linked if that account is an accepted friend or already shares a group; otherwise it is stored as a guest. Nobody can attach a stranger to their records.
- **Only the receiver confirms a payment.** A payment waiting for confirmation by another account cannot be marked confirmed by the payer.
- **Wrong passwords lock sign-in.** After 8 wrong passwords for one email address within 15 minutes, sign-in for that address answers `429` until the window passes, even with the right password. A password reset lifts it. Someone can lock another person out for 15 minutes by guessing; that is the price of stopping guessing.
- **Forgot password** answers the same for a known and an unknown address, sends at most 3 emails an hour per account, and its link works once for 30 minutes. A new password signs every phone out.
- **Old rows are cleared when the server starts:** answers kept for retries after 7 days, expired sign-ins and reset links, and wrong-password counts after a day.
- **Refresh tokens work once.** Each refresh answers with a new refresh token and ends the old one. Only a hash of each is stored.
- **Taken out of a group** means that phone receives the group as deleted and nothing more of it.
- **Lookup** matches a whole `@username` or email. No phone numbers are stored, so a phone number never matches.
- **Deleting an account** removes the person's own records, friends, invites and tokens; in groups shared with other accounts the records stay and the person shows as "Deleted user".
- `POST /ai/parse-voice` answers `501`: speech is read on the phone and the app never calls it.
- `POST /account-deletion-requests` only records the request in the `account_deletion_requests` table. Someone has to read that table and act on it.

### Not built
- A general limit on every endpoint (sign-up, lookups, …): only photo reading (30 an hour per person), card
  suggestions (20 a day per person), wrong passwords and reset/confirmation emails are limited here. Put the server
  behind a proxy or gateway that limits requests if you need more.
- Push notifications.
