# Architecture decision records

Short records of choices that are expensive to reverse. Newest last.

## ADR-001: Django + DRF backend, Next.js frontend

**Context:** The platform needs a rich admin back office, strong relational modelling (courses, exams, orders) and an SEO-friendly public site, and one developer has to maintain it.
**Decision:** Django 5.2 LTS with DRF for the API. Next.js App Router for all user-facing UI, including the staff dashboard. Django admin stays available at `/django-admin/` for superuser maintenance only.
**Consequences:** There are two runtimes to deploy. Business logic stays in one place (Django).

## ADR-002: Session cookies + CSRF, not JWT

**Context:** The browser is the only client. Tokens kept in JS-readable storage are exposed to XSS.
**Decision:** Django sessions in an HttpOnly, Secure, SameSite=Lax cookie (`hx_session`) plus Django CSRF (`hx_csrftoken` cookie → `X-CSRFToken` header). The API is served same-origin.
**Consequences:** Deactivating a user ends their sessions immediately, because `ModelBackend` rejects inactive users. Mobile apps, if built later, would need a separate token scheme.

## ADR-003: Custom user model with email as the username

**Decision:** `accounts.User` was created before the first migration. Email is unique, both as typed and case-insensitively (a `Lower(email)` constraint), and is normalised to lower case. Profile data lives in `UserProfile`.

## ADR-004: Roles are Django groups defined in code

**Decision:** Role → permission mappings are declared in `apps/accounts/roles.py` and synced on `post_migrate`. Super admin is `is_superuser`, granted only through the audited `grant_role` command and never through the API.
**Consequences:** Permission changes go through code review and are applied consistently in every environment.

## ADR-005: Money in integer minor units

**Decision:** All transactional amounts (orders, payments, refunds) are stored as integer paisa (`BigIntegerField`), with currency NPR. Catalog list prices are fixed-precision decimals (ADR-015). Floats are never used for money. Display formatting happens only at the edge (`formatMoney`).

## ADR-006: Next.js `cacheComponents` disabled; CMS routes render dynamically

**Context:** Next 16's Cache Components require Suspense boundaries around every cookie read and make builds depend on data availability.
**Decision:** `cacheComponents: false`. Authenticated and CMS-driven routes render per request (`dynamic = "force-dynamic"` or `no-store` fetches), so `next build` never needs the Django API to be reachable. Caching, if needed, happens at the edge (Cloudflare) for anonymous public pages.
**Consequences:** It is simpler to reason about at the cost of some server render time. This can be revisited once the public site's traffic profile is known.

## ADR-007: Static files served by WhiteNoise; media from object storage

**Decision:** Django's static files (admin and API docs) are served by WhiteNoise from the backend image, behind Nginx caching headers. User uploads go to R2 (`USE_S3_STORAGE=true`). There are two buckets: public assets, and a private bucket (videos, resources, certificates) that is accessed only through short-lived signed URLs issued after a permission check.

## ADR-008: Trailing slashes preserved through the Next dev proxy

**Decision:** `skipTrailingSlashRedirect: true` so `/api/v1/foo/` reaches Django unchanged, avoiding a 308 round trip on every API call in development. The rewrite destination appends the slash for paths written without one.

## ADR-009: Page versions are immutable snapshots; drafts live on the page row

**Context:** Editors need drafts, previews, history and restore without affecting the live site.
**Decision:** `Page.sections` is the working draft. Saving with changed content creates an immutable `PageVersion` (title, sections, SEO). Publishing or scheduling points at a version, and the public API only ever serialises `published_version`. Restore copies an old version into the draft as a new version, so history is never rewritten.
**Consequences:** Rollback is "publish an older version". Versions accumulate; pruning can be added if storage ever matters.

## ADR-010: A fixed section registry instead of free-form page building

**Context:** The CMS must be flexible without allowing arbitrary HTML or JavaScript.
**Decision:** Sections are typed entries in `apps/cms/sections.py`, validated and cleaned on every write. The admin form is generated from the registry's field descriptors, and each type has one React component. Catalog-backed types (featured courses, categories, instructors, collections) are added in M3 when their data exists, rather than shipped as placeholders.
**Consequences:** New layouts need a small code change, which is deliberate: every rendered element is reviewed and accessible.

## ADR-011: Blog posts are not versioned; editing a live post needs publish rights

**Context:** Articles change less often than landing pages, and full versioning doubles the editor's complexity.
**Decision:** Posts have draft/published/archived status and an optional future `published_at` (scheduling) but no version history. Because a save changes a live article immediately, the API requires `publish_blog` to edit a published post. Writers without it can only work on drafts.
**Consequences:** No rollback for posts. If that becomes necessary, reuse the page versioning pattern.

## ADR-012: Previews use the staff session, not share tokens

**Decision:** `/preview/pages/{id}` and `/preview/posts/{id}` are Next routes that call staff-only preview endpoints with the visitor's cookies, and they are disallowed in robots.txt and marked noindex.
**Consequences:** Previews cannot be shared with people who lack an account. A signed, expiring share link can be added later if that is needed.

## ADR-013: Media images are served unoptimised by Next

**Context:** The Next image optimiser would need every storage host whitelisted and would proxy all images through the frontend server.
**Decision:** The backend validates and re-encodes uploads. `MediaImage` renders them with `unoptimized` plus explicit width and height (no layout shift) and lazy loading. Edge caching comes from Cloudflare.
**Consequences:** No automatic responsive resizing. Revisit if image weight becomes a performance problem (for example, Cloudflare Images or generating variants at upload time).

