# Customer Account + Payment Approval + App Handover System

## Read-only architecture audit

**Repository:** `https://github.com/bayeziddev/shop.sayadbayezid.com`

**Audit scope:** repository structure, existing D1 migrations, Worker routes, authentication/RBAC, payment flow, portal flow, R2 access, admin SPA, frontend modules, tests and documentation were read only. No existing source file, migration, configuration or deployment file was changed.

**Implementation status of this document:** roadmap/design only. This file is the only planned addition from this audit.

---

## 1. Current system architecture map

### 1.1 Runtime and deployment

- Cloudflare Worker is the application backend and edge runtime.
- Hono + TypeScript handles SSR pages, public APIs, admin APIs, payment callbacks and portal APIs.
- D1 is the primary relational database.
- KV stores admin sessions, revocation markers, rate limits and cached operational values.
- R2 stores public media, client requirement files and invoice-related objects. Public and private prefixes are already separated in the current design.
- GitHub Actions runs build, typecheck, unit/integration tests, D1 backup, additive migrations and Worker deployment.
- GitHub Pages serves the public static storefront copy when split deployment is enabled. The Worker remains the source for payment, order, portal, invoice and admin pages.
- Existing environment secrets include `SESSION_SECRET`, `DATA_ENCRYPTION_KEY`, payment credentials, notification credentials and AI credentials.

### 1.2 Frontend architecture

- Public storefront: server-rendered HTML with small vanilla JavaScript modules under `public/assets/js/`.
- Existing customer-facing modules include checkout, portal, chat, quiz, course/student and tracking modules.
- Existing project portal shell is `/portal/:orderNumber` and is currently authenticated by an HMAC token in the URL.
- Admin UI: vanilla JavaScript SPA under `admin/assets/js/`, routed by URL hash and backed by `/api/admin/*`.
- Generic admin CRUD is driven by resource definitions in `admin/assets/js/main.js` and reusable UI primitives in `core.js`.
- New handover screens should follow this existing SPA pattern rather than introducing a new frontend framework.

### 1.3 Existing account types

#### Internal staff

The existing staff account is stored in `admins` and uses:

- `super_admin`
- `sales_support`
- `project_manager`
- `viewer`

Sessions are hashed and stored in KV. Admin mutations use origin checks and the `x-requested-with: admin` CSRF defence. Server-side permission checks exist in `worker/src/lib/rbac.ts`.

#### Existing student account

Migration `0009_courses.sql` introduces `students`, student login sessions and course enrollments. This is a course-specific account model and must not be silently repurposed as the general app-customer account without a separate compatibility decision.

#### Requested customer account

The requested customer must be a third account type, separate from both `admins` and `students`. Customers must never be assigned an internal staff role or receive `/api/admin/*` access.

### 1.4 Existing commerce and project flow

Current order flow:

```text
public package browsing
  → server-priced checkout
  → order created as unpaid
  → gateway/manual payment submitted
  → gateway validation or authorized admin verification
  → order becomes paid
  → project becomes confirmed
  → requirements_collected
  → in_development
  → client_review
  → revisions ↔ client_review
  → delivered
  → completed
```

Important existing guarantees:

- The Worker recomputes prices at checkout.
- `confirmPayment()` is the single payment-confirmation path and is idempotent.
- Invoice numbers are allocated after payment confirmation.
- Existing project transitions require payment before progressing.
- Requirements are encrypted with AES-256-GCM.
- Existing portal actions are blocked before payment.
- Existing portal links are HMAC-derived from the order number and `SESSION_SECRET`.

### 1.5 Existing security boundary

- Public R2 media is served only for keys beginning with `public/`.
- Private client files are served through Worker access checks.
- Requirements decryption requires an admin permission and is audit-logged.
- Audit records are written to `activity_log`; secret-like fields are redacted by the audit helper.
- Secrets are intended to remain in Wrangler/Worker secrets and must not be returned in ordinary API responses.
- Existing tests cover payment-before-requirements, invalid portal token, encryption, viewer RBAC, private course files and payment idempotency.

---

## 2. Gap analysis against the requested system

The following capabilities are not yet represented as a complete customer handover system:

