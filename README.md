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
| `JWT_SECRET` | Separate private JWT secret |
| `IMGBB_API_KEY` | Server-only profile-image provider key |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz Sandbox store identifier |
| `SSLCOMMERZ_STORE_PASSWORD` | Private SSLCommerz Sandbox credential |

Use different credentials and URLs in development and production. For
production, configure the actual owner-controlled HTTPS client origin, API
URL, and Better Auth URL; no deployment hostname is assumed here. Keep `.env`
files out of version control and use HTTPS-secure cookies at deployment.

## Data and API behavior

The current database collections are Better Auth's `user`, `session`,
`account`, and `verification`, plus `donationRequests`. Existing data is not
reset by the application. Administrative and profile endpoints use the
authenticated Better Auth session; public donor results are projected to
public profile fields.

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
CRUD/listing, donor search, admin user controls, dashboard statistics, and a
server-side curated FAQ endpoint. The Lifeline Guide does not call an AI
provider or send chat text outside the application. Its answers are limited to
reviewed general information with links to WHO and NHS Blood and Transplant;
it cannot assess individual eligibility, diagnose, or replace medical advice.
Donor search is opt-in (`isDonorPublic` defaults to false) and returns only a
name, blood group, district, and upazila. Admins can assign active requests to
unblocked volunteer accounts; volunteers can see and update only requests
assigned to their account. See [API_INVENTORY.md](./API_INVENTORY.md) for the
frontend-to-backend route and collection map.
Gemini is disabled: the public application has no age gate and may be accessed
by people under 18, while Google's Gemini API terms prohibit use in an API
client likely to be accessed by under-18s. The terms also require API users to
be at least 18, prohibit medical-advice use, and direct developers not to submit
personal, confidential, or sensitive information to unpaid services. The
account owner's eligibility has not been verified. Reconsider use only after a
documented eligibility/terms review and safeguards appropriate to the app's
actual audience and data.

The previously configured `gemini-2.0-flash` model was shut down on June 1,
2026, so the former provider integration was also using a retired model.
See Google's [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)
and [model deprecation schedule](https://ai.google.dev/gemini-api/docs/deprecations).
The FAQ sources are the [WHO blood safety guidance](https://www.who.int/news-room/fact-sheets/detail/blood-safety-and-availability)
and [NHS Blood and Transplant donor guidance](https://www.blood.co.uk/the-donation-process/giving-blood-for-the-first-time/)
and [aftercare guidance](https://www.blood.co.uk/the-donation-process/after-your-donation/);
local blood-service instructions take precedence.
SSLCommerz payment initiation remains disabled;
no client-confirmed or simulated payment is recorded. Do not treat the
presence of environment variables as proof that an external account or
payment flow is eligible or verified.

The request/status and provider tests use isolated test data or injected
provider calls; they do not write to the configured MongoDB database or send
real provider credentials.

## Quality checks

```powershell
npm test
npm run check
```
