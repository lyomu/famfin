# Original specification — text conversion

> Source: FamFin — Full-Stack Technical Documentation (uploaded DOCX). Converted to Markdown for repository consumption; original wording retained, with tables converted and formatting simplified. Conflicts are addressed separately in 01-product-decisions.md.

## FamFin — Full-Stack Technical Documentation

This document specifies how to turn the current FamFin prototype (a single static HTML file using localStorage) into a real, multi-user, Kenya-focused household budgeting product with email notifications, OTP-based security verification, and paid subscriptions (1-month free trial, then KES 299/month or KES 2,999/year).

### 1. Purpose and scope

This document tells the development team how to:

Keep the existing UI/UX and component structure, but connect it to a real backend and database.

Add user accounts with email + OTP verification.

Add an email notification system (OTP delivery, bill reminders, budget alerts, billing receipts).

Add a subscription/paywall system: 30-day free trial, then KES 299/month or KES 2,999/year, billed primarily via M-Pesa.

### 2. Current prototype (as-is) — what already exists

Stack: one .html file, vanilla JS, no build step, no framework.

Data model (from the sample object and data object in-script):

| Entity       | Fields (as used today)                                                              |
| ------------ | ----------------------------------------------------------------------------------- |
| transactions | id, date, description, category, method, type (income/expense), amount              |
| budgets      | id, category, allocated                                                             |
| goals        | id, name, target, saved, date                                                       |
| debts        | id, name, original, balance, monthly, due                                           |
| bills        | id, name, category, amount, due, status (Upcoming/Paid)                             |
| members      | id, name, relationship, role (Owner/Contributor/Viewer/Administrator), contribution |

Behaviour today: load()/save() read and write the whole data object to localStorage; every page re-renders from that in-memory object (renderAll, renderDashboard, renderTransactions, renderBudgets, renderGoals, etc.); CSV export and a full JSON "backup" are generated client-side with Blob/download(); a light/dark theme toggle persists separately under famfin_theme.

What the rebuild must preserve: the page layout, the navigation items, the visual design system (CSS variables, card/table/pill components), and the shape of each entity's fields — so the existing markup and render functions can be adapted rather than thrown away.

### 3. Target product overview

| Capability        | Prototype                          | Target product                                                          |
| ----------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| Data storage      | Browser localStorage               | PostgreSQL database on a server                                         |
| Users             | None (single implicit "demo" user) | Real accounts, email + password, multi-user households                  |
| Verification      | None                               | Email OTP at signup, login step-up, and password reset                  |
| Notifications     | None                               | Transactional email (and optional SMS) for OTP, bills, budgets, billing |
| Payments          | None                               | M-Pesa STK Push (+ optional card) for subscription billing              |
| Access model      | Fully open                         | 30-day free trial, then paid subscription required                      |
| Multi-device      | No (single browser)                | Yes — same account, any device                                          |
| Household sharing | Simulated locally                  | Real invitations, server-enforced roles                                 |

### 4. System architecture

[ Browser / Mobile Web (SPA) ]
| HTTPS (JSON over REST, JWT in Authorization header)
v
[ API Gateway / Load balancer ]
v
[ Backend API service (Node.js/NestJS or Django) ]
|--- [ PostgreSQL ] (primary data store)
|--- [ Redis ] (sessions/cache, rate limiting, job queue)
|--- [ Background worker ] (BullMQ/Celery) --> [ Email provider API ]
| --> [ SMS provider API (optional) ]
|--- [ M-Pesa Daraja API ] (STK Push, callbacks)
|--- [ Scheduler / cron ] (bill reminders, trial expiry, renewal charges)

Recommended stack (either column is acceptable; pick one and be consistent):

| Layer           | Option A                                                                                    | Option B                                    |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Frontend        | React + Vite + TypeScript, Tailwind (reusing current CSS tokens)                            | Keep vanilla JS, modularize into ES modules |
| Backend         | Node.js + NestJS (or Express) + TypeScript                                                  | Django + Django REST Framework (Python)     |
| Database        | PostgreSQL                                                                                  | PostgreSQL                                  |
| Cache/Queue     | Redis + BullMQ                                                                              | Redis + Celery                              |
| Email           | Postmark or SendGrid or AWS SES                                                             | same                                        |
| SMS/OTP channel | Africa's Talking (Kenya-focused) or Twilio                                                  | same                                        |
| Payments        | Safaricom Daraja API (M-Pesa STK Push)                                                      | same                                        |
| Hosting         | Render/Railway/Fly.io or AWS (ECS/EB) for API, Vercel/Netlify or S3+CloudFront for frontend | same                                        |