- General customer registration and login separate from staff and students.
- Customer profile, email/phone ownership verification and consent records.
- Identity/KYC document submission, review, rejection, resubmission and retention workflow.
- Customer-to-project/application assignment independent of an order-number-only portal link.
- Separate payment approval state machine with installment and handover policy support.
- Handover-specific access entitlement that is more granular than `orders.payment_status = 'paid'`.
- Application overview and versioned handover records.
- Gmail account handover metadata and restricted secrets handling.
- Google Play Console handover metadata and restricted secrets handling.
- Encrypted secret vault for exceptional credential handover.
- Signing material vault with encryption, private R2 storage and explicit reveal/download audit logs.
- Versioned AAB, APK, source ZIP and project asset download center.
- Customer-visible file policy per file and per project.
- Chunked/multipart upload lifecycle for large files.
- Admin customer and app-handover management workspace.
- Customer download history and secret-access history.
- Project-level revenue, expenses, developer fee, developer payment and profit/loss ledger.
- Duplicate-proof transaction model connecting marketplace orders with customer/project payments.
- Customer account dashboard with locked sections and clear access reasons.

---

## 3. Target architecture

```text
                           ┌─────────────────────────┐
                           │ Internal staff accounts  │
                           │ admins + RBAC + KV       │
                           └────────────┬────────────┘
                                        │ staff-only APIs
                                        ▼
┌───────────────┐              ┌─────────────────────────┐
│ Customer web  │──HTTPS──────▶│ Cloudflare Worker/Hono  │
│ portal        │              │ auth + policy + APIs    │
└───────────────┘              └──────┬───────┬──────────┘
                                      │       │
                           ┌──────────┘       └──────────────┐
                           ▼                                 ▼
                    ┌─────────────┐                   ┌─────────────┐
                    │ D1          │                   │ KV          │
                    │ accounts,   │                   │ sessions,   │
                    │ projects,   │                   │ rate limits  │
                    │ payments,   │                   └─────────────┘
                    │ handover,   │
                    │ finance,    │                   ┌─────────────┐
                    │ audit       │                   │ private R2  │
                    └─────────────┘                   │ documents,  │
                                                      │ binaries,   │
                                                      │ signing     │
                                                      └──────┬──────┘
                                                             │
                                                      authorized stream
                                                             ▼
                                                    Customer/admin browser
```

### 3.1 Core design principles

1. Staff, customer and student identities remain separate.
2. Authentication identifies the actor; authorization is evaluated again for every resource and every endpoint.
3. Payment submission never unlocks handover data.
4. Only an authorized payment approval action can create or activate a handover entitlement.
5. Entitlement is checked per customer, project, section, file and secret operation.
6. Private R2 objects are never exposed through public URLs.
7. Secrets are never returned in ordinary list/detail responses.
8. Sensitive reads, reveals, downloads, approvals and revocations are audit events.
9. Existing marketplace orders, private links, course access and public storefront behaviour must continue to work during migration.
10. All database changes are additive D1 migrations; no destructive migration is allowed in the first implementation series.

---

## 4. Proposed additive data model

These are design candidates for review before implementation. Exact names can be adjusted during PR planning, but the boundaries must remain separate.

### 4.1 Customer identity and verification

#### `customers`

- `id`
- `email` and normalized email uniqueness where present
- `phone` and normalized phone uniqueness where present
- `password_hash` or the selected compatible authentication credential
- `full_legal_name`
- `business_name`
- `customer_type` (`individual` or `business`)
- `country`
- `address`
- `status` (`pending`, `active`, `suspended`, `closed`)
- `email_verified_at`
- `phone_verified_at`
- `last_login_at`
- `failed_login_count`
- `locked_until`
- `created_at`, `updated_at`

#### `customer_consents`

- `customer_id`
- consent type/version
- purpose text/version
- accepted timestamp
- IP/user-agent metadata where legally appropriate
- withdrawal timestamp

#### `customer_verifications`

- `customer_id`
- verification type (`email`, `phone`, `identity`, `business`)
- status (`pending`, `verified`, `rejected`, `resubmission_required`)
- reviewed by staff ID
- review note
- reviewed at
- version/submission number

#### `customer_identity_documents`

- `customer_id`
- document type
- private R2 key
- original filename, content type, size and checksum
- verification status
- rejection reason
- uploaded by/customer or staff marker
- retention/deletion fields
- created/reviewed timestamps

Identity documents must be stored below a private prefix such as `private/customers/{customerId}/identity/`. The file key must never be sent to the browser as a public URL.

### 4.2 Customer/project/application relationship

#### `customer_projects`

- `id`
- `customer_id`
- optional `order_id` linking an existing marketplace order
- project name and internal description
- project status
- handover status
- delivery date
- suspension/revocation fields
- assigned project manager
- created/updated timestamps

#### `customer_applications`

- `id`
- `customer_project_id`
- app name, icon key, package name
- description
- current version
- project status
- delivery date
- metadata JSON only for non-secret overview information

#### `project_order_links`

- `customer_project_id`
- `order_id`
- relationship type (`purchase`, `installment`, `legacy`, `marketplace`)
- unique constraint preventing duplicate accounting links
- linked by staff ID and timestamp

