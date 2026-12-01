# Product requirements and proposed decision register

Status: implementation supplement drafted from original specification; decisions below are proposals until confirmed by the product owner. Phase 0 may record them; do not release affected features without approval. Keep a dated approval record here.

## Product boundary
MVP: responsive household web app; email/password and verification; transactions, budgets, savings goals, debts, bills, members, reports; notifications; household subscription and M-Pesa STK; account/household settings. No bank sync, direct bill settlement, transfers, native apps, AI, SMS OTP, card billing or lending in MVP. Original theme and design are the baseline. All monetary values KES. Dates are presented in Africa/Nairobi; timestamps UTC.

## Decisions to confirm
| ID | Conflict / missing rule | Proposed baseline | Gate |
|---|---|---|---|
| D01 | Sections 1/10 say KES 299 monthly; section 7 seed and section 13 env say 199 | KES 299 monthly, 2,999 annual; one canonical plan catalog; no duplicated client prices; 30/365-day periods as original | Before billing |
| D02 | Trial starts at signup in original; unverified users may lose trial time | Preserve original signup start (30 exact days); unverified users cannot enter app; invitees do not create/reset trial | Before auth |
| D03 | JWT assumes household but users may belong to multiple | Explicit active household context; list memberships, switch via server-validated endpoint, clear client cache; invitations join existing household, no duplicate household creation | Before auth |
| D04 | Expired/canceled paywall conflicts with mutation-only guard | Trial/active full role access; past_due read only; expired/canceled no regular finance routes; auth, membership switch, billing/status, security settings and authorized export/deletion request remain accessible; billing recovery only owner | Before access guard |
| D05 | Contributor own-entry permission is unclear for shared entities | Contributor creates/edits/deletes own transactions; may record contributions/repayments/bill settlement only if explicitly permitted in a later approved matrix; owner/admin manage shared records. Viewer read only. Owner only billing, ownership and household deletion. Admin cannot grant owner or remove owner | Before core modules |
| D06 | Paying bills/repaying debts/contributing may double count | Manual recording only. Bill payment and debt repayment create a linked expense when confirmed; goals are internal allocations, not expenses. No second expense for a linked action; allow linking an existing expense if explicitly supported. Goal savings separate from cash-flow totals. Corrections reverse/adjust history atomically; no silent balance changes | Before finance modules |
| D07 | No category, rollover or budget alert rules | Household-owned income/expense categories with defaults; unique budget per expense category/month; no automatic carryover of unspent allocation; optional copy previous month; threshold 80/100% once per budget/month per threshold; dashboard totals are derived from transactions | Before finance modules |
| D08 | Renewal opt-in, phone and early payments unspecified | Store verified/confirmed billing phone separately; obtain explicit permission for renewal prompts; manual renewal available; no silently debited funds; early renewals extend from later of current expiry or confirmed payment time; MVP no mid-period proration; one pending checkout per invoice; prevent duplicate charges and reconcile late successes | Before billing |
| D09 | Existing localStorage data may be demo or real | Never auto-upload sample data. Offer optional previewed explicit one-time import only if prototype contains real data and product owner approves; deduplicate and validate imports; local data removal only after confirmation | Before migration |
| D10 | Retention/export, ownership transfer, deletion | Owner may request full household export/deletion; member can request own account rights; define retention, backup expiration, consent, notices, legal holds and transfer policy before release; no cascading loss by default | Before launch |
| D11 | Login step-up optional; change phone/email flows incomplete | Email OTP on signup/reset and new-device login; reauthentication for sensitive changes; email change verifies new address, alerts old address; SMS/phone verification deferred unless explicitly required; payment phone confirmation is not ownership verification | Before auth |
| D12 | Actual providers/hosting/domain not selected | Postmark proposed; Daraja sandbox; Docker Compose locally; production host/domain and provider credentials to be confirmed; no live provider calls without approval | Before external integration |