## ADR-014: Maths stored as placeholder nodes, rendered at view time

**Decision:** The Tiptap editor stores formulas as `<span|div data-type="inline-math|block-math" data-latex="…">` nodes, which survive the backend allowlist. They are rendered with KaTeX (`trust: false`, bounded `maxExpand`/`maxSize`) on the server when the page is rendered. The stored HTML never contains KaTeX output.
**Consequences:** Upgrading KaTeX re-renders everything consistently. The same nodes will be reused for lesson content and exam questions (M3/M4).

## ADR-015: Catalog prices are fixed-precision decimals

**Context:** ADR-005 put all money in integer paisa. Course prices are entered and read by people ("2500.00"), are compared in SQL for the price filter and ordering, and never take part in arithmetic beyond a comparison.
**Decision:** `Course.price` and `sale_price` are `DecimalField(10, 2)` in NPR, serialised as decimal strings. The frontend never parses them as floats: `decimalToMinor` converts them digit by digit before formatting. ADR-005 still applies to orders, payments, refunds and coupons (M5), which convert the decimal list price to paisa once, when the order item is snapshotted.
**Consequences:** Two representations exist; the conversion point is the order snapshot and is covered by tests there. Both are exact, and neither ever passes through floating point.

## ADR-016: Lesson access is decided in one service

**Decision:** `apps/learning/services.lesson_access` is the only function that decides whether a user may open a lesson. It is used by the lesson, progress and resource-download endpoints; the player outline marks locked lessons with `locked_lesson_ids` from the same module. It covers free previews, enrollment, sequential locking and staff access.
**Consequences:** Any new lesson-scoped feature (assignments, exams attached to lessons) must call it instead of re-deriving the rules.

## ADR-017: Staff course edits are partial and field-scoped

**Context:** Instructors may edit their own course content, but price, featured status and a live course's address belong to catalog managers.
**Decision:** The course PATCH refuses any manager-only field from a non-manager, even if its value is unchanged, rather than silently ignoring it. The editor therefore sends only the fields that changed. Teams are replaced as a whole (`PUT …/team/`), and curriculum reorders must list every module and lesson, so a stale editor gets a 409 and reloads instead of overwriting someone else's change.
**Consequences:** Clients must diff before saving. Rejections are explicit, so a permission gap can't hide as a no-op save.

## ADR-018: Enrollment admin uses its own scoped course list

**Context:** Support staff manage enrollments but have no catalog permissions, so they can't call `/admin/catalog/courses/`.
**Decision:** `GET /admin/learning/courses/` returns just `{id, title, slug, status}` for non-draft courses the caller may see enrollments for (all for enrollment managers, only taught courses for instructors and TAs).
**Consequences:** Granting enrollment access doesn't require granting catalog access. The endpoint is capped at 500 rows and should become searchable if the catalog grows past that.

## ADR-019: Revoking access keeps the enrollment

**Decision:** Revoking sets `status=revoked` and `revoked_at` but keeps the row and its lesson progress. A revoked learner can't re-enroll themselves in a free course (403 `revoked`); only staff can reinstate them. Courses with enrollments are archived, never deleted or returned to draft.
**Consequences:** History survives for support, refunds (M5) and certificates (M6). Removing a learner's data entirely is a separate deletion process, to be defined with the retention policy in M7.


## ADR-020: Attempts grade only from their own snapshot

**Decision:** Starting an attempt copies each drawn question's learner-visible content (options in display order), answer key, explanation, marks and version into `AttemptQuestion`. Saving, grading, review and analytics read only these rows, never the live bank.
**Consequences:** Editing, re-keying or retiring a question never changes an attempt in progress or a past result. The snapshot duplicates some data per attempt, which is acceptable at this scale. Fixing a wrong key for past attempts would need an explicit regrade tool (not built).

## ADR-021: Attempt state changes serialise on a row lock

**Decision:** Every answer save, advance, submit and expiry runs in a transaction that takes `SELECT … FOR UPDATE` on the attempt row. Finalising checks the status under the lock and returns the attempt unchanged if it has already ended. A partial unique index allows one open attempt per learner and exam.
**Consequences:** A save racing a submit is either graded or refused with 409 `attempt_closed`, never half-applied. Double submits, client retries and the beat task cannot grade twice. Saves for one attempt are sequential, which is fine because the client sends them one at a time.

## ADR-022: A 5-second grace window after the deadline

**Decision:** Answer saves are accepted until `deadline + ASSESSMENTS_ANSWER_GRACE_SECONDS` (default 5). After that the attempt is finalised as expired with whatever was saved.
**Consequences:** A click made just before time ran out still counts despite network latency. A learner gains at most a few seconds, and only for requests already in flight.

## ADR-023: Scoring rules: exact match, no floor

**Decision:** A question scores full marks only if the selected set equals the key exactly. Multiple-select questions get no partial credit. A wrong answer loses `negative_marks` when the exam uses negative marking, and an unanswered question scores 0. The total is not floored at zero.
**Consequences:** Results are simple to explain and audit. A heavily negative-marked exam can produce a negative total, which matches how such exams are usually scored. Partial credit could be added later as an explicit per-exam option.

## ADR-024: Scoring is frozen once an exam is published

