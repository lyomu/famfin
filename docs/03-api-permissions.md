# REST API contract and authorization supplement

Proposed base `/api/v1`; map source paths under this prefix. Use JSON, camelCase or snake_case consistently (proposed camelCase for new DTOs; adapt original prototype fields through mappings). UUID identifiers; money decimal strings; date YYYY-MM-DD; UTC ISO timestamps. Standard error `{code,message,requestId,fieldErrors?}`; no sensitive info. Lists `{items,page,limit,total}` with bounded limit, deterministic ordering. 401 invalid session, 403 permission/verification denial, 404 inaccessible tenant resource, 409 conflict, 422 invalid business operation, 402 subscription restriction, 429 rate limit. Swagger documents DTOs, examples, scopes, errors and pagination. No endpoint returns raw credentials. Auth access token in memory only, refresh via HttpOnly cookie, never in JSON/frontend state.

## Routes (original plus proposed missing endpoints)
| Area | Endpoints (relative to base) | Key contract |
|---|---|---|
| Auth | POST /auth/signup, /auth/login, /auth/otp/verify, /auth/otp/resend, /auth/password/forgot, /auth/password/reset, /auth/refresh, /auth/logout | Signup email/password/fullName/householdName or invite token; verify purpose/challenge/code; login returns authenticated session or short-lived challenge; reset revokes sessions; generic resend/forgot 202 |
| Profile | GET/PATCH /users/me; POST /users/me/password/change, /users/me/email/change, /users/me/email/verify; GET /users/me/sessions; DELETE /users/me/sessions/:id | reauth for sensitive changes; verify new email; allow own settings; no arbitrary role changes |
| Household | GET /households; POST /households/:id/switch; GET/PATCH /household; GET /household/members; POST /household/invite; POST /household/invitations/accept; DELETE /household/invitations/:id; PATCH/DELETE /household/members/:id | Active membership validated per request; invite bound to verified email; no tenant role from client token alone; owner transfer separate approved workflow |
| Categories | GET/POST /categories; PATCH /categories/:id | archived categories retained for reports; owner/admin mutate |
| Transactions | GET/POST /transactions; GET/PATCH/DELETE /transactions/:id | type, category, q, from, to, page, limit; date, description, method, amount, type; linked records protected |
| Budgets | GET/POST /budgets; GET/PATCH/DELETE /budgets/:id | categoryId, periodMonth, allocated; usage derived server-side |
| Goals | GET/POST /goals; GET/PATCH/DELETE /goals/:id; GET /goals/:id/contributions; POST /goals/:id/contribute; POST /goals/:id/contributions/:entryId/reverse | target, targetDate, name; contribution amount/date; audited corrections |
| Debts | GET/POST /debts; GET/PATCH/DELETE /debts/:id; GET /debts/:id/repayments; POST /debts/:id/repay; POST /debts/:id/repayments/:entryId/reverse | original, monthlyPayment, dueDate; amount/date/category/method, linked expense; no negative balance |
| Bills | GET/POST /bills; GET/PATCH/DELETE /bills/:id; PATCH /bills/:id/pay; POST /bills/:id/reverse-payment | name/category/amount/dueDate; paidAt, method, linked expense; no repeated payment |
| Reports | GET /reports/summary; GET /reports/export.csv; GET /reports/export.json | date range/category filters; aggregate from source; full authorized dataset; formula injection protection |
| Billing | GET /billing/plans, /billing/status, /billing/invoices; POST /billing/subscribe, /billing/retry, /billing/cancel; PATCH /billing/renewal; GET /billing/payments/:id; POST /billing/mpesa/callback | planCode and normalized phone; owner-only billing mutations and invoice detail; 202 pending checkout; callback provider trust verification, not user JWT; plan price on server |
| Notifications | GET/PATCH /notifications/preferences | own preferences only; mandatory events cannot be disabled |
| Support | GET/POST /support/tickets; GET /support/tickets/:id; POST /support/tickets/:id/messages | verified active account, customer ownership on every read/write; no household/subscription guard; text-only; paginated threads; replies reopen |
| Founder support | GET /admin/support, /admin/support/:id; POST /admin/support/:id/messages, /admin/support/:id/state | separate founder audience/grant/session; trusted origin for writes; audited content-free metadata; replies await customer |
| Notices | GET /announcements; POST /announcements/:id/dismiss | authenticated account, current published window; own dismissal only; independent of household entitlement |
| Unsubscribe | POST /announcements/unsubscribe | public, throttled signed capability with explicit confirmation; disables only product updates; no GET mutation |
| Founder announcements | GET/POST /admin/announcements; POST /admin/announcements/:id/draft, /preview, /publish, /cancel, /archive | founder audience/grant/session; trusted writes; versioned saved preview plus confirmation/recent password for publication; production email publication blocked; see 22-platform-admin.md |
| Health | GET /health/live, /health/ready | no secrets, separate readiness check |

For destructive deletion of budgets/goals/debts/bills with history, archive or deny until correction/retention rule is approved; never cascade away records. Mutation endpoints with financial or provider side effects require `Idempotency-Key`. Respond with canonical resource and related operation reference. Specify exact DTO fields, required/optional, enums, examples and OpenAPI schemas during relevant phase; this is a contract baseline, not a generated OpenAPI document. Use no mock endpoints for completed phases.

## Proposed role matrix (D05)
| Capability | Owner | Administrator | Contributor | Viewer |
|---|---|---|---|---|
| View household financial data/reports | Yes | Yes | Yes | Yes |
| Create transactions | Yes | Yes | Own | No |
| Modify/delete transactions | Yes | Yes | Own, unlinked | No |
| Manage budgets/goals/debts/bills/categories and financial side actions | Yes | Yes | No pending explicit grant | No |
| Invite/manage non-owner members | Yes | Yes (no owner grant) | No | No |
| Manage household settings | Yes | Yes, non-sensitive | No | No |
| Manage billing/invoices/renewal | Yes | No | No | No |
| View entitlement state | Yes | Yes | Yes | Yes |
| Full household data export/deletion/ownership | Yes | No | No | No |
| Personal settings | Yes | Yes | Yes | Yes |

Subscription guard runs after authentication and membership/role checks. trialing/active allow role-authorized access; past_due read-only for finance and household mutations; expired/canceled deny normal finance reads/writes. Owner recovery billing, auth, personal security, household switching and approved data rights remain accessible. Effective entitlement computed from timestamps at request time, not solely cron status; guard exceptions explicit allowlist, tested for each state. Removal/revocation must take effect immediately despite an unexpired access token. Invitation acceptance does not grant a new trial. Never allow client-supplied role/owner fields to escalate privileges.

## Routes added by the UI redesign (2026-12-24)
| Route | Access |
|---|---|
| `POST /auth/password/verify-code` | Public, rate limited. Wrong guesses use the code's 5 attempts; a correct check does not consume the code. |
| `GET/PUT/DELETE /users/me/avatar` | Own account only. |
| `GET /household/members/:id/avatar` | Active members of the same household. |
| `POST /budgets/copy-previous` | Same roles as creating a budget. Atomic; skips existing budgets and archived categories. |
| `GET/POST /admin/settings` | Founder, recent password confirmation; writes are audited. |
| `GET /admin/users/:id/activity` | Founder. Allowlisted audit events; finance events carry a name only. |
| `POST /admin/users/:id/actions` | Adds `revoke_session`, timed `suspend` with optional email, and `revoke_sessions` with optional forced password reset. |

Login now answers `email_not_found` or `wrong_password`. After a correct password it may answer `account_suspended` or `password_reset_required`.