The rest of this document assumes Option A (Node/NestJS + PostgreSQL + Redis) for concreteness, but the contracts (API routes, DB schema, flows) apply either way.

### 5. Frontend documentation

#### 5.1 Project structure

/src
/api — thin fetch wrapper + one file per domain (auth.ts, transactions.ts, billing.ts, otp.ts...)
/pages — Dashboard, Transactions, Budgets, Goals, Debts, Bills, Household, Reports, Settings
/components — Card, Table, Modal, Toast, ProgressBar, Pill, FormField (map 1:1 to existing CSS classes)
/auth — Login, Signup, VerifyOtp, ForgotPassword, ResetPassword
/billing — PlanSelect, TrialBanner, PaywallGate, PaymentStatus
/context — AuthContext (current user, token), SubscriptionContext (plan/status), ThemeContext
/hooks — useTransactions, useBudgets, useGoals, useDebts, useBills, useMembers
/styles — port the existing `:root` CSS variables and dark-mode block as-is

Keep the existing class names (.card, .btn, .pill, .table, .progressrow, .track/.fill, .modalback/.modal, .toast) so the visual design carries over unchanged; only the data source changes, from data.transactions (local object) to useTransactions() (API-backed hook with cache).

#### 5.2 State and data flow

Replace the single in-memory data object and localStorage read/write with:

An AuthContext holding { user, accessToken, refreshToken }, populated after login/OTP verification, persisted only as an httpOnly refresh-token cookie (not localStorage, to reduce XSS risk) plus a short-lived access token kept in memory.

A SubscriptionContext holding { status: 'trialing'|'active'|'past_due'|'expired'|'canceled', trialEndsAt, currentPeriodEnd, plan }, fetched once on login and refreshed after any billing action.

Per-domain hooks (useTransactions, useBudgets, ...) that call the REST API and cache results (React Query/TanStack Query is recommended) instead of reading data.transactions directly. Every mutating function in the prototype (submitDebt, submitBill, deleteTransaction, contribute, repay, payBill, submitMember...) becomes a hook mutation that calls the matching API endpoint (Section 11) and invalidates the relevant cache key, instead of mutating data and calling save().

exportCSV()/backupData() can stay client-side for the currently loaded page of data, or call a /reports/export endpoint that streams the full dataset for the household.

#### 5.3 New screens to add

| Screen                                 | Purpose                                                                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up                                | Email, password, household name → triggers OTP email                                                                                   |
| Verify OTP                             | 6-digit code entry, resend button with cooldown timer                                                                                  |
| Log in                                 | Email + password; optional step-up OTP for new devices                                                                                 |
| Forgot / reset password                | Request OTP by email → enter OTP + new password                                                                                        |
| Plan & billing                         | Shows trial countdown, lets the user pick Monthly (KES 299) or Annual (KES 2,999), shows M-Pesa phone-number prompt and payment status |
| Paywall / trial-ended screen           | Shown instead of the app once the trial or subscription has lapsed, with a single "Subscribe" call to action                           |
| Notification preferences (in Settings) | Toggle email notifications per category: bill reminders, budget alerts, billing receipts, product updates                              |

#### 5.4 Route/feature gating

On every app load (and on a timer, e.g. every 5 minutes, and after any payment action), the frontend reads SubscriptionContext.status:

trialing or active → full app access, with a small persistent banner during trialing showing days remaining.

past_due → full read access, write actions blocked with a toast pointing to the billing page (grace period, Section 10.4).

expired/canceled → redirect every protected route to the Paywall screen.

This mirrors how SaaS products gate access and keeps the enforcement server-side as the source of truth (Section 10) — the frontend check is for UX only, never the only gate.

### 6. Backend documentation

#### 6.1 Service layout

/src
/modules
auth/ signup, login, refresh, logout, OTP issue+verify
users/ profile, password change
households/ household CRUD, members, roles/invitations
transactions/ CRUD + category rules
budgets/ CRUD, monthly rollover
goals/ CRUD, contributions
debts/ CRUD, repayments
bills/ CRUD, status, reminder scheduling
reports/ aggregation endpoints, CSV/JSON export
billing/ plans, subscriptions, invoices, M-Pesa webhooks
notifications/ templates, send log, user preferences
/common guards (JwtAuthGuard, SubscriptionGuard), interceptors, pipes
/jobs cron tasks (trial expiry, bill reminders, renewal charge attempts)
/config env schema validation