**Decision:** The question list and the fields that decide what an attempt contains or how it scores (course, kind, question count, negative marking, pass marks, duration, shuffles) can change only while the exam is a draft. Publishing runs `publish_problems` and lists every problem at once. When questions are drawn at random from a larger pool, every question must carry the same marks.
**Consequences:** Every learner of an exam faces the same rules, and random draws can't give different learners different maximum scores. To change a live exam, close it and publish a new one. Title, instructions, window and release settings stay editable.

## ADR-025: An Exam Coordinator role separate from content editing

**Decision:** A new `exam_coordinator` role holds `manage_question_bank` (every question including keys) and `manage_exams`. Instructors get `author_course_assessments`, which covers questions and exams of the courses they teach, plus read-and-use access to *active* shared-bank questions (no course). Exam managers without bank rights see only active questions. Content editors, finance and support get no assessment permissions.
**Consequences:** Seeing answer keys is a deliberate grant, kept apart from editing the website. The E2E editor account needs the extra role (`grant_role … --role exam_coordinator`).

## ADR-026: Learner-facing exam URLs use slugs; rankings show initials

**Decision:** Exams are addressed by slug in learner URLs and APIs (`/dashboard/exams/{slug}`). Attempts use numeric ids, and the API answers 404 for any attempt that isn't the caller's. Leaderboards show each learner's best attempt by initials only, with the viewer's own row marked. Question and option images are public media assets, chosen in the bank editor.
**Consequences:** Rankings don't reveal names or emails. Images are not secret, so don't put an answer in an image's file name or alt text. Exams with sensitive images should wait for private media delivery.

## ADR-027: Payments are confirmed by asking the provider, not by callbacks

**Decision:** An order is marked paid only after the server queries the provider's status API (Khalti `epayment/lookup/`, eSewa `transaction/status/`) and the reported amount matches. Return-URL parameters are never parsed. Neither provider documents webhooks for these products, so a beat job re-checks unsettled gateway payments every 5 minutes for 24 hours, covering learners who close the tab mid-redirect.
**Consequences:** One trust path for every provider, and no unauthenticated endpoint can mark a payment paid. A payment may take up to 5 minutes to settle if the learner never returns. If a provider later adds signed webhooks, they become a trigger for the same verify call.

## ADR-028: Money is Decimal(12, 2) NPR with snapshot order items

**Decision:** Amounts are `Decimal` with two places (rupees and paisa). Order items copy title, slug, list price, unit price and discount at order time; database `CHECK`s keep `total = subtotal − discount` and refunds within the total. Providers that need paisa (Khalti) convert at the edge.
**Consequences:** Later price edits or deleted courses never change an order. The frontend treats amounts as strings and compares them in integer paisa.

## ADR-029: Bad payment situations flag the order instead of guessing

**Decision:** An amount mismatch, a second successful payment for a paid order, or a payment for a course the learner was removed from does not fail silently or auto-refund. The payment gets a distinct status (`mismatch`, `duplicate`) and the order gets `needs_review` with a reason, shown in a finance queue until someone resolves it with a note.
**Consequences:** Money problems always reach a person, with an audit trail. Finance must watch the "Flagged for review" queue.

## ADR-030: Coupons are reserved at order time

**Decision:** Placing an order creates a `CouponRedemption` in `reserved` state under a coupon row lock; payment turns it `redeemed`, cancellation or expiry `released`. Reserved and redeemed rows both count towards total and per-learner limits. Unpaid orders expire after `order_ttl_minutes` (default 60), except while a bank transfer awaits review (held up to 14 days).
**Consequences:** Limited coupons can't be oversold by parallel checkouts. An abandoned checkout ties up a use for at most the order TTL.

## ADR-031: Refunds are recorded, not executed

**Decision:** The platform records refunds (amount, reason, provider or bank reference, optional access revocation) but does not call provider refund APIs. Finance issues the refund from the merchant portal or bank.
**Consequences:** No refund API credentials or flows to secure in this release, and bank transfers are handled the same way. Reconciliation relies on staff entering the reference. A provider refund integration can be added behind the provider interface later.

## ADR-032: A local sandbox gateway instead of shared test credentials

**Decision:** Development, tests and CI use a built-in sandbox provider that simulates the redirect, the status check and a signed webhook. It is enabled only by `PAYMENTS_ENABLE_SANDBOX` and production settings refuse to start with it. Khalti and eSewa test credentials are configured per environment and never committed.
**Consequences:** The whole purchase journey runs end to end without third-party accounts (the Playwright commerce test uses it). The real gateways still need a staging test with merchant test keys before launch (see `deployment.md`).


## ADR-033: Instructor-managed meeting links behind a provider interface

**Context:** Meet and Zoom API integrations need OAuth apps, paid plans and credentials that are not available yet, and building our own video is out of scope.
**Decision:** A session stores the provider, the join link the instructor created in their own account, the meeting id parsed from it, and an optional passcode. Each provider (`apps/live_classes/providers.py`) validates and normalises its links and refuses host/start links. There is no `MeetingIntegration` model yet: it will hold OAuth tokens once a provider gains `create_meeting`.
**Consequences:** Works today with any Meet or Zoom account and needs no secrets. Instructors have to create meetings by hand, and there is no automatic attendance or recording import (`deployment.md`, "Live classes").

## ADR-034: The meeting link is released by a POST, inside a join window

**Decision:** Lists and details never include the link. `POST /class-sessions/{id}/join/` checks membership, the active enrollment, the status and the time (from 15 minutes before the start until the end) and only then returns the link and passcode, recording the first join.
**Consequences:** Links do not leak through calendars, caches or old pages, and removing a learner or revoking an enrollment stops access at once. A learner who copies the link can still share it; that is a limit of instructor-managed links.