This relationship allows legacy orders and future commissioned projects to coexist without duplicating marketplace revenue.

### 4.3 Payment approval and handover policy

#### `customer_payment_records`

- `customer_id`
- `customer_project_id`
- optional `order_id`
- amount and currency
- payment method
- external transaction/reference ID
- submitted proof R2 key, if applicable
- status: `unpaid`, `payment_submitted`, `under_review`, `approved`, `rejected`, `partially_paid`, `refunded`
- submitted by
- reviewed/approved/rejected by
- review note and timestamps
- idempotency/reference constraints

The existing `orders.payment_status` remains the source for existing marketplace order payment mechanics. This new record is the business-level approval ledger for customer projects and must not create a second count of the same order payment.

#### `project_payment_installments`

- project/payment record ID
- installment sequence
- due amount and due date
- paid amount
- status
- approval timestamp

#### `handover_policies`

- project/application ID
- policy mode (`full_payment`, `milestone`, `manual_section_release`)
- minimum approved amount, if applicable
- allowed sections/files
- whether partial payment can unlock each section
- effective version
- configured/reviewed by staff

#### `handover_entitlements`

- customer ID
- project/application ID
- entitlement status (`locked`, `eligible`, `active`, `suspended`, `revoked`, `completed`)
- reason/status note
- source payment approval ID
- activated/revoked by staff ID
- timestamps

No entitlement may be activated by a screenshot upload alone.

### 4.4 Handover information and files

#### `handover_sections`

Section types should include:

- `application_overview`
- `gmail_account`
- `play_console`
- `signing_materials`
- `application_files`
- `support_maintenance`

Each section has an admin visibility state and a customer visibility state controlled by the handover policy.

#### `handover_metadata`

For Gmail and Play Console, store only non-secret metadata in D1:

- account/display name
- email/address
- ownership information
- developer account ID
- verification state
- instructions
- document references
- version and timestamps

Do not store passwords, OTPs, recovery codes or MFA secrets.

#### `handover_files`

- application/project/section IDs
- category (`aab`, `apk`, `source_zip`, `keystore`, `certificate`, `icon`, `feature_graphic`, `screenshot`, `privacy_policy`, `other`)
- private R2 key
- filename/content type/size/checksum
- app version
- description
- uploaded by
- customer visibility (`hidden`, `visible`, `downloadable`, `revoked`)
- release/version metadata
- created/updated timestamps

#### `secret_vault_items`

- project/application ID
- secret type and non-sensitive label
- encrypted ciphertext and IV
- encryption key version
- status (`active`, `rotated`, `revoked`, `destroyed`)
- last rotated/revoked timestamps
- created by

The encryption key must remain outside D1/KV/R2, preferably as a dedicated Worker secret or approved key-management integration. Plaintext must exist only in process memory during an explicitly authorized operation and must never be logged.

#### `upload_sessions`

For large AAB/APK/source ZIP files:

- upload ID
- target file metadata
- multipart/upload provider ID
- expected size/checksum
- uploaded bytes/part status
- expiry
- created by and project ID

### 4.5 Access and audit records

#### `customer_sessions`

Use hashed session tokens in KV or a dedicated session table, with:

- short-lived access/session token
- secure, HttpOnly, SameSite cookie
- revocation marker
- customer ID and session metadata
- idle/absolute expiry

#### `sensitive_access_log`

Record at minimum:

- actor type (`customer`, `admin`, `system`)
- actor ID
- action (`view`, `download`, `reveal`, `approve`, `reject`, `suspend`, `revoke`, `rotate`)
- entity/section/file/secret ID
- project/application/customer ID
- result (`allowed`, `denied`, `failed`)
- reason/policy version
- IP/user-agent where appropriate
- timestamp

Existing `activity_log` remains for staff activity. Sensitive customer/handover operations should also be represented in a dedicated, queryable audit table so customer access history is not mixed into general admin activity.

### 4.6 Financial management

The current schema has orders and payment totals but no complete project expense/developer-payable ledger. Add:

#### `project_financial_profiles`

- project ID
- agreed/customer budget
- developer fee estimate
- developer payable remaining
- estimated profit
- actual profit
- currency and timestamps

#### `project_financial_transactions`

- project ID
- optional order/payment/installment ID
- transaction type (`customer_payment`, `developer_fee`, `developer_payment`, `console_cost`, `testing_cost`, `design_cost`, `hosting_cost`, `api_cost`, `other_expense`, `refund`, `adjustment`)
- amount
- direction (`income` or `expense`)
- description
- external reference
- recorded by staff
- created/updated timestamps