#### 6.2 Authentication model

Passwords hashed with bcrypt (cost factor ≥ 12) or argon2; never store plaintext.

On login, issue a short-lived JWT access token (15 minutes) and a long-lived refresh token (30 days), the refresh token stored as an httpOnly, Secure, SameSite=Strict cookie and also persisted (hashed) server-side so it can be revoked.

Every write-capable request carries the access token in Authorization: Bearer <token>; a JwtAuthGuard resolves req.user and req.household.

A SubscriptionGuard runs after auth on all mutating routes and rejects with 402 Payment Required if the household's subscription is expired or canceled (Section 10).

Household-scoped data access: every table carries a household_id; every query is filtered by the household(s) the authenticated user belongs to — never trust a client-supplied household id without checking membership.

#### 6.3 Roles

Reuse the roles already present in the prototype's Household page and extend them with real permission checks:

| Role          | Can view | Can add/edit records                       | Can manage billing | Can invite/remove members |
| ------------- | -------- | ------------------------------------------ | ------------------ | ------------------------- |
| Owner         | Yes      | Yes                                        | Yes                | Yes                       |
| Administrator | Yes      | Yes                                        | No                 | Yes                       |
| Contributor   | Yes      | Yes (own entries by default, configurable) | No                 | No                        |
| Viewer        | Yes      | No                                         | No                 | No                        |

### 7. Database schema

PostgreSQL, one schema per environment. All monetary amounts stored as numeric(14,2) in KES (no float). All timestamps timestamptz.

-- Identity & household
users(id uuid pk, email citext unique not null, email_verified_at timestamptz,
password_hash text not null, phone text, phone_verified_at timestamptz,
full_name text, created_at timestamptz default now())

households(id uuid pk, name text not null, currency text default 'KES',
owner_user_id uuid references users(id), created_at timestamptz default now())

household_members(id uuid pk, household_id uuid references households(id),
user_id uuid references users(id) null, -- null until invite accepted
invite_email citext, name text, relationship text, role text
check (role in ('owner','administrator','contributor','viewer')),
monthly_contribution numeric(14,2) default 0,
status text check (status in ('invited','active','removed')),
created_at timestamptz default now())

-- Core financial data (each row scoped by household_id, matches prototype fields)
transactions(id uuid pk, household_id uuid references households(id),
created_by uuid references users(id), date date not null,
description text, category text, method text,
type text check (type in ('income','expense')),
amount numeric(14,2) not null, created_at timestamptz default now())

budgets(id uuid pk, household_id uuid references households(id),
category text not null, allocated numeric(14,2) not null,
period_month date not null) -- first-of-month, enables monthly history

goals(id uuid pk, household_id uuid references households(id),
name text, target numeric(14,2), saved numeric(14,2) default 0, target_date date)

debts(id uuid pk, household_id uuid references households(id),
name text, original numeric(14,2), balance numeric(14,2),
monthly_payment numeric(14,2), due_date date)

bills(id uuid pk, household_id uuid references households(id),
name text, category text, amount numeric(14,2), due_date date,
status text check (status in ('upcoming','paid','overdue')),
reminder_sent_at timestamptz)

-- OTP / verification
otp_codes(id uuid pk, user_id uuid references users(id),
purpose text check (purpose in ('signup','login','password_reset','change_email')),
code_hash text not null, channel text check (channel in ('email','sms')),
destination text not null, -- the email/phone it was sent to
expires_at timestamptz not null, attempts int default 0,
consumed_at timestamptz, created_at timestamptz default now())

-- Subscriptions & billing
plans(id uuid pk, code text unique, name text, price numeric(10,2),
billing_interval text check (billing_interval in ('monthly','annual')), currency text default 'KES')
-- seed: ('monthly','Monthly',199,'monthly'), ('annual','Annual',2999,'annual')

subscriptions(id uuid pk, household_id uuid references households(id) unique,
plan_id uuid references plans(id) null, -- null while trialing, no plan chosen yet
status text check (status in ('trialing','active','past_due','canceled','expired')),
trial_ends_at timestamptz, current_period_end timestamptz,
cancel_at_period_end boolean default false,
created_at timestamptz default now())