## ADR-035: Staff mark attendance; joins are evidence only

**Decision:** `AttendanceRecord.status` (present, late, absent, excused) is set by the instructor or teaching assistant. `joined_at` only shows that the learner pressed Join here and is shown on the roster to help.
**Consequences:** No false claims of automatic attendance. Staff do a small amount of manual work per class.

## ADR-036: UTC in the database, Nepal time everywhere it is shown

**Decision:** Timestamps are timezone-aware and stored in UTC. The backend formats with `Asia/Kathmandu`, and weekly repeats are computed on the Nepal wall clock. The browser converts form input with the fixed `+05:45` offset and formats with `Intl` in `Asia/Kathmandu`, regardless of the viewer's own time zone.
**Consequences:** A class at 18:30 stays at 18:30 Nepal time for every week of a series and for viewers abroad. Nepal has no daylight saving, so the fixed offset is safe; it would need revisiting only if that changed.

## ADR-037: Live-class roles

**Decision:** Instructors on a course's teaching team create batches, manage members, schedule, reschedule and cancel. Teaching assistants on the team view their classes and mark attendance. Support staff (`view_all_classes`) see every schedule but never links. `manage_all_classes` is held by super administrators only by default. Reminders go out once per session, 60 minutes before the start.
**Consequences:** Rescheduling stays with the people accountable for the class; support can answer "when is my class?" without being able to join it.

## ADR-038: One submission per learner per assignment

**Decision:** A unique `(assignment, user)` submission is replaced on resubmission (its `attempt` counter increases) until it is graded. Staff can return it with feedback, which reopens it. After the due time a submission is accepted and marked late only when `allow_late` is on. Text is plain text; files use private storage.
**Consequences:** Simple to grade and reason about, and certificate rules can ask "is every assignment graded?". Earlier versions of a resubmitted answer are not kept.

## ADR-039: Editors author assignments but cannot read learner work