#### `developer_payments`

Keep agreed developer fee separate from actual payments:

- project ID
- developer/admin/staff reference
- agreed fee
- actual paid amount
- remaining payable
- payment date/reference
- recorded by staff

Every marketplace order must link to a single financial source transaction. Reports must aggregate linked transactions, not sum duplicated order rows and payment records independently.

---

## 5. Authentication and authorization design

### 5.1 Customer authentication

- Add a dedicated customer auth module, separate from `worker/src/lib/auth.ts` staff sessions.
- Do not use `admins.role` for customers.
- Prefer email + password with verified email and optional verified phone, unless the owner selects OTP-only after a separate security review.
- Use the existing password hashing primitives only after confirming password policy and reset requirements.
- Add login rate limiting, account lockout/backoff, password reset and session revocation.
- Customer session cookies must be distinct from `__Host-admin_session`.
- Customer APIs must fail closed when customer identity, project ownership or entitlement is missing.

### 5.2 Staff permissions to add

Proposed permission boundaries:

- `customers.read`
- `customers.write`
- `customer_documents.read`
- `customer_documents.review`
- `customer_documents.download`
- `customer_payments.read`
- `customer_payments.approve`
- `customer_payments.reject`
- `handover.read`
- `handover.write`
- `handover.secrets.manage`
- `handover.secrets.reveal`
- `handover.files.upload`
- `handover.files.visibility`
- `handover.files.download`
- `handover.access.manage`
- `handover.audit.read`
- `finance.read`
- `finance.write`
- `finance.export`

Suggested defaults:

- Super Admin: all permissions.
- Project Manager: project/application/handover operational permissions, but no identity-document access or secret reveal unless explicitly granted.
- Sales/Support: customer profile and payment review permissions as assigned, no secret reveal and no signing-key access by default.
- Developer: project operational access only; no customer passwords, secret-vault plaintext, identity documents or signing private keys by default.
- Viewer: read-only non-sensitive business visibility; no identity documents, secrets, downloads or approvals.

Backend permission checks are mandatory even when the UI hides an action.

### 5.3 Customer authorization policy

For every customer endpoint:

1. Resolve customer session.
2. Resolve requested project/application.
3. Verify the customer owns the project/application.
4. Verify handover entitlement and policy section.
5. Return only the minimum fields allowed for that operation.
6. Write a sensitive access event when the operation is a protected read/download/reveal.

---

## 6. Payment and access-control pipeline

### 6.1 Required business pipeline

```text
customer_registered
  → project_created_or_order_linked
  → payment_submitted
  → payment_under_review
  → payment_approved
  → handover_policy_evaluated
  → entitlement_activated_for_allowed_sections
  → customer_views_or_downloads_authorized_material
  → handover_completed
```

Alternative terminal paths:

```text
payment_rejected → correction/resubmission
payment_partially_paid → only policy-approved sections
payment_refunded → entitlement suspended/revoked
project_suspended → customer access blocked
```

### 6.2 Hard rules

- Registration never grants handover access.
- Payment screenshot upload never grants handover access.
- `payment_submitted` and `payment_approved` are different states.
- An authorized admin approval is required for protected handover access.
- Partial payment unlocks only the sections explicitly allowed by the project policy.
- Refund, suspension or revocation must immediately deny future protected reads/downloads.
- Existing order/project payment confirmation must continue to work and must be linked idempotently to the customer ledger.
- Payment approval, rejection, refund and entitlement changes must be audit-logged.

### 6.3 Existing payment integration point

The current `confirmPayment()` function remains the gateway/manual payment source of truth for existing marketplace orders. The new design should add a post-confirmation integration step:

```text
existing gateway/admin verification
  → existing orders.payment_status = paid
  → create/update one customer payment record
  → evaluate customer project handover policy
  → activate only the permitted entitlement sections
```

This must be idempotent and must not allocate a second revenue transaction for the same order.

---

## 7. Customer portal design map

### 7.1 New routes/screens

Customer public/auth routes:

- `/customer/register`
- `/customer/login`
- `/customer/verify-email`
- `/customer/verify-phone`
- `/customer/forgot-password`
- `/customer/reset-password`
- `/customer/logout`

Authenticated customer routes:

- `/customer/dashboard`
- `/customer/profile`
- `/customer/projects`
- `/customer/projects/:id`
- `/customer/projects/:id/payment-history`
- `/customer/projects/:id/handover`
- `/customer/projects/:id/downloads`
- `/customer/projects/:id/account-information`
- `/customer/projects/:id/support`

The existing `/order/:no?t=` and `/portal/:no?t=` links remain compatible during migration. They may later become a legacy bridge that prompts the customer to claim/link the order after identity verification.