invoices(id uuid pk, subscription_id uuid references subscriptions(id),
amount numeric(10,2), currency text default 'KES', status text
check (status in ('pending','paid','failed')),
provider text check (provider in ('mpesa','card')),
provider_reference text, paid_at timestamptz, created_at timestamptz default now())

-- Notifications
notification_log(id uuid pk, user_id uuid references users(id), channel text,
template text, status text check (status in ('queued','sent','failed')),
payload jsonb, sent_at timestamptz, created_at timestamptz default now())

notification_preferences(user_id uuid references users(id) primary key,
bill_reminders boolean default true,
budget_alerts boolean default true,
billing_emails boolean default true, -- receipts/renewal cannot be fully disabled
product_updates boolean default true)

Indexes to add: transactions(household_id, date), bills(household_id, due_date, status), otp_codes(user_id, purpose, consumed_at), subscriptions(status, current_period_end) for the renewal cron job.

### 8. Authentication & OTP verification

#### 8.1 Where OTP is used

| Flow                                                          | Trigger                                 | Channel                                                        |
| ------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------- |
| Email verification at signup                                  | Immediately after account creation      | Email                                                          |
| Login step-up (new device/location, optional but recommended) | Suspicious or first login from a device | Email (SMS optional upsell)                                    |
| Password reset                                                | User requests "Forgot password"         | Email                                                          |
| Change of email or phone                                      | User edits that field in Settings       | OTP sent to the new destination before the change is committed |

#### 8.2 OTP generation and storage rules

Code: 6 digits, numeric, generated with a CSPRNG (crypto.randomInt), never sequential or predictable.

Store only a bcrypt/sha256 hash of the code in otp_codes.code_hash, never the plaintext code.

Expiry: 10 minutes for signup/login, 15 minutes for password reset.

Max 5 verify attempts per code; exceeding it invalidates the code and requires a fresh send.

Resend cooldown: 60 seconds between sends; max 5 sends per destination per hour (rate-limited in Redis) to stop abuse and cost blow-up on the email/SMS provider.

On successful verification: set consumed_at, and for signup set users.email_verified_at.

Never reveal in the response whether an email exists in the system (the "request OTP" endpoint always returns 202 Accepted, even for unknown emails) to avoid user enumeration.

#### 8.3 API flow

POST /auth/signup { email, password, full_name, household_name }
-> creates user (email_verified_at = null), creates household, issues OTP, sends email, returns 201

POST /auth/otp/verify { email, purpose: 'signup', code }
-> marks email verified, issues access+refresh tokens, returns 200

POST /auth/otp/resend { email, purpose }
-> rate-limited as above, returns 202 always

POST /auth/login { email, password }
-> if device/IP is new -> 200 with { requires_otp: true } and an OTP is sent
-> otherwise -> 200 with access+refresh tokens directly

POST /auth/password/forgot { email } -> always 202, sends OTP if the account exists
POST /auth/password/reset { email, code, new_password } -> verifies OTP, updates password_hash

### 9. Email notification system

#### 9.1 Architecture

All emails are sent asynchronously through a queue, never inline in the request/response cycle: the API enqueues a job ({ template, to, variables }) onto Redis/BullMQ, and a worker process calls the email provider (Postmark/SendGrid/SES) and writes the result to notification_log. This keeps API responses fast and lets failed sends retry with backoff (e.g. 3 attempts: 1 min, 10 min, 1 hour) without blocking the user.

#### 9.2 Transactional templates to build

| Template                   | Trigger                                                         | Key variables                                       |
| -------------------------- | --------------------------------------------------------------- | --------------------------------------------------- |
| otp_code                   | Any OTP request (Section 8)                                     | code, purpose, expires_in_minutes                   |
| welcome                    | Email verified                                                  | full_name, household_name                           |
| trial_started              | Signup complete                                                 | trial_ends_at                                       |
| trial_ending_soon          | 3 days before trial_ends_at (cron)                              | days_left, plan prices                              |
| trial_ended                | trial_ends_at passed with no active subscription                | upgrade link                                        |
| payment_receipt            | Invoice marked paid                                             | amount, plan, period covered, M-Pesa receipt number |
| payment_failed             | M-Pesa/card charge fails                                        | amount, retry link, grace period end date           |
| subscription_renewing_soon | 3 days before current_period_end, auto-renew on                 | plan, amount, renewal date                          |
| subscription_canceled      | User cancels                                                    | access end date                                     |
| bill_due_reminder          | Bill due_date is 3 days away or today, status='upcoming' (cron) | bill name, amount, due date                         |
| budget_threshold_alert     | A category crosses 80% or 100% of its monthly allocation        | category, spent, allocated, percent                 |
| member_invited             | Household invite created                                        | inviter name, household name, accept link           |