**Decision:** Assignment authoring follows course content editing (catalog managers and the course's instructors). Reading and grading submissions is for the course's teaching team, plus `grade_all_submissions`, which no role holds by default. A submission `PROTECT`s its assignment; an assignment with learner work is unpublished, not deleted.
**Consequences:** Learners' work is seen by the people who teach them, not by everyone who edits the catalog. Grades and files cannot disappear because an assignment was deleted.

## ADR-040: Certificates are issued by the server from stored records

**Decision:** Each course has at most one rule (template, plus any of: complete every lesson, pass a chosen exam with released results, have every assignment graded). `issue_if_eligible` evaluates only database records, under a lock on the enrollment, and the unique `(user, course)` constraint guarantees one certificate. Checks are triggered after commit by lesson completion, exam finalisation, result publication and grading. The learner's claim button and the staff "issue to eligible learners" action call the same function.
**Consequences:** No browser claim can produce a certificate, and repeated or concurrent triggers are harmless. A rule added later does not issue on its own: staff run the bulk action, or learners claim.

## ADR-041: Revocation is permanent unless staff reinstate

**Decision:** Revoking needs a reason (kept in the audit log) and marks the certificate revoked; the verify page and PDF say so. Automatic checks never re-issue a certificate for that learner and course, because the row still exists. Reinstating is a separate, audited staff action.
**Consequences:** A revoked certificate cannot come back by accident when the learner completes another lesson. One learner holds at most one certificate per course, revoked or not.

## ADR-042: PDFs are rendered on demand; templates stay live

**Decision:** The PDF is drawn with reportlab on each download from the certificate's snapshots (recipient name, course title, number, date) and its template. Nothing is stored. The template is a foreign key, not a snapshot.
**Consequences:** No file storage or regeneration jobs, and a revoked watermark appears at once. Editing a template's wording or signatory changes the PDFs of certificates already issued with it; create a new template when the wording must change only for future certificates. Built-in fonts do not cover Devanagari (`deployment.md`, "Certificates").

## ADR-043: Notifications are in-app first; email is a copy

**Decision:** `apps/notifications` stores one row per user and event. Email is sent only to verified, active accounts, after the transaction commits, via Celery. Links must be internal paths. Emails never include meeting links or passcodes; learners join from the site.
**Consequences:** Email failures never break the action that caused them, and nothing private travels by email. There are no per-user email preferences yet.

## ADR-044: Nonce-based CSP for scripts, inline styles allowed

**Decision:** `proxy.ts` sets a per-request CSP with `script-src 'self' 'nonce-…' 'strict-dynamic'` on every page. Every page already renders dynamically (ADR-006), so nonces cost nothing extra. Styles allow `'unsafe-inline'` because Radix, Tiptap and KaTeX inject styles at runtime and React renders style attributes. Extra origins (media, the eSewa form host, a report URI) come from validated environment variables.
**Consequences:** An injected `<script>` or inline handler cannot run, even if sanitisation fails somewhere. CSS injection is still possible but cannot execute code. Any new third-party script, frame or font host must be added to `lib/csp.ts`, and the E2E CSP spec fails until it is. Pages cannot be cached as static HTML at the CDN.

## ADR-045: Server renders forward the visitor's IP to Django

**Decision:** Next.js server renders call Django directly over the internal network. `lib/api/server.ts` forwards the `X-Forwarded-For` that Nginx set (a single overwritten client IP, validated as an IP) and `X-Request-ID`. Django keeps trusting exactly one hop.
**Consequences:** Anonymous rate limits apply per visitor. Without this, all anonymous page renders shared the frontend container's address, and each render makes several API calls, so modest anonymous traffic would exhaust the 120/min limit and turn pages into errors for everyone (found when the E2E suite ran against a production build). Audit logs record the visitor's address for server-side calls. In development without Nginx, renders still share one address, so `DJANGO_E2E_RELAXED_THROTTLES` also raises the anonymous and user limits.

## ADR-046: Text and fills use a darkened accent; the logo keeps the brand teal

**Decision:** The brand teal (#0A8BA7) is 3.99:1 on white, below the 4.5:1 WCAG AA needs for normal text. Buttons, the announcement bar, accent sections, avatars and the exam player's answered and selected states use `teal-700` (the accent mixed 80% with black in oklab, 6.60:1), with `teal-800` for hover. Icons and focus rings keep the brand teal, since non-text elements need 3:1. The wordmark keeps the exact brand colour, because WCAG 1.4.3 exempts logotypes, and axe excludes `[data-brand-logo]`.
**Consequences:** The palette still reads as Hexacademy teal and the axe checks pass. Admins can change the accent, but the CMS only accepts accents of at least 3:1, and every such colour darkens to at least 5.16:1 (checked numerically across the whole accepted range), so a CMS edit cannot break text contrast.

## ADR-047: List endpoints are tested for constant query counts

**Decision:** The `assert_constant_queries` fixture loads a list with 2 rows and with 8 rows and requires the same number of queries. Every learner, staff and public list endpoint with per-row data has such a test. Fixes keep the existing serializer shapes: prefetches, annotations, and bulk helpers such as `progress_summaries()` and `with_pool_totals()` that serializers read from context when present.
**Consequences:** N+1 regressions fail CI instead of appearing as slow pages. Four were found and fixed this way (enrollments, the exam catalog, admin sessions and batches). The tests count queries, not time, so they say nothing about slow single queries or load.

## ADR-048: Admin permissions are audited from the URL resolver

**Decision:** `tests/test_admin_permissions.py` walks every registered `/api/v1/…/admin/` route and calls each with every method, as an anonymous user, a student, and roles from unrelated domains. Each call must be refused with 401, 403 or 405 before any lookup or validation. Viewsets that decided access in `get_queryset` (which DRF does not call on create) now also run the policy as a permission class.
**Consequences:** A new admin endpoint is covered without anyone remembering to add it. Unauthorised roles get a plain 403 rather than validation errors. Object-level rules (which course an instructor may edit) are still tested per app, because they depend on data the audit does not create.

## ADR-049: Backups run against a compose service or a database URL

**Decision:** `backup.sh` and `restore.sh` keep the compose mode and add a `DATABASE_URL` mode that uses the host's `pg_dump` and `pg_restore`, because the recommended production database is managed and has no compose service.
**Consequences:** The same scripts work for both deployments, and the restore drill could run locally. In URL mode the restore script cannot stop the application or run migrations; it says so, and the deployment guide lists the steps.

## ADR-050: Demo seeds upgrade only untouched demo content
**Decision:** `seed_cms` keeps the content of earlier seed versions (`PREVIOUS_SECTIONS` and `PREVIOUS_MENUS`). It replaces a page or menu only when that page or menu exactly matches an earlier seed. For a page, that means both the draft and the published version. Sections are compared without their random ids. An upgrade saves a new version with the note "Demo content upgrade", so the old content stays in the history.
**Consequences:** Existing dev databases get the new demo content. Anything an administrator has touched, even an unpublished draft, is never overwritten. Whenever the seed content changes, the old content must be added to `PREVIOUS_*`.

## ADR-051: Demo testimonials, statistics and exam content stay honest
**Decision:**
- The seeded testimonials are named "Sample learner A/B/C". Their heading and every quote say they are placeholders.
- The statistics section shows only facts about the published exam pattern (100 marks, 2 hours, the negative marking and the number of questions), not figures about learners.
- The IOE MSc practice test covers Section A only (reasoning and engineering mathematics, weighted as the published syllabus describes). Every question was written for this project. Section B depends on the programme, and its syllabus could not be verified, so it is not seeded.
- The exam instructions, a blog post and the course page all tell learners to check the official IOE notice.

**Consequences:** The demo follows CLAUDE.md's rules against invented testimonials and statistics. The owner must replace the samples before launch.

## ADR-052: Element defaults sit in Tailwind's base layer
**Decision:** The global `body`, `h1`–`h4` and `:focus-visible` rules are inside `@layer base`. Before this, the unlayered `h2 { color: navy }` rule beat utilities such as `text-white`, so headings in dark and accent sections were navy on teal (2.22:1). Text in mint uses `mint-800` (8.65:1 on `mint-50`), because brand mint is a fill colour.
**Consequences:** Utilities always win over the element defaults. axe found this only once the demo home page used dark and accent sections, and the a11y E2E spec now covers it.

## ADR-053: Notice PDFs are rendered to images on the server
**Decision:** When a notice is saved with a PDF, pypdfium2 renders each page (up to 30) to a WebP image in public media. The site shows those images in the pop-up and on `/notices/{id}`, and offers the original PDF as a download.
**Why:** The owner wants notices read inside the website, not in the browser's PDF viewer. Embedding the PDF would need an iframe/object (CSP changes, and mobile browsers often won't show it inline) or pdf.js (a large client bundle plus a worker). Images work everywhere, load fast, and the first page doubles as the pop-up preview.
**Consequences:** Text in a rendered PDF can't be selected or searched, so the summary and optional details field carry the words. Rendering is synchronous, so a bad PDF is refused immediately with a field error. Changing the attachment deletes the old page images after the transaction commits. Pages render one at a time (pdfium isn't thread-safe) while WebP encoding (method 4) and uploads run on 4 threads; on the VPS a dense 30-page PDF takes about 16 s to render and upload, inside the 60 s request limit (it took 75 s with sequential uploads and WebP method 6). A failed upload deletes the pages already stored.