## Core acceptance rules
- All new households begin with empty data (apart from default categories/preferences and trial); sample fixtures only in test/demo.
- Dashboard shows income, expenses and net for the selected date range; no cash balance claim unless opening balances/accounts are explicitly defined. Budget usage uses expense transactions by matching category and local calendar month. Money never uses JS floating point arithmetic.
- Transactions allow filtering by dates/type/category/search and editing/deleting subject to policy. Linked entries are corrected through the owning workflow. Goals track target and contribution history; no overfunding by default unless approved. Debt balance cannot become negative. Bills have upcoming/paid/overdue status computed consistently; duplicate settlement prevented.
- Settings distinguish personal profile/security/preferences from household name/members/billing; UI reflects roles and server rules. Marketing updates opt-in, mandatory OTP/security/receipts independent of marketing preference. Required transactional invitation notices not blocked by marketing opt-out.
- Reports/export use the same definitions and filters as dashboard. Full export is not the current paginated page. Export permission, scope and safe CSV encoding must be tested.
- Use existing UI components, not a redesign. Add loading, empty, error, retry, validation, confirmation, disabled and read-only states; keyboard, focus and contrast checks. No nonfunctional controls.

## Approval record
| Date | Decision | Status | Notes |
|---|---|---|---|
| 2026-11-30 | D02 | Approved as proposed | Recorded by the product owner via the Phase 1 gate question in the Claude Code session. |
| 2026-11-30 | D03 | Approved as proposed | Same. |
| 2026-11-30 | D04 | Approved as proposed | Same. |
| 2026-11-30 | D11 | Approved as proposed | Same. Phase 1 implements email-change/phone flows only to the extent listed in docs/08-phase-1-report.md; remainder deferred explicitly. |
| 2026-11-30 | D05 | Approved as proposed | Product owner explicitly approved for Phase 2 in this session; Contributor may edit/delete only own unlinked transactions. |
| 2026-11-30 | D07 | Approved as proposed | Product owner explicitly approved for Phase 2 in this session; budget alerts remain Phase 4. |
| 2026-11-30 | D06 | Approved as proposed | Product owner explicitly approved for Phase 3 code work in this session; bill/debt settlements create linked expenses, goals remain internal allocations, corrections are audited and atomic. |
| 2026-11-30 | D09 | Approved as proposed | Product owner explicitly approved for Phase 3 code work in this session; no automatic prototype import, and any actual import still needs separate previewed approval. |
| 2026-11-30 | Prototype deviations (docs/06 §3) | Approved as proposed | Product owner explicitly approved all seven deviations listed in docs/09-phase-2-handover.md §0. |
| 2026-11-30 | P3-1 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Roles for contributions, repayments, bill payments and reversals: Owner and Administrator only; Contributor and Viewer read-only; allowed roles kept in one constant. |
| 2026-11-30 | P3-2 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Goal overfunding rejected (exceeds_target); target cannot be edited below the saved amount. |
| 2026-11-30 | P3-3 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Goals, debts and bills with any history are archived, never deleted; without history DELETE is allowed and audited; nothing cascades. |
| 2026-11-30 | P3-4 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Reversal marks the entry reversed, restores the figure and soft-deletes the linked expense in the same transaction; Owner/Administrator only; optional reason up to 200 characters. |
| 2026-11-30 | P3-5 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Bill payments are for the full bill amount; one active payment per bill; no partial payments or recurrence in Phase 3. |
| 2026-11-30 | P3-6 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Exports: transactions CSV for Owner/Administrator; full household JSON for Owner only and available when expired/canceled (D04); both audited with counts only. |
| 2026-11-30 | P3-7 | Approved as proposed | Product owner approved in this session (docs/11-phase-3-handover.md section 0): Dates follow Phase 2 rules (real dates 2000-01-01 to 2100-12-31, Nairobi today); no future-date restriction. |
| 2026-12-01 | P4-1 through P4-7 | Approved as proposed | Product owner replied "proceed" to the explicit question asking whether to approve all seven proposed Phase 4 policies in `docs/12-phase-4-handover.md` section 0. |
| 2026-12-01 | D01, D08, D12, P5-1 through P5-4 | Approved as proposed in `docs/14-phase-5-handover.md` section 0 | Product owner replied "i approve" to the explicit approval question. D12 permits Daraja sandbox and an explicitly enabled local fake only; Postmark and hosting remain unselected. |
| 2026-12-01 | P5-4 Daraja query evidence handling | Approved fail closed | The owner replied "yes" to the specific proposal to keep sandbox query success in `reconciling` when the official public query contract does not independently supply amount, currency and receipt evidence. Such a result never activates access. |
| 2026-12-01 | D10 | Approved as written in `docs/17-phase-6-decisions.md` | Product Owner explicitly replied “Approve D10 as written” to the Phase 6 decision request. Numeric windows and transfer/export/deletion rules are now approved for implementation; Kenya-specific legal review remains a release gate. |
