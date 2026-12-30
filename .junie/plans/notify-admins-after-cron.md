---
sessionId: session-261230-222354-xljf
---

# Requirements

### Overview & Goals
After the daily `Reject after 1 week` cron job finishes, every admin receives a Telegram message summarizing the run. The message must be sent on success (with counts) and on failure (with the error). The current code attempts this but the admin message is never delivered because of a wrong argument to `notifyAllAdmins`.

### Scope

**In Scope**
- Fix the broken admin notification call in `cron.ts`.
- Report all counters returned by `rejectStaleRequests` (`rejected`, `failed`, `backfilled`), not only `rejected`.
- Send an admin notification when the sweep throws, not only on success.
- Move the message text building into a pure, testable helper.

**Out of Scope**
- Changing the stale-request rules (7-day age, backfill logic).
- Changing the cron schedule (`0 3 * * *`).
- Notifying users, or adding new admin commands.

### User Stories
- As an admin, I want a daily summary of the stale-request sweep so that I know how many requests were rejected or failed without checking logs.
- As an admin, I want to be told when the sweep crashes so that I can investigate it.

### Functional Requirements
- On success, every admin in `Config.ADMIN_IDS` receives one message containing the rejected, failed and backfilled counts.
- On failure, every admin receives one message containing the error text (or a generic line if the error is not an `Error`).
- Notification is sent after the sweep completes (or fails), never before.
- If sending the admin message itself fails, the error is logged and the cron job does not crash.
- Messages are sent with `disable_notification: true` and no link preview, as `notifyAllAdmins` already does.

### Non-Functional Requirements
- Message text stays in Russian, consistent with the existing message in `cron.ts`.
- No change to the public behavior of other callers of `notifyAllAdmins`.

# Technical Design

### Current Implementation
- `cron.ts` registers `Deno.cron('Reject after 1 week', '0 3 * * *', ...)`. The handler calls `rejectStaleRequests(await DenoStore.get(), bot)` from `src/usecase/access/reject-stale-requests.ts`, which returns `{ rejected, failed, backfilled }`.
- The success path calls `notifyAllAdmins(fmt(...))`, but `notifyAllAdmins(ctx: BotContext, message: FormattedString, other?)` in `src/util/notifier.ts` expects the bot context first. As a result `message.toString()` is read from `undefined` and the call throws. The `catch` only logs with `console.error`, so admins never get the message.
- The current text only prints `rejected` and contains a malformed `code(...)` block with stray whitespace.
- The existing correct usage is in `src/usecase/callback/steps/notify-admins-result-step.ts`: `notifyAllAdmins(ctx, notifyAdmin(...))`, where `ctx` carries `api`.
- `cron.ts` has a top-level `Deno.cron` registration, so it is not directly unit-testable. Existing tests such as `src/usecase/access/reject-stale-requests_test.ts` test the use case, not the cron wiring.

### Key Decisions
- **Use the grammY `bot` as the context for notifications**: `notifyAllAdmins` needs `ctx.api`. Passing `{ api: bot.api } as unknown as BotContext` mirrors the pattern already used inside `rejectStaleRequests`. Rationale: no change to the notifier signature.
- **Extract message building into a pure function**: a helper in `src/usecase/access/stale-sweep-report.ts` returns a `FormattedString`. Rationale: lets the message be tested without Deno cron or Telegram.
- **Notify on failure as well**: the `catch` branch sends an admin message. Rationale: the issue asks for a notification after the cron finishes; a crash is the most important case to surface.

### Proposed Changes
1. Add `src/usecase/access/stale-sweep-report.ts` exporting `buildSweepSuccessReport(result)` and `buildSweepFailureReport(error)`, both returning `FormattedString` built with `fmt` / `bold` / `code` from `src/deps.ts`.
2. Update `cron.ts`:
   - Call `notifyAllAdmins(bot as ..., report)` with the proper context, or a `{ api: bot.api }` cast consistent with `reject-stale-requests.ts`.
   - Send the success report after `rejectStaleRequests` resolves.
   - In `catch`, send the failure report, wrapping the notification call in its own `try/catch` so that a notification failure is only logged.