## ADR-054: Verified email is required to buy, enroll and take formal exams
**Decision:** Unverified accounts can sign in, browse and take practice tests. Creating an order, starting a payment, free enrollment and starting a formal exam answer 403 `email_unverified` until the email is verified. The rule lives in one service function and can be switched off with `EMAIL_VERIFICATION_REQUIRED`. Verification and password-reset emails are queued to the Celery worker with automatic retries and are sent as plain text plus a branded HTML part.
**Why:** Receipts, class reminders and certificates go to the email address, so buyers and exam candidates must own it; blocking sign-in instead would lose learners whose email arrives late. Sending from the worker keeps registration fast even if the SMTP server is slow.
**Consequences:** The switch must stay off until real mail delivery is confirmed in production. Staff accounts are not exempt. `createsuperuser` marks the account verified; other staff verify like learners, or a super administrator can set `email_verified_at` in the Django admin.

## ADR-055: Lesson files are view-only; PDFs are shown as page images
**Decision:** Learners read lesson files in the page and can't download them. A lesson PDF is rendered in the Celery worker (shared code with notices, `common/pdf_pages.py`) into WebP page images in private storage. The lesson page shows one page at a time with Previous/Next buttons and arrow keys; images and text/code are shown inline. Lessons accept only PDF, images and text; slides and documents must be saved as PDF. Staff keep the original download in the admin.
**Why:** The owner asked for PDFs readable in the page, page by page, with no download. Sending the PDF to pdf.js would hand the browser the whole file; page images reveal only the page being read and work on every device. Rendering runs in the worker because a 300-page PDF takes longer than the 60 s request limit.
**Consequences:** Pages appear a little after upload (the admin shows "Preparing pages…" and polls; a failure shows the reason and a "Try again" button). Text in a PDF can't be selected or searched. This is deterrence, not DRM: screenshots and the browser's network panel can still capture pages. Older Office or ZIP resources stay in the database but are hidden from learners until replaced with a PDF.

## ADR-056: Checkout is a request form; staff grant access
**Decision:** With no payment gateway active, "Request access" on a paid course or paid standalone exam opens a form (name, phone, optional payment reference and message). It creates an `AccessRequest`, emails the notify address set in Payment settings (default hexacademynepal@gmail.com), and staff approve or reject it in Admin → Access requests. Approval enrolls the learner or creates an `ExamAccess`. Staff can also add and remove courses, paid exams and batches for any user from Admin → Users → Access. Exams gain a price; only standalone exams can be paid.
**Why:** The owner takes payment by eSewa, bank or cash and wants to decide who gets access. A form plus manual approval needs no merchant account and never treats a learner's claim as proof of payment.
**Consequences:** Access is only as fast as staff review. The order, coupon and gateway code from M5 stays in place but is no longer linked from checkout; re-linking it is the path back to automatic payments. The notification email depends on SMTP being configured; the request is stored and shown in the admin either way.

## ADR-057: A public Exams section, and course exams offered on their own
**Decision:** `/exams` lists every published exam to visitors. A course exam can be flagged "Offer without the course" (`sold_separately`): learners who aren't enrolled take it free, or at the exam's own price through the request form; enrolled learners keep getting it with the course. Exams are grouped by admin-managed `ExamCategory`. Only exam managers set price or the flag.
**Why:** Students preparing for Loksewa, entrance or licence exams want practice and formal tests without buying a course. Reusing exams avoids duplicating question sets, and keeping the decision in `attempts.eligibility` means the catalog never grants access by itself.
**Consequences:** Course exams that are not offered on their own still appear in the catalog, pointing to the course. Instructors can't put a price on their exams; a manager does that.

## ADR-058: Exam offer prices, and staff grants open any exam
**Decision:** Exams get an offer price and end date like courses (`current_price()`), strictly between 0 and the actual price. Staff can grant any published exam, course-only ones included, and a new Assign access page gives many people many courses and exams in one transaction through the existing grant services.
**Why:** Admins wanted to run discounts on exams and to add courses and exams to people directly (for example a class paid offline) without one form per person and item. Keeping the offer above 0 means "free" never depends on time. `attempts.eligibility` now separates "free" from "granted", so a grant is the one rule that opens a course exam without the course.
**Consequences:** A course exam assigned to someone shows up in their exam list. Revoking the grant closes it again. The people lookup on the assign page shows only name and email of active accounts to staff who can already grant access by email.

## ADR-059: Exam category sections (one level deep)

**Context.** The Exams section needs an "NRB" area split into Paper I, II and III, each holding its own exams, all managed from the admin.

**Decision.** `ExamCategory` gains an optional `parent` (self foreign key, `PROTECT`). A category with a parent is a *section*. Sections go one level deep only: a section can't have sections, a category that has sections can't become a section, and a category can't be its own parent. Deleting a category that still has sections returns 409. Exams keep a single `category` foreign key and are placed in a section by choosing it (shown as "NRB › Paper I").