### 7.2 Customer dashboard sections

- My Profile
- My Applications
- My Projects
- Payment History
- App Handover
- Download Center
- Account Information
- Support / Maintenance

Locked states must explain the reason without leaking hidden metadata:

- Account verification incomplete.
- Payment not submitted.
- Payment under review.
- Payment not approved.
- Partial payment policy does not unlock this section.
- Access suspended or revoked.
- File is not yet made visible by admin.

### 7.3 Handover page sections

#### Application Overview

Show only approved non-secret fields:

- app name/icon
- package name
- description
- version
- project status
- handover status
- delivery date
- linked project summary

#### Gmail account

- account name and email
- ownership transfer instructions
- verification state
- customer-controlled password-change guidance
- no plaintext password in ordinary response

#### Google Play Console

- account name/email
- developer account ID
- owner information
- verification state
- console instructions
- no password/OTP/recovery secret in normal response

#### App signing

- certificate/public metadata as allowed by policy
- version and upload date
- secure instructions
- explicit authorized download/reveal action for private material
- warning and confirmation before sensitive download

#### Files/download center

- versioned file list
- category, filename, size, upload date, version and description
- visibility/status badge
- authorized download action
- no hidden file metadata in HTML, JavaScript or preloaded API responses

---

## 8. Admin dashboard design map

Add a dedicated top-level section: **Customer & App Handover Management**.

Suggested navigation:

- Customers
- Customer Verification
- Customer Projects
- Payments Awaiting Approval
- Applications
- Handover Workspaces
- Handover Files
- Secret Vault Access History
- Customer Download History
- Finance & Profit/Loss

### 8.1 Customer workspace

- Search/filter customers.
- View profile and verification status.
- Review identity/business documents in a protected view.
- Approve, reject or request resubmission with reason.
- Suspend/restore customer account.
- View linked orders/projects without duplicating records.
- View customer activity and support history.

### 8.2 Payment approval workspace

- Separate status filters for all requested payment states.
- Show amount, payment source, linked order/project and submitted proof.
- Require explicit “verified against statement/gateway” confirmation.
- Approve, reject or mark partial/refunded.
- Configure installment access policy.
- Display the exact handover sections that approval will unlock.
- Never unlock solely from uploaded proof.

### 8.3 Handover workspace

Checklist:

- [ ] Customer account verified
- [ ] Customer identity/business verification completed where required
- [ ] Payment approved
- [ ] Application overview completed
- [ ] Gmail information prepared
- [ ] Play Console information prepared
- [ ] Signing material uploaded and secured
- [ ] AAB uploaded
- [ ] APK uploaded
- [ ] Source code uploaded
- [ ] Customer-visible files reviewed
- [ ] Handover access enabled
- [ ] Customer download/access history reviewed
- [ ] Handover completed

### 8.4 Finance workspace

- Project budget.
- Customer payments.
- Outstanding balance.
- Developer fee estimate.
- Developer payments made.
- Remaining developer payable.
- Operating expense categories.
- Estimated profit.
- Actual profit.
- Transaction export.
- Duplicate-source warnings.

Financial data must remain staff-only and must not be returned by customer APIs.

---

## 9. API design map

### 9.1 Customer auth APIs

- `POST /api/customer/auth/register`
- `POST /api/customer/auth/login`
- `POST /api/customer/auth/logout`
- `GET /api/customer/auth/me`
- `POST /api/customer/auth/verify-email`
- `POST /api/customer/auth/verify-phone`
- `POST /api/customer/auth/forgot-password`
- `POST /api/customer/auth/reset-password`

### 9.2 Customer self-service APIs

- `GET /api/customer/profile`
- `PUT /api/customer/profile`
- `GET /api/customer/projects`
- `GET /api/customer/projects/:id`
- `GET /api/customer/projects/:id/payments`
- `GET /api/customer/projects/:id/handover`
- `GET /api/customer/projects/:id/files`
- `GET /api/customer/projects/:id/files/:fileId/download`
- `GET /api/customer/projects/:id/account-information`
- `POST /api/customer/projects/:id/support/messages`
- `POST /api/customer/projects/:id/payment-submissions`

Sensitive operations must use explicit endpoints, not a generic “return all project data” response:

- `POST /api/customer/projects/:id/secrets/:secretId/reveal`
- `GET /api/customer/projects/:id/signing-materials/:fileId/download`

Both require entitlement checks and create audit records.

### 9.3 Admin APIs