### Data Models / Contracts
```ts
// src/usecase/access/stale-sweep-report.ts
export type StaleSweepResult = { rejected: number; failed: number; backfilled: number }
export const buildSweepSuccessReport = (result: StaleSweepResult): FormattedString => { /* ... */ }
export const buildSweepFailureReport = (error: unknown): FormattedString => { /* ... */ }
```

### File Structure
- Added: `src/usecase/access/reject.messages.ts` (builders moved here from a separate module)
- Added: `src/usecase/access/reject.messages_test.ts`
- Modified: `cron.ts`

### Architecture Diagram
```mermaid
graph LR
  CRON[cron.ts Deno.cron] --> SWEEP[rejectStaleRequests]
  CRON --> REPORT[stale-sweep-report.ts]
  REPORT --> NOTIFY[notifyAllAdmins]
  NOTIFY --> TG[Telegram API to ADMIN_IDS]
```

### Risks
- **Wrong context passed to the notifier**: mitigated by using `bot.api` exactly as `reject-stale-requests.ts` does, and by a test that checks the message is sent through `api.sendMessage`.
- **Error objects with no message**: `buildSweepFailureReport` must handle non-`Error` values.
- **Telegram message length limit (4096 chars)**: the error text is truncated to a safe length.
- **Notification failure hides the original error**: the original error is still logged via `console.error` before notifying.

# Testing

### Validation Approach
- Unit tests for the pure report builders in `stale-sweep-report_test.ts` run with `deno test`.
- Verification that `cron.ts` passes a valid context to `notifyAllAdmins` by reading the code path and by running `deno check cron.ts`.

### Key Scenarios
- `buildSweepSuccessReport({ rejected: 2, failed: 1, backfilled: 3 })` contains all three numbers.
- `buildSweepSuccessReport({ rejected: 0, failed: 0, backfilled: 0 })` produces a valid message with zeros.
- `buildSweepFailureReport(new Error('boom'))` contains `boom`.

### Edge Cases
- `buildSweepFailureReport('string error')` and `buildSweepFailureReport(undefined)` produce a generic, non-throwing message.
- A very long error message is truncated so the output stays under 4096 characters.
- `deno check` passes for `cron.ts` and the new module (no type errors from the `BotContext` cast).

### Test Changes
- Add: `src/usecase/access/stale-sweep-report_test.ts` with the scenarios above.
- Not added: a test for `cron.ts` itself, because `Deno.cron` registers at import time; the wiring is covered by type checking and code review.

# Delivery Steps

### ✓ Step 1: Add stale sweep report builders with tests
`src/usecase/access/stale-sweep-report.ts` produces the success and failure admin messages as `FormattedString`.

- Create `src/usecase/access/stale-sweep-report.ts` with `buildSweepSuccessReport(result)` that includes `rejected`, `failed` and `backfilled`.
- Add `buildSweepFailureReport(error: unknown)` that safely extracts the message from `Error`, string or unknown values and truncates it.
- Build the text with `fmt`, `bold` and `code` from `src/deps.ts`, keeping Russian labels consistent with the existing cron message.
- Create `src/usecase/access/stale-sweep-report_test.ts` covering the success counts, zero counts, `Error`, non-`Error` values and long-message truncation.
- Run `deno test` on the new test file.

### ✓ Step 2: Fix and extend the cron admin notification
`cron.ts` sends a correct summary to all admins after every run, including failed runs.

- Replace the broken `notifyAllAdmins(fmt(...))` call with `notifyAllAdmins({ api: bot.api } as unknown as BotContext, buildSweepSuccessReport(result))`, following the pattern in `reject-stale-requests.ts`.
- In the `catch` block, log the error as before and send `buildSweepFailureReport(e)` to admins.
- Wrap the failure notification in its own `try/catch` that only logs, so a Telegram outage does not crash the cron handler.
- Remove the old inline message text and the malformed `code(...)` block from `cron.ts`.
- Run `deno check cron.ts` to verify types.