Publicly, `?category=nrb` lists the exams in NRB and all its sections; `?category=nrb-paper-1` lists only Paper I. Hiding a category also hides its sections' exams. `/exam-catalog/categories/` returns a tree: active top-level categories with their non-empty `children`, counts including sections.

**Why not arbitrary depth / a tag model.** One level covers the paper/section use case, keeps queries to a single join (`category__parent`), and keeps the public page a simple two-step choice. Deeper nesting can be added later if a real need appears.

## ADR-060: Show held items as "Enrolled" / "In your account" everywhere

**Context.** After staff assign a course or exam, learners still saw prices and "Request access" on cards around the site (homepage sections, catalog, exam list), which looked like they had to pay again.

**Decision.** The public layout (`PublicChrome`) loads `/me/access/` once per request for signed-in users and shares it through a client context (`MyAccessProvider`). Course and exam cards wrap their price in `OwnedOr`, which shows "Enrolled"/"In your account" plus a direct link (`/learn/<slug>`, `/dashboard/exams/<slug>`) for held items. Course and exam detail pages and the dashboard exam card hide the price once the learner has access. The checkout page already redirects held items away.

**Trade-off.** One extra small API call per signed-in public page view; anonymous visitors pay nothing. Access itself is never decided by this list.

## ADR-061: Mail server set on the server; staff verification tools in the dashboard

**Context.** Verification and password-reset emails existed, but production had no mail server connected (console backend), so links never arrived. Staff had no way to help a learner who lost the email, or to see whether email worked at all.

**Decision.** SMTP credentials stay in `backend/.env`. They are written only by `infrastructure/scripts/configure-smtp.sh`, which reads the password without echo and sends a test email before changing anything. They are never stored in the database or editable through the API, so a compromised admin session cannot read or redirect them. The dashboard gets read-only status and actions (`apps/accounts/email_admin.py`):

