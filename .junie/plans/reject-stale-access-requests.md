---
sessionId: session-261225-120944-k8zx
---

# Requirements

### Overview & Goals
Pending chat join requests that nobody has acted on for 7 days are automatically declined, so the admin queue does not grow with stale requests. Admins are notified of every automatic rejection through the existing decline flow.

### Scope

#### In Scope
- Record the time each join request was received.
- Once a day, decline every pending request that is 7 or more days old.
- Notify admins about each automatic rejection, the same way a manual decline does today.
- Remove the stored request record after a successful decline.

#### Out of Scope
- Resetting the 7-day clock on user activity (for example, sharing a phone number). Inactivity is measured from request creation.
- Changes to the manual approve/decline buttons or to the phone-number auto-approve logic.
- Any admin command to configure the 7-day period or the schedule.

### User Stories
- As a chat admin, I want stale join requests to be declined automatically so that I only deal with recent requests.
- As a chat admin, I want to still see a notification for each automatic rejection so that I know what the bot did.
- As an applicant who was never processed, I want my request to be declined after 7 days so that I get a clear answer instead of waiting indefinitely.

### Functional Requirements
- A request older than 7 days (measured from when it was received) is declined in its chat via Telegram `declineChatJoinRequest`.
- A request younger than 7 days is left untouched.
- After a successful decline, the request record is removed from the store and the decline is recorded as `access/reject/...`.
- Admins receive the same result notification as for a manual decline.
- Requests that already existed before this change (no timestamp stored) are not declined on the first run; they receive a timestamp at that point and become stale 7 days later.
- If the Telegram decline fails, the record is kept and the next daily run retries it.

### Non-Functional Requirements
- The job must run in both deployment modes: long polling (`main.ts`) and Deno Deploy webhook (`server.ts`).
- The job runs once per day, so a request can be declined up to about 24 hours after its 7-day mark.

# Technical Design

### Current Implementation
- `src/store/access-store.ts` (`AccessStore`) keeps pending join requests in Deno KV under `[access, request, userId, chat, chatId]` with the `Chat` object as value. There is no timestamp, so request age is unknown.
- `AccessStore.request()` is called from `src/usecase/join/steps/save-request-to-store.ts` inside the join pipeline (`src/usecase/join/handle-chat-join-request.ts`).
- `AccessStore.listPendingRequests(userId)` and `clearRequests(userId)` only work per user. `approve`, `reject` and `error` write audit records under `access/<action>/...`.
- Declining is done by `declineJoinRequestPipeline` in `src/usecase/callback/handle-callback-query.ts`. It runs `handleJoinRequestStep` (calls `ctx.api.declineChatJoinRequest`) and then `notifyAdminsResultStep`, so admin notification comes for free.
- `src/usecase/pipeline.ts` wraps steps into a pipeline. `src/usecase/phone/steps/auto-approve-join-requests-step.ts` is the closest existing example of a background-like batch action that reuses these pipelines with a `toCallbackContext(...)` helper.
- Entry points: `main.ts` (long polling, `bot.start`) and `server.ts` (`Deno.serve` webhook). Both import `bot` from `src/bot.ts`. `DenoStore.get()` in `src/store/denostore.ts` is a singleton that is safe to reuse.
- `deno.json` tasks use `--unstable-kv` directly in the command, which is the pattern to follow for `--unstable-cron`.

### Key Decisions
- **Inactivity = age since request creation.** Simplest and needs only one stored timestamp.
- **Trigger = daily `Deno.cron` job.** It is the only option that works both in long polling and on Deno Deploy without traffic. A `setInterval` does not survive on Deno Deploy, and a sweep on incoming updates does not run when the bot is idle.
- **Reuse `declineJoinRequestPipeline`** rather than calling the Telegram API directly, so admin notification and behaviour stay identical to manual declines.
- **Store a wrapper, not a bare `Chat`.** The request value becomes `{ chat, requestedAt }`. This keeps `listPendingRequests` returning `Chat[]` for the existing auto-approve flow.
- **Do not use KV `expireIn`.** It would silently delete the record without declining the request in Telegram, so the applicant would stay pending and admins would not be notified.

### Proposed Changes
- `AccessStore.request()` writes `{ chat, requestedAt: Date.now() }`.
- Add `AccessStore.listAllPendingRequests()` that scans prefix `[access, request]` across all users, and `AccessStore.removeRequest(userId, chatId)` that deletes one record.
- Add the stale sweep use case that filters requests older than 7 days and declines them through `declineJoinRequestPipeline`.
- Register the daily `Deno.cron` in both entry points.

### Data Models / Contracts

```ts
// src/store/access-store.ts
// noinspection JSAnnotator

export interface PendingRequest {
  chat: Chat
  requestedAt?: number // epoch ms; undefined for legacy records
}

class AccessStore {
  request(user: User, chat: Chat): Promise<boolean>        // stores { chat, requestedAt: Date.now() }
  listPendingRequests(userId: number): Promise<Chat[]>      // unchanged return type
  listAllPendingRequests(): Promise<Array<PendingRequest & { userId: number }>>

  removeRequest(userId: number, chatId: number): Promise<void>
}

// src/usecase/access/reject-stale-requests.ts
export const STALE_REQUEST_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const rejectStaleRequests: (store: DenoStore, bot: Bot<BotContext>, now = Date.now()) => Promise<{
  rejected: number;
  failed: number;
  backfilled: number
}>

// src/usecase/access/register-stale-request-cron.ts
export const registerStaleRequestCron: (bot: Bot<BotContext>) => void
// Deno.cron('reject-stale-access-requests', '0 3 * * *', () => rejectStaleRequests(...))
```

