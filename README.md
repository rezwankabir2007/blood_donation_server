# Lifeline API

The backend is a Node.js/Express API using the MongoDB Native Driver and
Better Auth. Keep it in this repository; the frontend is maintained in the
separate `blood_donation_client` repository.

## Local setup

Use Node.js 20.9 or later and npm. Copy `.env.example` to `.env`, set
owner-controlled values, and start MongoDB before launching the API:

```powershell
npm ci
npm run dev
```

The API listens on port `5000` by default. `GET /api/health` is the
read-only health check.

## Environment

The backend validates these values at startup:

| Variable | Purpose |
| --- | --- |
| `PORT` | Express listening port |
| `MONGODB_URI` | MongoDB connection URI |
| `DATABASE_NAME` | MongoDB database name (`blood_donation` by default) |
| `BETTER_AUTH_SECRET` | Private Better Auth signing secret |
| `BETTER_AUTH_URL` | Better Auth API base URL |
| `CLIENT_URL` | Allowed frontend origin |
| `JWT_SECRET` | Private secret that signs the Lifeline Guide age-verification JWT cookie |
| `OPENAI_CHATBOT_ENABLED` | Explicit opt-in for the optional live chatbot; defaults to `false` |
| `OPENAI_API_KEY` | Server-only OpenAI API key; required only when live chat is approved |
| `OPENAI_MODEL` | OpenAI Responses API model; defaults to `gpt-6-luna` |
| `GEMINI_CHATBOT_ENABLED` | Enables the Gemini fallback provider; defaults to `true` |
| `GEMINI_API_KEY` | Server-only Google AI Studio key for the Gemini fallback |
| `GEMINI_MODEL` | Gemini model id; defaults to `gemini-3.5-flash-lite` |
| `IMGBB_API_KEY` | Server-only profile-image provider key |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz Sandbox store identifier |
| `SSLCOMMERZ_STORE_PASSWORD` | Private SSLCommerz Sandbox credential |
| `SSLCOMMERZ_CALLBACK_BASE_URL` | Public HTTPS API origin for provider callbacks |

Use different credentials and URLs in development and production. For
production, configure the actual owner-controlled HTTPS client origin, API
URL, and Better Auth URL. When the client and API have different origins,
Better Auth uses `SameSite=None; Secure` cookies so credentialed browser
requests can carry the session; cookies remain scoped to the API host. Keep
`.env` files out of version control.

## Data and API behavior

The current database collections are Better Auth's `user`, `session`,
`account`, and `verification`, plus `donationRequests`, `transactions`,
`locations`, and `contactMessages`. Public Contact Us submissions are
validated and rate-limited, then stored in MongoDB; only admins can list or
delete them. No email is sent automatically. Existing data is not
reset by the application. Administrative and profile endpoints use the
authenticated Better Auth session; public donor results are projected to
public profile fields.