- Super administrators get a status card: backend, host, port, encryption, From address and the unverified count, but never the login or password. From the card they can send themselves a test email (sent synchronously so the server's reply is shown) and bulk-queue verification links (at most 500 per call, 30 calls/hour).
- Staff with `accounts.manage_user_status` can resend a learner's link or mark their address verified. Marking verified is for when the learner proves ownership another way. Both are audited, and support staff cannot act on super administrators.

Every send refuses with 409 `email_not_configured` while a non-delivering backend (console, dummy or file) is active, so staff are never told an email went out when it did not.

**Trade-off.** Changing mail settings needs server access rather than a dashboard form, which is safer for a one-developer operation but less convenient. Manual "mark verified" relies on staff judgement, so it is audited.


## ADR-062: A PDF reader built on page images, not pdf.js

**Context.** Learners found lesson PDFs hard to read. The viewer showed one fixed-width page at a time, with no zoom, page jump or full screen, and it always reopened at page 1. ADR-055 keeps the original PDF away from the browser, which rules out pdf.js and its built-in reader.

**Decision.** `components/learning/pdf-reader.tsx` adds reading aids on top of the same server-rendered page images (1600 px WebP):

- Zoom from 50% to 300%. Wide pages scroll sideways.
- "Fit whole page" sizes the page to the screen height.
- One page at a time, or continuous scrolling through every page with lazy loading.
- A page-number box to jump to any page.
- Light, sepia and night page tones, done with a CSS filter on the image.
- Full screen, falling back to a fixed focus view where the browser has no element full screen (iPhone Safari).
- Swipe to turn pages on touch screens, and keyboard shortcuts (←/→, Home/End, +/−, 0, F, Esc).
- It reopens at the page last read, with a "Start from page 1" link.

The last page and the reader preferences are stored in `localStorage` per browser. That is a convenience, not a record, so a blocked storage only means the reader forgets.

**Not done, and why.** Text selection and in-document search would need the text layer sent to the browser, which ADR-055 rules out. Thumbnails would download every page image up front. If zoom above 200% looks soft on high-density screens, raise `RENDER_WIDTH` in `backend/common/pdf_pages.py` and re-render with `manage.py render_lesson_pdfs`, at the cost of more storage and CPU on the shared server.

## ADR-063: Capture deterrents for lesson files (no watermark)

**Context.** The owner asked to stop screenshots and screen recording of lesson files. A web page cannot block either. Screenshots and recordings are made by the operating system (Print Screen, Cmd+Shift+4, the Snipping Tool, phone buttons, OBS or built-in recorders), and browsers give pages no API to prevent or reliably detect them. A per-viewer watermark was tried and removed at the owner's request.

**Decision.** `frontend/components/learning/screen-guard.ts` adds the deterrents a browser allows:

- Lesson files are hidden while the window is in the background or the tab is hidden. That covers switching to a snipping tool, a recorder or another app. Focus moving into the lesson video iframe is exempt.
- Print Screen and the Cmd+Shift+3/4/5 and Win+Shift+S shortcuts hide the files for 2.5 s and overwrite the clipboard, when the browser sees those keys at all.
- Ctrl/Cmd+P is blocked, and the files are left out of printouts.
- iOS long-press save is disabled on page images.

**Limits.** A recorder that is already running, a Mac or phone screenshot, and a camera are not stopped. Real blocking needs a native app: Android's FLAG_SECURE turns screenshots and recordings black, and iOS can detect recording and hide content. For video, DRM streaming (Widevine/FairPlay through a managed video service) shows black in most screen recorders.


## ADR-064: Staff can reset a user's password

**Context.** Email is paused on production, so learners who forget their password cannot use the emailed reset link. Staff need a way to let them back in without seeing or storing anyone's password.

**Decision.** `POST /api/v1/admin/users/{id}/set-password/` (Admin > Users > a user > Reset password).
- Permission `accounts.manage_user_status` (support staff and super admins). Staff or super-admin accounts can be reset only by a super admin, so support staff cannot take over a more privileged account. Nobody resets their own password here; the profile form asks for the current one.
- Staff either let the server generate a 16-character password (no look-alike characters, about 95 bits) or type one, which goes through the same Django validators as sign-up.
- A generated password is returned once in the response (`Cache-Control: no-store`) and shown once in the dialog with a Copy button. It is stored only as a hash. A typed one is never echoed back.
- Saving the new hash signs the user out of every session (Django ties sessions to the password hash).
- Audit action `account.password_set_by_staff` records actor, target and whether it was generated, never the password.

**Trade-off.** Staff briefly know the password, so the dialog tells them to share it privately and ask the learner to change it from their profile. When email is back on, the emailed reset link remains the better self-service path.

## ADR-065: Learner dashboard lists are filtered and paged on the server

**Context.** The dashboard's course and exam lists showed only the first page (20 courses, 50 exams), so learners with many assignments could not see them all.

**Decision.** Filtering and paging run on the server through query parameters, and the pages use plain GET forms and links (no client JavaScript needed).
- `/me/enrollments/`: `search`, `progress` (not started / in progress / completed, computed from `completed_at` and completed lesson progress), `ordering`.
- `/exams/`: `search`, `scope` (`mine` by default on the dashboard), `state` (open / upcoming / closed by the exam window at request time), `kind`; ordered open first.
- Bad values answer 400 (`common/params.py`), so typos don't silently show everything.
- Frontend: a shared `components/ui/pagination.tsx` (numbered links with gaps, `aria-current`, filters kept in the URL). My courses: 12 per page. Exams: 12 per page; attempt history pages separately (`apage`, 10 per page, chart on page 1). A page past the end shows an empty state with a link back.

**Trade-off.** Each filter change is a full page request, which keeps the lists server-rendered and shareable by URL.

## ADR-066: Written exams are answered on paper and uploaded as one PDF

**Context.** The owner wants subjective exams: learners see the questions, write their answers, upload them as a PDF, and an instructor marks them.

**Decision.**
- `Exam.format` is `mcq` or `written`. A written exam holds only `written` questions. The same exam settings apply: window, attempts, release rules, price and access.
- The attempt has the writing time (`duration_minutes`) plus an upload window (`upload_minutes`, default 15). The server enforces both. The learner can replace the PDF until the deadline.
- The original is kept privately. The worker converts it into 1600 px WebP page images (pdfium, the same code as lesson PDFs), which are usually much smaller and open quickly on phones. Reviewers mark from those images and can still download the original.
- When the attempt ends with a sheet, it is finalised ungraded and a `WrittenReview` opens. With no sheet, the attempt scores 0 like an empty MCQ attempt.

**Trade-off.** One PDF per attempt, not one per question: it matches how learners scan paper. The reviewer enters marks per question while reading the pages.

## ADR-067: Staff assign reviewers, one sheet or many at a time

**Decision.**
- Anyone with `review_written_answers` or `manage_exams` can be assigned. Staff who can edit the exam assign and reassign reviewers in bulk (up to 500 at once, all or nothing).
- Reviewers get an in-app notice linking to their queue, and see only their own sheets.
- Marks are saved as a draft, then "Finish marking" grades the attempt and notifies the learner. Exam editors can reopen a marked attempt to correct it.
- Completing and reopening lock the attempt row.

**Known limit.** Reopening does not revoke a certificate already issued from that result (staff revoke it separately).

## ADR-068: Exams are moved into categories in bulk

**Decision.**
- `POST exams/bulk-category/` moves up to 500 exams into one category (or out of all), all or nothing, and needs edit rights on each exam.
- The exams list has row checkboxes and "Move to category". Each category row has "Add exams", which picks exams from any category.
- When granting exam access, staff can tick every exam in a category at once.
- An exam still belongs to at most one category.

## ADR-069: The format filter is called `answer_format`

DRF treats `?format=` as a renderer choice, so `?format=written` answered 404. The exams list and question bank filter on `answer_format` instead.

## ADR-070: Offer packages are sold through access requests

Production has no payment gateway enabled, so a package is requested like a course or exam: staff confirm payment and approval grants every item in one transaction. Packages are not order items yet; adding them to the order/gateway checkout is a follow-up for when a gateway goes live.

## ADR-071: A package is published only when every item is published

A learner must get everything they pay for. Publishing checks that every item is published. Approval checks again and refuses if an item was unpublished since. The public "if bought separately" figure is the sum of the items' real current prices (exams sold only with their course are left out) and is shown only when it exceeds the package price, so no saving is ever invented.

## ADR-072: The home page slider is a CMS section

The slider is a `package_slider` page-builder section, so editors place, hide or reorder it like any other section and can pick packages by hand or use those flagged "show in slider". `manage.py add_package_slider` adds it to the home page once and refuses if the home page has unpublished edits, so it never publishes someone's draft. The slider follows the WAI-ARIA carousel pattern: pause control, slide picker, arrow keys, pause on hover or focus, and no autoplay under `prefers-reduced-motion`.

## ADR-073: Packages appear on the Notices page by flag, not as notices

A package flagged `show_in_notices` is listed under "Current offers" on `/notices`, so it stays in step with its price and status. To announce a package in the pop-up, staff create a normal notice that links to it.
