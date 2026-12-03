# NETLINK — Backend
REST API for the Netlink social platform. Built with Node.js, Express 5, TypeScript, Prisma, and PostgreSQL.

## Status
[![Netlink Backend CI](https://github.com/kevinvondumke/netlink-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/kevinvondumke/netlink-backend/actions/workflows/ci.yml)

## Tech Stack
- **Runtime & Framework:** Node.js & Express.js (v5)
- **Language:** TypeScript
- **Validation Engine:** Zod (Runtime Schema Validation & `z.infer` Type Inferrer)
- **Database & ORM:** PostgreSQL & Prisma ORM
- **Authentication:** JWT (JSON Web Tokens) in Secure HttpOnly Cookies
- **Security:** Helmet (HSTS, CSP, X-Frame-Options) & Rate Limiting (Redis / In-Memory)

---

## Project Structure
```text
netlink-api/
├── src/
│   ├── config/          # Prisma client, database & validated env configuration
│   ├── controllers/     # Route controllers & business orchestration
│   ├── middleware/      # Auth, Rate limit, Validation & Centralized Error Handler
│   ├── routes/          # Express route definitions
│   ├── schemas/         # Shared Zod validation schemas & inferred types
│   ├── services/        # Business logic, JWT & hashing services
│   ├── utils/           # AppError hierarchy, cookie helpers & automated test suites
│   ├── app.ts           # Express application setup
│   └── server.ts        # Server entry point
```

---

## Authentication & Cookie Security Architecture (HttpOnly)

Netlink implements **HttpOnly Cookie Authentication** to protect JWTs against Cross-Site Scripting (XSS) token exfiltration attacks.

```text
  [Browser / Vue Client]                      [Express API Server]
            │                                           │
            ├─────── POST /auth/login (credentials) ───►│
            │                                           ├─ Verify credentials & sign JWT
            │◄────── 200 OK + Set-Cookie: auth_token ───┤ (HttpOnly, Secure, SameSite)
            │        { "user": { ... } }                │
            │                                           │
    [Cookie stored in                                   │
     Browser Cookie Jar]                                │
            │                                           │
            ├─────── GET /post/all ────────────────────►│
            │        (Browser automatically attaches    ├─ cookieParser() parses req.cookies
            │         Cookie: auth_token=...)           ├─ authenticate middleware verifies JWT
            │◄────── 200 OK + Data ─────────────────────┤
            │                                           │
            ├─────── POST /auth/logout ────────────────►│
            │◄────── 200 OK + Clear-Cookie ─────────────┤ res.clearCookie('auth_token')
```

### 1. Security Attributes Breakdown
- **`httpOnly: true`**: Blocks client-side JavaScript (`document.cookie`) from reading the cookie, eliminating direct token exfiltration via XSS.
- **`secure: isProduction`**: Enforces transmission over encrypted HTTPS connections in production (`true`), while allowing local development on HTTP (`false`).
- **`sameSite: isProduction ? 'none' : 'lax'`**:
  - In **Production**: Configured to `'none'` because frontend (`netlify.app`) and backend (`onrender.com` / custom host) live on different domains (cross-site). Requires `secure: true`.
  - In **Development**: Configured to `'lax'` on `localhost`.
- **`path: '/'`**: Ensures the authentication cookie is attached across all API endpoints.
- **`maxAge: 3600000` (1 hour)**: Synchronized with JWT expiration (`JWT_EXPIRES_IN = '1h'`).

### 2. CORS & Credentials
Cross-origin cookie delivery requires explicit mutual configuration:
- **Backend Express CORS**: `credentials: true` with strict whitelist of allowed origins (wildcard `*` is forbidden with credentials).
- **Frontend Axios**: `withCredentials: true` globally configured on `api.ts`.

---

## Request Validation Architecture (Zod)

Netlink implements a declarative **Zod Validation & Type-Inference Architecture** acting as the single source of truth across the API boundary.

```text
  [HTTP Request with Body]
             │
             ▼
  1. Route Middleware Chain (Rate Limit ──► Auth)
             │
             ▼
  2. validateRequest(schema) (Security & Trust Boundary)
         ├── [Invalid Body] ──► next(new BadRequestError(message, details))
         │                              │
         │                              ▼
         │                       errorHandler (400 Bad Request JSON)
         │
         └── [Valid Body] ────► req.body = sanitized/defaulted data
                                        │
                                        ▼
  3. Controller (Clean Business Logic + Typed with Inferred Types)
             │
             ▼
  4. Service / Prisma (Database Operations)
```

### 1. Schemas & Inferred Types (`src/schemas/`)
- **`registerSchema` & `RegisterInput` (`src/schemas/auth.schema.ts`)**:
  - Enforces email format, name character bounds (`/^[A-Za-zÀ-ÿ ]{2,40}$/`), and strict password complexity (min 8 chars, uppercase, lowercase, numbers, symbols).
  - Exports compile-time TypeScript type: `export type RegisterInput = z.infer<typeof registerSchema>;`
- **`loginSchema` & `LoginInput` (`src/schemas/auth.schema.ts`)**:
  - Validates presence and formatting of credentials.
  - Exports compile-time TypeScript type: `export type LoginInput = z.infer<typeof loginSchema>;`
- **`createPostSchema` & `CreatePostInput` (`src/schemas/post.schema.ts`)**:
  - Validates non-empty trimmed content (max 2000 chars), allowed visibility states (`PUBLIC`, `FOLLOWERS`, `ONLY_ME`, `SPECIFIC`).
  - Implements `.superRefine()` to conditionally enforce that `specificFollowers` is populated when `visibility === 'SPECIFIC'`.
  - Exports compile-time TypeScript type: `export type CreatePostInput = z.infer<typeof createPostSchema>;`

### 2. Validation Middleware (`validateRequest`)
Located at `src/middleware/validate.ts`:
- Validates `req.body` using `schema.safeParse()`.
- **On Success:** Replaces `req.body` with parsed, trimmed, and default-applied data, then invokes `next()`. Mass assignment attacks are prevented as unknown fields are automatically stripped.
- **On Failure:** Formats structured field-level errors (`[{ field, message }]`) and passes a `BadRequestError` (400) directly into the centralized error handler.

### 3. Route Integration
Validation middleware is mounted at the route boundary across all body-accepting endpoints:
- `POST /auth/register` → `authRateLimiter`, `validateRequest(registerSchema)`, `register`
- `POST /auth/login` → `authRateLimiter`, `validateRequest(loginSchema)`, `login`
- `POST /posts/` → `authenticate`, `validateRequest(createPostSchema)`, `createPost`

---

## Centralized Error Handling Architecture

Powered by a custom `AppError` class hierarchy and a 4-parameter Express 5 error middleware:

### 1. Error Classification
- **Operational Errors (`AppError`):** Predictable, known runtime errors (e.g. invalid inputs, expired tokens, resource conflicts). Handled with explicit HTTP status codes and user-friendly error messages.
  - `BadRequestError` (400) — Validation failures and malformed requests
  - `UnauthorizedError` (401) — Missing, invalid, or expired tokens / bad credentials
  - `ForbiddenError` (403) — Permission and authorization violations
  - `NotFoundError` (404) — Missing resources or unhandled route paths
  - `ConflictError` (409) — Duplicate email or resource conflicts
  - `InternalServerError` (500) — Explicit operational server failure
- **Programmer Errors:** Unexpected system bugs (e.g. `TypeError`, database connection loss). Logged with full stack traces in server logs, but sanitized to safe 500 Internal Server Error responses in production.

### 2. Standardized Error Response Format
```json
{
  "status": "fail",
  "error": "Email: Invalid email address format.",
  "details": [
    {
      "field": "email",
      "message": "Invalid email address format."
    }
  ]
}
```

- In **Development Mode** (`NODE_ENV !== 'production'`), error responses include full debugging details (`statusCode`, `stack`, and raw `details`).
- In **Production Mode** (`NODE_ENV === 'production'`), stack traces are completely stripped and unexpected internal errors are sanitized.

### 3. Automatic Third-Party Error Mapping
The centralized error middleware automatically intercepts and converts:
- **Prisma P2002** (Unique constraint failure) → 409 Conflict
- **Prisma P2025** (Record not found) → 404 Not Found
- **JsonWebTokenError / TokenExpiredError** → 401 Unauthorized
- **Express Body-Parser SyntaxError** → 400 Bad Request

---

## Getting Started

### Prerequisites
- Node.js 20+
- PostgreSQL database (Railway or local)

### Installation & Running

1. **Clone the repository:**
   ```bash
   git clone https://github.com/kevinvondumke/netlink-backend.git
   cd netlink-backend/netlink-api
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Then edit `.env` with your actual values:
   - `DATABASE_URL` — Your PostgreSQL public connection URL
   - `JWT_SECRET` — A strong random secret (minimum 10 characters)

4. **Generate Prisma client:**
   ```bash
   npx prisma generate
   ```

5. **Start the development server:**
   ```bash
   npm run dev
   ```

### Verify Installation
- `GET /health` → `200 OK` (Process Alive)
- `GET /ready` → `200 OK` (Database Connected)

### Automated Integration & Unit Test Suites
Netlink features fully automated database-backed integration tests executing against an isolated local PostgreSQL database (`netlink_test`) using Vitest & Supertest.

#### Integration Test Environment Setup
1. Create your local test database:
   ```bash
   createdb netlink_test
   ```
2. Configure `.env.test` with your test connection:
   ```env
   NODE_ENV=test
   PORT=4401
   DATABASE_URL="postgresql://postgres:postgres@localhost:5432/netlink_test"
   JWT_SECRET="test_jwt_secret_key_minimum_10_chars_long"
   ```
3. Deploy migrations to the test database:
   ```bash
   # Deploy schema migrations to netlink_test
   DATABASE_URL="postgresql://postgres:postgres@localhost:5432/netlink_test" npx prisma migrate deploy
   ```

#### Running Tests
```bash
# Run all integration test suites (Smoke + Auth + User Management + DB Isolation)
npm test

# Run tests in watch mode during active development
npm run test:watch
```

> **Safety Barrier:** All test database resets are guarded by `assertTestDatabase()` in `src/__tests__/helpers/db-guard.ts`. Destructive table resets will immediately abort if `NODE_ENV !== 'test'` or if `DATABASE_URL` does not explicitly target an isolated test database.

### Typecheck & Production Build
```bash
# Run TypeScript typecheck
npm run typecheck

# Build for production
npm run build

# Start production server
npm start
```

---

## Database Index Audit — Week 14

The audit covered the Prisma schema, migration history, and controller queries for users, posts, comments, messages/chats, follows, shares, likes, notifications, and their relationship tables. Primary keys and existing unique constraints were retained. PostgreSQL catalog checks confirmed that Post, Comment, and Message originally had only primary-key indexes.

Migration `20261130212721_add_query_performance_indexes` adds three non-unique B-tree indexes:

| Model | Index columns, in order | Query served |
| --- | --- | --- |
| Post | authorId, createdAt | One author's posts, newest first, with optional timestamp cursor and page limit |
| Message | chatId, createdAt | One chat's messages, newest first, with optional timestamp cursor and page limit |
| Comment | postId, createdAt | One post's comments, newest first |

These match query shapes in `getMyPosts`/`getUserPosts`, `getChatMessages`, and `getAllPostComments`. Profiling isolates the base-table reads; full controller requests also load related data and apply additional filters. Separate indexes on the leading foreign-key columns were deferred because the composite indexes already support those lookups. Follow, Share, Notification, ChatParticipant, substring search, and complex feed index designs require additional measurement.

### Reproducing the local benchmark

From `netlink-api`, run `npm run seed:test` after configuring `.env.test`. The seed checks for a local PostgreSQL database named `netlink_test`. It creates synthetic users, posts, follows, comments, likes, chats, participants, and messages with stable IDs and skips duplicate records on reruns. Integration tests clear this database, so seed it again after tests when needed.

The measured dataset contained 10,002 posts, 10,002 messages, and 5,001 comments, including a few existing records. In the local test database, update statistics, then profile the following queries separately:

```sql
ANALYZE "Post";
ANALYZE "Message";
ANALYZE "Comment";

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, content, "createdAt"
FROM "Post"
WHERE "authorId" = 'week14-seed-user-0'
ORDER BY "createdAt" DESC
LIMIT 20;

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, content, "createdAt", "senderId"
FROM "Message"
WHERE "chatId" = 'week14-seed-chat-0'
ORDER BY "createdAt" DESC
LIMIT 20;

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, content, "createdAt", "authorId"
FROM "Comment"
WHERE "postId" = 'week14-seed-post-0'
ORDER BY "createdAt" DESC;
```

Keep the data and query parameters fixed across runs. Record full plans, planning time, execution time, estimated/actual rows, and top-level execution buffers. Parent buffer counts include child activity, so adding them double-counts work. `ANALYZE` updates planner statistics; `EXPLAIN ANALYZE` executes the supplied query.

For the unindexed comparison, the three new indexes were temporarily dropped inside one transaction in the isolated local test database. The same queries were measured and `ROLLBACK` restored the indexes. This procedure requires one persistent SQL session and holds locks until rollback. Verify all three indexes afterward. Production profiling and changes require explicit approval.

### Observed local results

| Query | Unindexed execution times (ms), 3 runs | Indexed execution range (ms), runs 2–6 | Plan change | Shared hits, full plans |
| --- | --- | --- | --- | --- |
| Posts | 1.029, 0.823, 0.599 | 0.049–0.055 | Sequential scan and top-N sort → backward index scan with limit | 174 → 22 |
| Messages | 1.966, 0.606, 0.623 | 0.050–0.055 | Sequential scan and top-N sort → backward index scan with limit | 165 → 19 |
| Comments | 1.455, 0.309, 0.336 | 0.098–0.118 | Sequential scan and sort → bitmap index/heap scan and sort | 78 → 52 |

Message indexed run 4 was submitted as `0.0.50` and is treated as an unconfirmed transcription of `0.050`; the range is also supported by the other reported runs. First indexed runs were 0.307 ms for posts, 0.331 ms for messages, and 0.218 ms for comments. A later complete comment plan confirmed 50 estimated/actual rows, 52 shared hits, a 29 kB in-memory sort, and 0.112 ms execution time. Full post/message plans returned 20 rows each; their scan estimates of 100/200 describe all matches before the limit stops execution.

The new index sizes were 704,512 bytes each for posts and messages and 352,256 bytes for comments, totaling 1,761,280 bytes (about 1.68 MiB). These synthetic, cached SELECT measurements support reduced query work for the measured patterns. They do not measure production latency, deep cursor pages, full endpoint latency, write overhead, or regressions in other workloads. Earlier tiny-table measurements and later empty-table measurements were excluded from the seeded comparison. PostgreSQL may reasonably choose sequential scans for small tables.

### Migration verification and Railway deployment

Local verification confirmed valid/ready indexes with the intended column order, six total indexes across the three target tables including their primary keys, all 26 migrations current, a valid Prisma schema, successful typecheck, and 41 passing backend tests. Migration status checks history; it does not establish absence of all schema drift.

Railway deploys `main` from `/netlink-api` using Railpack. The inspected build used `npm install`, `npm run build`, and `npm run start`. No pre-deploy step was configured, CI waiting was disabled, and no staging environment was available. The inspected deployed build used Prisma 7.5.0; the local dependency changes align CLI, client, and PostgreSQL adapter at 7.10.1 and must reach the reviewed deployment commit.

#### Proposed production deployment procedure

Production deployment and post-deployment verification remain pending.

1. Commit and review the migration, schema, dependency changes, and documentation before merging to Railway's deployment branch.
2. Confirm a current backup of the application database and verify restoration into a separate local database. The backup reviewed for this issue restored successfully; its Post, Message, and Comment tables were empty at backup time.
3. Review all pending migrations and current table sizes. Ordinary CREATE INDEX blocks writes during index creation; larger active tables may require a separately reviewed concurrent-index procedure.
4. After explicit approval, configure Railway's pre-deploy command as `npx prisma migrate deploy`. Confirm the deployment image includes the Prisma CLI, configuration, and migration files, and uses the intended DATABASE_URL.
5. Deploy the reviewed commit, then verify migration status, index definitions and validity, `/ready`, and affected application workflows. Inspect migration failures before retrying and monitor latency and errors after deployment.

Refresh the backup and size assessment if production changes before deployment. Review whether Railway should wait for successful CI before merging.

## License
MIT