`locations` holds the Bangladesh district/upazila reference dataset
(64 districts, 497 upazilas, sourced from the BBS-derived
[nuhil/bangladesh-geocode](https://github.com/nuhil/bangladesh-geocode)
snapshot). Seed it idempotently with:

```powershell
npm run seed:locations
```

The script uses `$setOnInsert` only, so it never overwrites existing
documents and is safe to run repeatedly. Until the collection is seeded,
`GET /api/locations` falls back to the bundled snapshot in
`src/data/bangladesh-locations.json`.

## First administrator

Public registration only creates donor accounts. To establish the first
administrator, register an account using owner-controlled credentials and
verify that account. Then, using an authorized MongoDB administration tool,
find the single matching record in the `user` collection by its verified
email and set only its `role` field to `admin`. Confirm exactly one document
matched, then sign in again and verify the admin-only routes. Never publish
default credentials or change password, session, or account records as part
of this promotion.

The API includes profile editing and protected image upload, donation request
CRUD/listing, donor search, admin user controls, dashboard statistics, and the
Lifeline Guide. The Guide resolves providers in this order: OpenAI when
`OPENAI_CHATBOT_ENABLED=true` and `OPENAI_API_KEY` are set, otherwise Gemini
when `GEMINI_CHATBOT_ENABLED=true` (the default) and `GEMINI_API_KEY` are set,
and otherwise a server-side curated FAQ that sends no chat text to any
external provider. With owner approval, the configured service streams
open-ended responses after an 18+ date-of-birth check and explicit user
consent; the client shows which mode answered (`openai`, `gemini`, or
`curated-faq`). Lifeline does not persist conversation history or send
account/profile/database records to the provider. OpenAI states API content may
be included in abuse-monitoring logs retained for up to 30 days by default;
`store: false` does not disable those logs. The date-of-birth check is
self-declared and is not independent identity verification; verify local legal
and age-assurance requirements before enabling a provider in production.
Do not submit personal, donor, or confidential medical information. The Guide
cannot assess individual eligibility, diagnose, prescribe, or replace medical
advice.
Donor search is opt-in (`isDonorPublic` defaults to false) and returns only a
name, blood group, district, and upazila. Admins can assign active requests to
unblocked volunteer accounts; volunteers can see and update only requests
assigned to their account. See [API_INVENTORY.md](./API_INVENTORY.md) for the
frontend-to-backend route and collection map.
Provider status: the Gemini fallback uses Google's official OpenAI-compatible
chat-completions endpoint with `gemini-3.5-flash-lite` and has been
live-tested end to end (contextual multilingual replies plus the "Because I am
an AI and may make mistakes" disclosure). OpenAI remains the primary optional
provider and has been reviewed: its current Services Agreement allows API
integrations in customer applications, requires guardian consent for minors,
and restricts processing protected health information absent the relevant
healthcare addendum. The project owner has approved an adults-only audience and
non-sensitive message processing; the application applies a self-declared DOB
age gate. This does not independently verify age or establish that a specific
account, deployment, or local legal obligations are approved. Do not enable
production use until those are confirmed.

To configure live chat, set keys server-side: `OPENAI_CHATBOT_ENABLED=true`
plus `OPENAI_API_KEY` (optionally `OPENAI_MODEL`, default `gpt-6-luna`) for the
primary provider, and/or `GEMINI_API_KEY` (optionally `GEMINI_MODEL`, default
`gemini-3.5-flash-lite`) for the fallback. Never expose a key in frontend
variables or commit it. OpenAI keys are managed at
[OpenAI API keys](https://platform.openai.com/api-keys) and model ids are in the
[OpenAI model catalog](https://developers.openai.com/api/docs/models);
Bangladesh is currently listed in OpenAI's
[supported countries](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories).
Review the [Services Agreement](https://openai.com/policies/services-agreement/),
[Usage Policies](https://openai.com/policies/usage-policies/), and
[API data controls](https://developers.openai.com/api/docs/guides/your-data)
before enabling OpenAI. Gemini keys are managed in Google AI Studio; review
Google's [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)
and [model deprecation schedule](https://ai.google.dev/gemini-api/docs/deprecations)
before enabling Gemini. The UI keeps the honest “Curated FAQ · not live AI”
label whenever no live provider answered.
The FAQ sources are the [WHO blood safety guidance](https://www.who.int/news-room/fact-sheets/detail/blood-safety-and-availability)
and [NHS Blood and Transplant donor guidance](https://www.blood.co.uk/the-donation-process/giving-blood-for-the-first-time/)
and [aftercare guidance](https://www.blood.co.uk/the-donation-process/after-your-donation/);
local blood-service instructions take precedence.
SSLCommerz payment initiation is disabled until a publicly reachable HTTPS
callback origin is configured. When enabled, the application uses Sandbox
endpoints only and never contacts the live gateway. Success is recorded only
after the provider's validation API confirms merchant, transaction ID, amount,
and currency. Browser success redirects alone are never trusted.

The request/status and provider tests use isolated test data or injected
provider calls; they do not write to the configured MongoDB database or send
real provider credentials.

## Isolated test accounts

The test-account utility creates 15 fictional Better Auth credential accounts:
one admin, two volunteers, and twelve donors. The reserved email addresses use
`example.com`; donor search visibility is explicitly disabled. Signup remains
donor-only for public users. The seed command calls Better Auth's server-side
email signup API, then applies the roles and seed marker only from this
development utility. It never accepts a password on the command line.

The utility fails closed unless all of the following hold:

- `NODE_ENV` is not `production`.
- `DATABASE_NAME` is exactly `blood_donation_test_seed`.
- `TEST_DATABASE=true` is explicitly set.
- `SEED_TEST_PASSWORD` is locally set to at least 12 characters for seeding
  and authentication verification.

Use an isolated MongoDB database and a local-only `.env` configuration. Never
point the test database at the production database name. The project currently
validates district and upazila as free text rather than shipping an official
location dataset; these fictional users use the valid Bangladesh pair
`Dhaka`/`Savar`. Blood groups come from the application's supported enum.

From this backend directory, run:

```powershell
$env:NODE_ENV = "development"
$env:TEST_DATABASE = "true"
$env:DATABASE_NAME = "blood_donation_test_seed"
# Set SEED_TEST_PASSWORD through a local secret manager before seeding.
npm run seed:test-users -- --confirm
npm run verify:test-users
npm run cleanup:test-users
npm run cleanup:test-users -- --confirm
```

The cleanup command is a dry run unless `--confirm` is supplied. It removes
only users carrying the seed namespace marker and one of the exact reserved
seed emails, along with their Better Auth credential-account and session
records. It refuses cleanup if a reserved email is unmarked or if a seeded user
has linked donation requests; those application records must be reviewed
separately rather than silently deleted. Never set the password in a committed
file, shell command, or source control. Seeded accounts are not live donor
records and must not be used with real personal information.

## Quality checks

```powershell
npm test
npm run check
```
