# API inventory

Base URL: `/api`. Feature handlers currently live in
`src/routes/feature.routes.js`; health handlers live in
`src/controllers/health.controller.js`.

| Frontend page/flow | Method and endpoint | Handler | Authentication/authorization | MongoDB data | Status |
| --- | --- | --- | --- | --- | --- |
| API root | `GET /api` | `src/routes/api.routes.js` | Public | None | Implemented |
| Health | `GET /api/health` | `src/controllers/health.controller.js` | Public | Health service | Implemented |
| Sign up, sign in, sign out, session | Better Auth `/api/auth/*` | `src/config/auth.js` | Better Auth session rules | `user`, `account`, `session`, `verification` | Implemented; signup, sign-in, session persistence, and blocked-account sign-in refusal live-tested |
| Homepage and request list | `GET /api/donation-requests` | `feature.routes.js` | Public | `donationRequests` | Implemented; no request records were present during read-only verification |
| My requests | `GET /api/donation-requests/my` | `feature.routes.js` | Signed-in, unblocked user; scoped to owner | `donationRequests` | Implemented |
| Volunteer/admin request queue | `GET /api/donation-requests/coordination` | `feature.routes.js` | Volunteer or admin; volunteers scoped to their assignments | `donationRequests` | Implemented; authenticated flow not live-tested |
| Create request | `POST /api/donation-requests` | `feature.routes.js` | Unblocked donor | `donationRequests` | Implemented; persistence not exercised to avoid creating test records |
| Request details | `GET /api/donation-requests/:id` | `feature.routes.js` | Public | `donationRequests` | Implemented |
| Edit details/cancel/update status | `PATCH /api/donation-requests/:id` | `feature.routes.js` | Owner, assigned volunteer for permitted coordination, or admin | `donationRequests` | Implemented; authenticated writes not live-tested |
| Assign/unassign volunteer | `PATCH /api/donation-requests/:id/assignment` | `feature.routes.js` | Admin only; target must be an unblocked volunteer | `donationRequests`, `user` | Implemented; no volunteer/request records were available for a live mutation test |
| Delete own request | `DELETE /api/donation-requests/:id` | `feature.routes.js` | Unblocked donor; owner only | `donationRequests` | Implemented; authenticated write not live-tested |
| Find donors | `GET /api/donors/search` | `feature.routes.js` | Public; excludes blocked and non-opted-in users | `user` | Implemented; live-verified once `isDonorPublic` is opted in |
| District/upazila suggestions | `GET /api/locations` | `feature.routes.js` and `locations.service.js` | Public | `locations` (bundled JSON fallback) | Implemented; seeded with 64 districts and 497 upazilas |
| Contact Us submission | `POST /api/contact` | `feature.routes.js` | Public; validated and rate-limited | `contactMessages` | Implemented; saved permanently in MongoDB; no automatic email is sent |
| Contact message inbox / delete | `GET /api/contact-messages`, `DELETE /api/contact-messages/:id` | `feature.routes.js` | Admin only | `contactMessages` | Implemented; paginated newest first; delete is permanent |
| Admin user list / volunteer choices | `GET /api/users?role=...` | `feature.routes.js` | Admin only | `user` | Implemented; admin session not tested |
| Edit own profile / donor-search opt-in | `PATCH /api/users/me` | `feature.routes.js` | Signed-in, unblocked user | `user` | Implemented; persistence not live-tested |
| Upload profile image | `POST /api/users/me/image` | `feature.routes.js` | Signed-in, unblocked user; rate-limited | `user`; external ImgBB | Implemented; live provider upload not tested |
| Admin role/block controls | `PATCH /api/users/:id` | `feature.routes.js` | Admin only; self-demotion/block prevented | `user` | Implemented; block/unblock lifecycle live-tested (session revocation, 403 on sign-in and feature routes, self-block rejected) |
| Admin statistics | `GET /api/dashboard/stats` | `feature.routes.js` | Admin only | `user`, `donationRequests`, `transactions` | Implemented; `totalFunding` sums verified paid transactions in BDT |
| Funding status/history | `GET /api/funding` | `feature.routes.js` | Signed-in, unblocked user; own transactions only | `transactions` | Implemented; reports only server-recorded statuses |
| Sandbox payment initiation | `POST /api/funding/initiate` | `feature.routes.js` | Signed-in, unblocked user; profile contact details required | `transactions` | Sandbox only; disabled without public HTTPS callback configuration |
| Sandbox payment returns | `POST /api/funding/callbacks/success`, `/fail`, `/cancel` | `feature.routes.js` | Provider callback; amount and transaction revalidated server-side | `transactions` | Browser redirects do not mark payments successful |
| Sandbox IPN | `POST /api/funding/callbacks/ipn` | `feature.routes.js` | Provider callback signature plus validation API | `transactions` | Idempotent; only validated transactions become paid |
| Lifeline Guide status | `GET /api/chatbot/status` | `feature.routes.js` | Public; reports configuration and scoped adult-access cookie only | None | Implemented |
| Lifeline Guide adult access | `POST /api/chatbot/age-verification` | `feature.routes.js` | Public; rate-limited; 18+ date-of-birth check and explicit provider-processing consent, HttpOnly signed cookie | No MongoDB data; DOB is not retained and consent is in the 24-hour signed cookie | Implemented; self-declared DOB is not independent age assurance |
| Lifeline Guide | `POST /api/chatbot` | `feature.routes.js`, `openai-chat-provider.js`, `gemini-chat-provider.js` | Public; rate-limited; verified adults only for external AI; otherwise local FAQ | None; conversation history is client-held and not persisted by Lifeline | Local FAQ always available; Gemini fallback live-tested end to end; OpenAI primary optional and not live-tested without a credential |

## Data and verification notes

- Better Auth manages the account/session collections; application profile
  fields are stored on `user`.
- Application-owned records use `donationRequests` and, when Sandbox payments
  are enabled, `transactions`.
- Donation-request location values and donor profile locations are validated
  free text. The `locations` collection ships with a verified Bangladesh
  district/upazila dataset (64 districts, 497 upazilas) seeded by
  `npm run seed:locations`; `GET /api/locations` serves it with a bundled-JSON
  fallback, and the client renders it as input suggestions.
- API and unit tests cover validation, privacy projections, and authorization
  rules. Authenticated MongoDB mutations and external provider calls still
  require a dedicated test account/environment and were not claimed as
  verified here.
- OpenAI requests are streamed from the backend, use `store: false`, have a
  bounded context and output size, and never include account/profile/database
  records. Live AI is not considered verified until a real successful provider
  request is made. Do not provide personal, donor, or confidential medical
  information in chat.