Every email other than OTP and mandatory billing/security notices must respect notification_preferences for that user before being queued.

### 10. Subscription & billing (trial, KES 299/month, KES 2,999/year)

#### 10.1 Plans

| Plan    | Price     | Billed         |
| ------- | --------- | -------------- |
| Monthly | KES 299   | Every 30 days  |
| Annual  | KES 2,999 | Every 365 days |

#### 10.2 Trial

Every new household gets subscriptions.status = 'trialing' with trial_ends_at = created_at + 30 days, set automatically at signup — no payment method or plan selection required to start using the product.

The frontend trial banner (Section 5.4) counts down from trial_ends_at.

A cron job emails trial_ending_soon at day 27 and flips status to expired (and emails trial_ended) once trial_ends_at passes with no paid plan selected.

#### 10.3 Choosing a plan and paying (M-Pesa STK Push)

POST /billing/subscribe { plan_code: 'monthly'|'annual', msisdn: '2547XXXXXXXX' }
-> creates subscriptions.plan_id, creates a 'pending' invoice
-> calls Safaricom Daraja STK Push API (Lipa Na M-Pesa Online) with the amount and msisdn
-> returns 202 with a checkout_request_id for the frontend to poll/display "Check your phone"

POST /billing/mpesa/callback (Safaricom calls this webhook)
-> verify the callback signature/source IP per Daraja docs
-> on success: mark invoice 'paid', set subscriptions.status='active',
current_period_end = now() + 30d or 365d, send payment_receipt email
-> on failure/cancel: mark invoice 'failed', send payment_failed email, leave status as-is

Card payments (optional, for diaspora/non-M-Pesa users) can be added later through a gateway that supports Kenyan cards and recurring tokens, e.g. Flutterwave or Pesapal, following the same invoice/webhook pattern.

#### 10.4 Renewals, grace period, and enforcement

M-Pesa STK Push cannot be silently auto-charged like a card — it requires the customer to approve the prompt on their phone each time. So a daily renewal cron finds subscriptions where current_period_end is within 3 days, sends subscription_renewing_soon, and on the renewal date itself triggers a fresh STK Push to the stored msisdn.

If the renewal charge is not completed by current_period_end, set status to past_due (not immediately expired) and start a 3-day grace period: the household keeps read access and can still trigger a manual retry from the billing page, but new writes are blocked by SubscriptionGuard (Section 6.2).

If still unpaid after the grace period, set status to expired; the frontend paywall (Section 5.4) takes over.

cancel_at_period_end lets a user cancel without losing access they already paid for — access continues until current_period_end, then status becomes canceled.

### 11. API reference (summary)

| Domain        | Method & path                                                                          | Notes                                       |
| ------------- | -------------------------------------------------------------------------------------- | ------------------------------------------- |
| Auth          | POST /auth/signup, /auth/login, /auth/refresh, /auth/logout                            | See Section 8.3 for OTP-related auth routes |
| Transactions  | GET/POST /transactions, DELETE /transactions/:id                                       | filter query params: type, q, from, to      |
| Budgets       | GET/POST /budgets, PATCH /budgets/:id                                                  | scoped to period_month                      |
| Goals         | GET/POST /goals, POST /goals/:id/contribute                                            |                                             |
| Debts         | GET/POST /debts, POST /debts/:id/repay                                                 |                                             |
| Bills         | GET/POST /bills, PATCH /bills/:id/pay                                                  |                                             |
| Household     | GET /household, POST /household/invite, DELETE /household/members/:id                  |                                             |
| Reports       | GET /reports/summary, GET /reports/export.csv                                          |                                             |
| Billing       | GET /billing/plans, POST /billing/subscribe, POST /billing/cancel, GET /billing/status |                                             |
| Notifications | GET/PATCH /notifications/preferences                                                   |                                             |

All list endpoints are paginated (?page=&limit=) and household-scoped automatically from the JWT — clients never pass household_id explicitly.

### 12. Security checklist

Enforce HTTPS everywhere; HSTS enabled.