- `GET/POST/PUT /api/admin/customers`
- `GET /api/admin/customers/:id`
- `POST /api/admin/customers/:id/verification/approve`
- `POST /api/admin/customers/:id/verification/reject`
- `POST /api/admin/customers/:id/verification/resubmit`
- `GET/POST/PUT /api/admin/customer-projects`
- `POST /api/admin/customer-projects/:id/link-order`
- `GET/POST/PUT /api/admin/customer-projects/:id/payment-records`
- `POST /api/admin/customer-payments/:id/approve`
- `POST /api/admin/customer-payments/:id/reject`
- `POST /api/admin/customer-payments/:id/refund`
- `GET/PUT /api/admin/customer-projects/:id/handover-policy`
- `GET/PUT /api/admin/customer-projects/:id/handover`
- `POST /api/admin/customer-projects/:id/files/upload-session`
- `POST /api/admin/customer-projects/:id/files/complete`
- `PUT /api/admin/handover-files/:id/visibility`
- `POST /api/admin/handover-secrets`
- `POST /api/admin/handover-secrets/:id/rotate`
- `POST /api/admin/handover-secrets/:id/revoke`
- `GET /api/admin/handover-access-log`
- `GET /api/admin/customer-downloads`
- `GET/POST/PUT /api/admin/finance/projects`
- `GET/POST/PUT /api/admin/finance/transactions`
- `GET/POST/PUT /api/admin/finance/developer-payments`
- `GET /api/admin/finance/export.csv`

### 9.4 Legacy compatibility APIs

Do not remove immediately:

- `/api/portal/:orderNumber`
- `/api/portal/:orderNumber/requirements`
- `/api/portal/:orderNumber/upload`
- `/api/portal/:orderNumber/files/:id`
- `/api/portal/:orderNumber/messages`
- `/api/portal/:orderNumber/review`
- `/api/orders/lookup`
- existing gateway return/IPN/webhook endpoints

Introduce compatibility/linking gradually and keep current automated tests green.

---

## 10. File and secret security pipeline

### 10.1 Private R2 rules

- Identity documents: `private/customers/{customerId}/identity/...`
- Payment proofs: `private/projects/{projectId}/payments/...`
- Handover assets: `private/projects/{projectId}/handover/...`
- Signing materials: `private/projects/{projectId}/signing/...`
- Source/APK/AAB: `private/projects/{projectId}/releases/...`
- Never use `/media/*` for private objects.
- Never put private R2 keys into public HTML or ordinary list APIs.
- Use `Content-Disposition: attachment`, `private, no-store`, `nosniff` and a strict content type allow-list for downloads.
- Validate size, MIME type, extension, checksum and project ownership.

### 10.2 Large file upload pipeline

1. Admin requests an upload session with target category/version/size/checksum.
2. Worker validates permission and creates a short-lived multipart session.
3. Browser uploads chunks directly only through an authorized private upload mechanism.
4. Worker completes the multipart upload and verifies size/checksum.
5. D1 metadata is inserted only after successful completion.
6. Admin explicitly sets customer visibility.
7. Customer receives only an authorized download endpoint after entitlement checks.
8. Every download is logged.

### 10.3 Secret-vault pipeline

1. Admin starts a secret create/rotate action with explicit permission.
2. Worker encrypts the secret using a Worker-held key outside D1/KV/R2.
3. Only ciphertext, IV, key version and non-sensitive label are persisted.
4. Normal list/detail APIs return status and masked label only.
5. Reveal requires a dedicated permission, explicit confirmation and a short-lived one-time response.
6. Reveal/download is logged with actor, reason, project and secret ID.
7. OTPs, recovery codes and MFA secrets are never stored.
8. Password rotation and revocation invalidate old records.

---

## 11. Financial data pipeline

```text
marketplace order
  → one linked customer/project payment source
  → approved payment transaction
  → outstanding balance calculation
  → project expenses and developer obligations
  → estimated profit
  → actual profit after recorded costs/payments
```

Rules:

- `orders.paid_amount` remains the payment gateway/order fact.
- A linked financial transaction references the order/payment; it does not duplicate the amount as a second income source.
- Developer fee is an obligation/estimate, not automatically a payment.
- Developer payment is a separate transaction.
- Refunds reverse or offset the original income transaction.
- All calculations use integer Taka and explicit transaction direction.
- Reports must show source IDs and reconciliation warnings.

---

## 12. Phased implementation roadmap

### Phase 0 — Final decisions and safety contract