### File Structure
- Modified: `src/store/access-store.ts`, `src/usecase/join/steps/save-request-to-store.ts` (no signature change, only storage shape), `main.ts`, `server.ts`, `deno.json` (`dev` and `test` tasks).
- Added: `src/usecase/access/reject-stale-requests.ts`, `src/usecase/access/register-stale-request-cron.ts`, `src/store/access-store_test.ts`, `src/usecase/access/reject-stale-requests_test.ts`.

### Architecture Diagram
```mermaid
graph LR
  J[Join request] --> S[AccessStore.request]
  S --> K[(Deno KV)]
  C[Deno.cron daily 03:00 UTC] --> R[rejectStaleRequests]
  R --> K
  R --> P[declineJoinRequestPipeline]
  P --> T[Telegram API]
  P --> A[Admin notification]
```

### Risks
- **`Deno.cron` is unstable.** Local runs need `--unstable-cron` (added to `deno.json` tasks). Deno Deploy supports it without changes, and the cron is only active on production deployments, not previews.
- **Cron registration must be top-level.** It has to be called at module top level in `main.ts` and `server.ts`, not inside a handler.
- **Legacy records have no timestamp.** They are backfilled on the first run instead of being declined at once, which avoids mass rejection on deploy.
- **Context for the decline pipeline.** `declineJoinRequestPipeline` expects a bot context with `api`, `data`, and the store. The job builds it from `bot.api` and `DenoStore.get()` without a Telegram update. The implementer must confirm that `notifyAdminsResultStep` does not depend on update-specific fields.
- **Cron timing.** The schedule is UTC, and the invocation may drift by up to a minute.

# Testing

### Validation Approach
- Unit tests use an in-memory Deno KV (`Deno.openKv(':memory:')` via `DenoStore`), following `src/store/denostore_test.ts`.
- The decline call is replaced with a stub, following the mock style in `src/usecase/phone/steps/auto-approve-join-requests-step_test.ts`.
- Run the suite with `deno task test` to confirm the existing tests still pass.

### Key Scenarios
- `request()` stores a value with `chat` and `requestedAt` close to `Date.now()`.
- `listAllPendingRequests()` returns requests from several users and chats.
- A request 8 days old is declined, its record is removed, and an `access/reject` audit record is written.
- A request 1 day old is not declined and stays in the store.
- A legacy record without `requestedAt` is not declined; it gets `requestedAt` set to `now`.
- The existing auto-approve test suite still passes, since `listPendingRequests` keeps its return type.

### Edge Cases
- Telegram returns an error for the decline (for example, the request was already handled): the record is kept or removed according to the error, and the failure is counted and logged without stopping the loop over other requests.
- Exactly 7 days old (boundary): declined.
- A user with several pending chats: each chat is handled independently.
- An empty store: the sweep completes with zero counts.

### Test Changes
- Add `src/store/access-store_test.ts` for storage shape, listing across users, and `removeRequest`.
- Add `src/usecase/access/reject-stale-requests_test.ts` for the age filter, backfill, decline, and failure paths, with an injected `now`.
- No change to `auto-approve-join-requests-step_test.ts`.
- Cron registration and the Deno Deploy trigger are not unit-tested; they are checked by starting `deno task dev` with `--unstable-cron` and confirming the job is registered in the log.

# Delivery Steps

### ✓ Step 1: Record join request timestamps in AccessStore
Join requests store the time they were received, and the store can list and remove them across all users.

- Change `AccessStore.request()` in `src/store/access-store.ts` to store `{ chat, requestedAt: Date.now() }`.
- Add the `PendingRequest` interface and `listAllPendingRequests()` scanning prefix `[access, request]`.
- Add `removeRequest(userId, chatId)`; keep `listPendingRequests()` returning `Chat[]` so auto-approve keeps working.
- Add `src/store/access-store_test.ts` covering storage shape, cross-user listing, and removal, using in-memory KV.
- Run `deno task test` to confirm the auto-approve tests still pass.

### ✓ Step 2: Implement the stale request sweep use case
A function declines every pending request older than 7 days and reports counts.

- Create `src/usecase/access/reject-stale-requests.ts` exporting `STALE_REQUEST_AGE_MS` and `rejectStaleRequests(store, bot, now = Date.now())`.
- For each request with `now - requestedAt >= 7 days`, run `declineJoinRequestPipeline` through `pipeline(...)` with a context built from `bot.api` and the store, as in `auto-approve-join-requests-step.ts`.
- On success, call `AccessStore.reject()` and `removeRequest()`; on failure, log, count it, and keep the record for the next run.
- Backfill `requestedAt = now` for legacy records that have none, without declining them.
- Add `src/usecase/access/reject-stale-requests_test.ts` covering boundary age, young requests, backfill, decline success, decline failure, and an empty store, with a stubbed decline.

### ✓ Step 3: Schedule the daily job in both entry points
The sweep runs once a day in long polling and on Deno Deploy webhook mode.

- Create `src/usecase/access/register-stale-request-cron.ts` with `registerStaleRequestCron(bot)` that calls `Deno.cron('reject-stale-access-requests', '0 3 * * *', ...)`.
- Call `registerStaleRequestCron(bot)` at module top level in `main.ts` and `server.ts`.
- Add `--unstable-cron` to the `dev` and `test` tasks in `deno.json`, matching the existing `--unstable-kv` pattern.
- Verify locally with `deno task dev` that the job is registered and that the process starts without errors.