Store secrets (DB URL, JWT signing key, email/SMS/M-Pesa API keys) in environment variables or a secrets manager — never in source control.

Rate-limit all auth and OTP endpoints per IP and per account (Redis-based, e.g. 10 requests/minute).

Validate and sanitize every input server-side (the prototype's client-side esc() escaping is a UI nicety only, not a security control).

Use parameterized queries/ORM (never string-built SQL) to prevent injection.

Log security-relevant events (login, password change, OTP failures, role changes, billing changes) to an append-only audit table.

CORS: restrict the API to the known frontend origin(s).

Verify every M-Pesa callback against Safaricom's documented source IPs/credentials before trusting it — never mark an invoice paid from an unauthenticated request.

Encrypt backups at rest; restrict production database access to the backend service role only.

### 13. Environment variables

DATABASE_URL=
REDIS_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
EMAIL_PROVIDER_API_KEY=
EMAIL_FROM_ADDRESS=notifications@famfin.app
SMS_PROVIDER_API_KEY= # optional, for SMS OTP
MPESA_CONSUMER_KEY=
MPESA_CONSUMER_SECRET=
MPESA_SHORTCODE=
MPESA_PASSKEY=
MPESA_CALLBACK_URL=https://api.famfin.app/billing/mpesa/callback
APP_BASE_URL=https://app.famfin.app
TRIAL_LENGTH_DAYS=30
PLAN_MONTHLY_PRICE_KES=199
PLAN_ANNUAL_PRICE_KES=2999

### 14. Deployment & DevOps

Frontend: build as a static SPA bundle, deploy to Vercel/Netlify/S3+CloudFront; configure it to call the API's public base URL via an environment-specific .env.

Backend: containerize (Docker); deploy to Render/Railway/Fly.io for simplicity or AWS ECS/Elastic Beanstalk for more control; run the API and the background worker as separate processes/services so a slow email provider never blocks API latency.

Database: managed PostgreSQL (e.g. RDS, Supabase, Neon, or the hosting provider's managed Postgres) with automated daily backups and point-in-time recovery enabled.

Scheduler: cron-style jobs (trial expiry check, renewal charge attempts, bill-due reminders, budget-threshold checks) run hourly or daily via the worker's scheduler (BullMQ repeatable jobs or a dedicated cron service).

CI/CD: run lint + tests + a database migration dry run on every pull request; migrate the database as a separate, reviewed step before deploying new backend code.

Monitoring: structured logging (e.g. pino/winston) shipped to a log aggregator; error tracking (e.g. Sentry) on both frontend and backend; uptime checks on /health and on the M-Pesa callback endpoint specifically, since a silent failure there stops renewals from ever completing.

### 15. Testing plan

| Layer       | What to test                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | OTP generation/expiry/attempt-limit logic; subscription state transitions (trialing→active→past_due→expired/canceled); budget percentage calculations; money formatting/rounding                                                                              |
| Integration | Full signup→OTP verify→login flow; M-Pesa STK Push request + callback handling against Safaricom's sandbox; email queue → provider → notification_log write                                                                                                   |
| End-to-end  | Signup through trial banner through subscribe-and-pay through renewed access, using the sandbox M-Pesa environment; household invite → accept → role-restricted actions                                                                                       |
| Security    | Attempt to access another household's data with a valid token for a different household (must be rejected); brute-force an OTP code (must lock out after the attempt limit); replay an old M-Pesa callback payload (must be rejected or treated idempotently) |
| Load        | Bill-reminder and renewal cron jobs against a household count representative of year-2/year-3 scale, to confirm the scheduler finishes its daily run inside its window                                                                                        |

### 16. Build roadmap (suggested milestones)

Foundations: database schema, auth (signup/login/JWT, no OTP yet), deploy skeleton frontend talking to the real API for Transactions and Budgets only.

Full data model: Goals, Debts, Bills, Household/members/roles wired to the API, replacing every remaining localStorage read/write in the prototype.

OTP & verification: email OTP for signup, login step-up, and password reset; audit logging.

Notifications: transactional email queue + templates (OTP first, then bill/budget/billing emails); notification preferences UI.

Billing: plans, trial countdown, M-Pesa STK Push subscribe flow, webhook handling, invoices, paywall gating.

Renewals & hardening: renewal cron, grace period, dunning emails, security checklist pass, load testing, and sandbox-to-production M-Pesa cutover.