- [ ] Confirm whether customers use email/password, phone/password, OTP, or a hybrid.
- [ ] Confirm legal necessity and retention period for NID/business documents.
- [ ] Confirm which staff roles can review identity documents.
- [ ] Confirm which staff roles can manage/reveal signing materials.
- [ ] Confirm whether customer accounts should be linked automatically by verified email/phone or manually by staff.
- [ ] Confirm installment payment rules and per-section handover policies.
- [ ] Confirm whether any exceptional credential must ever be transferred; prefer ownership transfer/password reset instead.
- [ ] Confirm finance categories, currencies and reporting periods.
- [ ] Define data deletion, account closure and legal hold behaviour.
- [ ] Present this revised plan for approval before PR 1.

### Phase 1 — Customer identity foundation

- [ ] Add additive migration for `customers`, sessions/verification records, consents and identity-document metadata.
- [ ] Add customer auth service and separate session cookie.
- [ ] Add registration, login, logout, verification and password reset APIs.
- [ ] Add customer profile screen and validation.
- [ ] Add rate limits, lockout/backoff and duplicate account checks.
- [ ] Add customer-specific security headers and CSRF/origin rules.
- [ ] Add identity document private upload and admin review endpoints.
- [ ] Add document review status and resubmission flow.
- [ ] Add identity access audit events.
- [ ] Add unit/integration/E2E tests for account separation from staff.

### Phase 2 — Customer/project/order linking

- [ ] Add `customer_projects`, `customer_applications` and order-link tables.
- [ ] Add admin customer/project creation screens.
- [ ] Add safe legacy order claim/link flow.
- [ ] Prevent duplicate order-to-finance/customer links.
- [ ] Keep existing order-number portal links working.
- [ ] Add customer dashboard listing only owned projects/applications.
- [ ] Add tests for cross-customer access denial.

### Phase 3 — Payment approval and entitlement policy

- [ ] Add payment records, installment records, handover policies and entitlements.
- [ ] Map existing `orders.payment_status` into the new approval ledger idempotently.
- [ ] Add payment states: unpaid, payment submitted, under review, approved, rejected, partially paid and refunded.
- [ ] Add admin payment approval/rejection/refund actions.
- [ ] Require explicit approval confirmation for manual verification.
- [ ] Add policy evaluation after approval.
- [ ] Add entitlement activation/revocation/suspension.
- [ ] Add locked customer UI and safe status messages.
- [ ] Add tests proving screenshot upload cannot unlock access.
- [ ] Add tests proving partial payment unlocks only policy-approved sections.

### Phase 4 — Application handover overview and metadata

- [ ] Add application overview editor.
- [ ] Add Gmail metadata section without plaintext credentials.
- [ ] Add Google Play Console metadata section without plaintext credentials.
- [ ] Add handover checklist and completion state.
- [ ] Add customer-facing handover overview.
- [ ] Add admin/customer visibility rules per section.
- [ ] Add audit events for every protected section view.

### Phase 5 — Secret vault and signing material protection

- [ ] Choose and document the encryption-key management approach outside D1/KV/R2.
- [ ] Add encrypted secret-vault table and crypto versioning.
- [ ] Add create/rotate/revoke operations.
- [ ] Add explicit reveal permission separate from ordinary handover access.
- [ ] Add short-lived/one-time reveal response.
- [ ] Add signing material metadata and private file storage.
- [ ] Add secure customer download policy for signing materials.
- [ ] Add tests ensuring secrets never appear in ordinary API, HTML, logs or exports.
- [ ] Add tests for access denial and audit records.

### Phase 6 — Application files and download center

- [ ] Add versioned handover-file metadata.
- [ ] Add categories for AAB, APK, source ZIP, icon, feature graphic, screenshots, privacy policy and other assets.
- [ ] Add secure chunked/multipart upload sessions.
- [ ] Add checksum/size/type validation.
- [ ] Add admin customer-visibility controls.
- [ ] Add customer download center.
- [ ] Add authorized download endpoints with no public R2 URL.
- [ ] Add download history and failed/denied download audit records.
- [ ] Add tests for cross-project download denial and hidden metadata.

### Phase 7 — Admin handover management UI

- [ ] Add Customer navigation group to admin SPA.
- [ ] Add customer list/detail/review views.
- [ ] Add payment approval queue.
- [ ] Add project/application assignment view.
- [ ] Add handover checklist workspace.
- [ ] Add Gmail/Play Console/signing/file tabs.
- [ ] Add download and secret-access history views.
- [ ] Add permission-aware controls and server-side enforcement.
- [ ] Add mobile-responsive behaviour consistent with the existing admin UI.

### Phase 8 — Customer portal UI migration

- [ ] Add customer auth screens.
- [ ] Add customer dashboard and profile.
- [ ] Add My Projects/My Applications views.
- [ ] Add payment history and locked-state UX.
- [ ] Add handover page and download center.
- [ ] Add account-information section that exposes only authorized non-secret data.
- [ ] Add support/maintenance messages.
- [ ] Add migration/claim prompt from legacy `/portal/:orderNumber` links.
- [ ] Ensure public GitHub Pages export never includes customer routes or customer data.

