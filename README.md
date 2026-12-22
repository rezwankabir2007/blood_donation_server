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
| `GEMINI_API_KEY` | Server-only Gemini API key |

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
server-side Gemini endpoint. SSLCommerz payment initiation remains disabled;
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