### Phase 9 — Business finance and profit/loss

- [ ] Add finance profile and transaction migrations.
- [ ] Add project budget and expense entry.
- [ ] Add developer fee and actual developer payment separation.
- [ ] Add console/testing/design/hosting/API/other expense categories.
- [ ] Add outstanding balance, estimated profit and actual profit calculations.
- [ ] Add reconciliation checks against orders and approved payments.
- [ ] Add finance dashboard and CSV export.
- [ ] Restrict all financial routes to staff permissions.
- [ ] Add duplicate-payment and refund accounting tests.

### Phase 10 — Hardening, migration and release

- [ ] Run migration against a staging D1 database first.
- [ ] Back up production D1 before every migration.
- [ ] Verify private R2 prefixes and object access.
- [ ] Run secret-leak scans against source, logs, responses and exports.
- [ ] Run typecheck, unit, integration and E2E tests.
- [ ] Test customer/staff/student account separation.
- [ ] Test payment approval, refund and revocation paths.
- [ ] Test legacy marketplace checkout and portal links.
- [ ] Test mobile customer and admin layouts.
- [ ] Update `docs/SPEC.md`, `docs/RUNBOOK.md`, deployment secrets documentation and privacy policy.
- [ ] Perform a manual security review before production enablement.

---

## 13. Required test matrix

### Identity separation

- [ ] Customer cannot log in through staff login.
- [ ] Staff cannot obtain a customer session through customer login.
- [ ] Customer session cannot call `/api/admin/*`.
- [ ] Student session cannot access customer projects.
- [ ] One customer cannot view another customer's projects, files or secrets.

### Payment and entitlement

- [ ] Registration leaves all handover sections locked.
- [ ] Payment screenshot upload leaves all protected sections locked.
- [ ] Pending-review payment leaves all protected sections locked.
- [ ] Authorized approval activates only the configured sections.
- [ ] Partial approval follows the saved policy.
- [ ] Rejection permits correction/resubmission but does not grant access.
- [ ] Refund suspends/revokes entitlement.
- [ ] Repeated webhook/admin approval is idempotent.

### Data and secret protection

- [ ] Identity document object is never available through `/media/*`.
- [ ] Source/APK/AAB/signing files are never public.
- [ ] Ordinary project API responses contain no secret plaintext or private R2 key.
- [ ] Customer HTML/JavaScript contains no locked file metadata.
- [ ] Secret reveal requires explicit permission and creates an audit event.
- [ ] Secret values are absent from logs and CSV exports.
- [ ] Download history records allowed and denied attempts as designed.

### Legacy regression

- [ ] Existing checkout pricing parity remains green.
- [ ] Existing gateway return/IPN/webhook flow remains green.
- [ ] Existing invoice numbering remains gapless.
- [ ] Existing order-number portal links remain usable during migration.
- [ ] Existing requirements encryption and payment gate remain green.
- [ ] Existing course/student login and enrollment remain unchanged.
- [ ] GitHub Pages export excludes admin, customer, portal, order, invoice and API routes.

### Finance

- [ ] One order payment cannot create duplicate income transactions.
- [ ] Installment payments aggregate correctly.
- [ ] Developer fee estimate is not counted as paid developer payment.
- [ ] Refunds reduce actual income correctly.
- [ ] Estimated and actual profit use documented formulas.
- [ ] Customer APIs never expose internal finance records.

---

## 14. Explicit non-goals for the first release

- Do not store OTPs, recovery codes or MFA secrets.
- Do not expose passwords through customer or staff dashboards.
- Do not use public R2 URLs for private data.
- Do not replace the existing staff authentication system with customer roles.
- Do not silently convert the course `students` table into general customers.
- Do not remove legacy order portal links in the first release.
- Do not rewrite the whole frontend stack.
- Do not add destructive migrations.
- Do not unlock all handover material automatically on partial payment.
- Do not treat a payment screenshot as proof of approval.
- Do not start implementation before the revised plan is approved.

---

## 15. Final implementation gate

Implementation may begin only after:

1. The owner confirms the authentication choice.
2. The owner confirms identity-document legal/retention requirements.
3. The owner confirms staff permission boundaries.
4. The owner confirms installment and handover policies.
5. The owner confirms the secret-vault/key-management approach.
6. The owner approves additive migration names and the legacy-link strategy.
7. PR 1 scope is limited to customer identity foundation and tests.

Until those decisions are confirmed, this repository remains in **read-only architecture/design mode**.
