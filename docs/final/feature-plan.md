# Feature plan: Close a group

## 1. Existing system

### Architecture

[`design/final/architecture.puml`](../../design/final/architecture.puml) shows Spliit as a layered Next.js (App Router) application. The browser loads pages from `src/app/`. Server components render the shell, and client components (`'use client'`, in `src/app/` and `src/components/`) handle interaction. Client components never touch the database. They call tRPC through the React hooks exported by `src/trpc/client.tsx` (`trpc.*.useQuery` / `useMutation`), which send batched HTTP requests (`httpBatchLink`, `superjson` serialisation) to the single endpoint `src/app/api/trpc/[trpc]/route.ts`. That route hands each request to `fetchRequestHandler`, which dispatches it to `appRouter` (`src/trpc/routers/_app.ts`). `appRouter` has two top-level routers, `groups` and `categories`. `expenses`, `balances`, `stats` and `activities` are sub-routers nested under `groups` (for example `trpc.groups.expenses.create`). Each procedure validates its input with zod (often reusing the schemas in `src/lib/schemas.ts`) and delegates to `src/lib/`. `api.ts` holds all data-access functions and is the only shared module that uses Prisma, through the singleton in `src/lib/prisma.ts` (a `PrismaClient` built with the `PrismaPg` driver adapter). `balances.ts` and `totals.ts` are pure computation over expenses that `api.ts` has already loaded. Prisma Client (generated into `src/generated/prisma/`) issues SQL to PostgreSQL. There are two side paths that skip tRPC: some server code calls `api.ts` directly (`src/app/cached-functions.ts`, server actions such as `src/components/expense-form-actions.tsx`), and the CSV/JSON export route handlers import `prisma` directly.

### Data model

[`design/final/data-model.puml`](../../design/final/data-model.puml) is a class diagram of `prisma/schema.prisma`. A **Group** is the root aggregate. It owns its **Participants**, **Expenses** and **Activities** (one-to-many, deleted in cascade with the group). Each **Expense** has exactly one payer (`paidBy` → Participant) and is split between participants through the join table **ExpensePaidFor**. It has a composite primary key (`expenseId`, `participantId`), and its `shares` value is read according to the expense's `splitMode` (enum **SplitMode**: `EVENLY`, `BY_SHARES`, `BY_PERCENTAGE`, `BY_AMOUNT`). An Expense optionally belongs to a **Category**. The relation is optional, but `categoryId` defaults to `0`, the seeded "General" category. An Expense may have attached **ExpenseDocuments** (receipt images, whose `expenseId` is nullable). It may also have at most one **RecurringExpenseLink**, linked by the unique `currentFrameExpenseId`. That link records when the next occurrence is due according to `recurrenceRule` (enum **RecurrenceRule**: `NONE`, `DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`). Amounts are stored as integers in minor units (cents). **Activity** is the group's audit log, typed by **ActivityType** (`UPDATE_GROUP`, `CREATE_EXPENSE`, `UPDATE_EXPENSE`, `DELETE_EXPENSE`, `SCHEDULE_GROUP_DELETION`, `RESTORE_GROUP`). Some columns store an id without a declared `@relation`: `Activity.participantId`, `Activity.expenseId`, `RecurringExpenseLink.groupId` and also `Expense.recurringExpenseLinkId`. They are not foreign keys, so the diagram does not draw them as associations and explains them in a note. This lets, for example, an activity entry survive the deletion of the expense it describes.

### Request trace: "add an expense"

1. **Page.** The route `/groups/[groupId]/expenses/create` is served by `src/app/groups/[groupId]/expenses/create/page.tsx` (`ExpensePage`, a server component). It renders `CreateExpenseForm` with the `groupId` and the runtime feature flags.
2. **Container component.** `CreateExpenseForm` (`src/app/groups/[groupId]/expenses/create-expense-form.tsx`, client component) loads the group and categories with `trpc.groups.get.useQuery` and `trpc.categories.list.useQuery`. It prepares the mutation `trpc.groups.expenses.create.useMutation()` and mints the expense id up front with `randomId()` (`src/lib/random.ts`), so that the split preview matches the saved expense. It then renders `ExpenseForm`.
3. **Form and client-side validation.** `ExpenseForm` (`src/app/groups/[groupId]/expenses/expense-form.tsx`) is a react-hook-form form (`useForm` with `zodResolver(expenseFormSchema)` from `src/lib/schemas.ts`), so the zod schema already validates in the browser. On submit, `form.handleSubmit(submit)` calls the local `submit` function. It records an analytics event, converts the amount and, for `BY_AMOUNT` splits, the shares into minor units with `amountAsMinorUnits` (`src/lib/utils.ts`), drops the original-currency fields when no conversion happened, and calls `onSubmit(values, activeUserId)`. `activeUserId` comes from `useActiveUser` (`src/lib/hooks.ts`), which reads `localStorage`.
4. **tRPC mutation (client).** The `onSubmit` callback in `CreateExpenseForm` calls `createExpenseMutateAsync({ groupId, expenseFormValues, participantId, expenseId })`. The tRPC client (`src/trpc/client.tsx`) serialises the input with `superjson` and POSTs it through `httpBatchLink` to `/api/trpc`.
5. **HTTP endpoint.** `src/app/api/trpc/[trpc]/route.ts` (`handler` → `handleRequest`) passes the request to `fetchRequestHandler` with `appRouter` and `createTRPCContext` (`src/trpc/init.ts`). The path `groups.expenses.create` resolves through `appRouter` → `groupsRouter` → `groupExpensesRouter` to `createGroupExpenseProcedure`.
6. **Procedure and server-side validation.** `createGroupExpenseProcedure` (`src/trpc/routers/groups/expenses/create.procedure.ts`) is a `baseProcedure` with an `.input(z.object({ groupId, expenseFormValues: expenseFormSchema, participantId, expenseId }))`. `expenseId` must match a 21-character nanoid. The full `expenseFormSchema` therefore runs again on the server: coercions, the `superRefine` that checks `BY_AMOUNT` sums and that `BY_PERCENTAGE` totals 100 %, and the final `transform` of `shares`. The procedure then calls `createExpense(expenseFormValues, groupId, participantId, expenseId)` and returns `{ expenseId: expense.id }`.
7. **Business logic in `src/lib/api.ts`.** `createExpense`:
   - loads the group with `getGroup(groupId)` → `prisma.group.findUnique({ where: { id }, include: { participants: true } })` and throws if it does not exist;
   - checks that `paidBy` and every `paidFor[].participant` belong to the group;
   - **logs the activity** with `logActivity(groupId, ActivityType.CREATE_EXPENSE, { participantId, expenseId, data: title })` → `prisma.activity.create(...)` (id from `randomId()`);
   - if `recurrenceRule !== NONE`, builds a `RecurringExpenseLink` payload with `createPayloadForNewRecurringExpenseLink`, which uses `nextRecurringDate`/`usesAnchorDay` from `src/lib/recurrence.ts`;
   - writes the expense with a single nested `prisma.expense.create(...)`. This creates the `Expense` row, its `ExpensePaidFor` rows (`paidFor.createMany`), its `ExpenseDocument` rows (`documents.createMany`) and, for recurring expenses, its `RecurringExpenseLink` (`recurringExpenseLink.create`).
8. **Database.** Prisma Client, obtained from `src/lib/prisma.ts`, sends the statements to PostgreSQL through the `PrismaPg` adapter. The nested `expense.create` runs atomically. The earlier `activity.create` is a separate statement outside that transaction, so the activity is written before the expense.
9. **Back in the browser.** When the mutation resolves, `CreateExpenseForm` invalidates the cached queries (`utils.groups.expenses.invalidate()`, `utils.groups.stats.invalidate()`) and navigates to `/groups/{groupId}` with `router.push`. If the mutation throws, it mints a fresh `expenseId`, so that a retry cannot collide with an expense the server may already have saved.

## 2. Existing code I will change

**(new)** marks files that do not exist yet.

| File | Today → change |
|---|---|
| `prisma/schema.prisma` | Defines `Group` (with `deleteAt`) and `ActivityType`. → Add `Group.closedAt DateTime?` and `CLOSE_GROUP`, `REOPEN_GROUP`. |
| `prisma/migrations/<timestamp>_add_group_closed/` **(new)** | Generated migration for the above; old migrations are not touched. |
| `src/lib/api.ts` | Holds `createExpense`/`updateExpense`/`deleteExpense`, `createRecurringExpenses` and `scheduleGroupDeletion`/`restoreGroup`. → New `closeGroup`, `reopenGroup`, `assertGroupOpen` and `GroupClosedError`. The three expense functions call `assertGroupOpen` (update and delete first check the expense's group), and `createRecurringExpenses` skips closed groups. |
| `src/trpc/routers/groups/close.procedure.ts`, `src/trpc/routers/groups/reopen.procedure.ts` **(new)** | `closeGroupProcedure` / `reopenGroupProcedure`, modelled on `src/trpc/routers/groups/restore.procedure.ts`. |
| `src/trpc/routers/groups/index.ts` | Builds `groupsRouter`. → Register `close` and `reopen`. |
| `src/trpc/routers/groups/expenses/create.procedure.ts`, `src/trpc/routers/groups/expenses/update.procedure.ts`, `src/trpc/routers/groups/expenses/delete.procedure.ts` | Call the `src/lib/api.ts` expense functions; any error becomes `INTERNAL_SERVER_ERROR`. → Map `GroupClosedError` to `TRPCError` code `FORBIDDEN`. |
| `src/app/groups/[groupId]/layout.client.tsx` | Renders `GroupHeader` + `DeleteGroupNotice` on every group page. → Also render `ClosedGroupNotice`. |
| `src/app/groups/[groupId]/closed-group-notice.tsx` **(new)** | "Closed" banner with "Reopen group", modelled on `src/app/groups/[groupId]/delete-group-notice.tsx`. |
| `src/components/group-form.tsx`, `src/components/close-group-button.tsx` **(new)** | The settings form shows a "Delete group" card. → Add a "Close group" card with a confirm popover, modelled on `src/components/delete-group-button.tsx`. |
| `src/app/groups/[groupId]/expenses/page.client.tsx`, `src/app/groups/[groupId]/expenses/expense-list.tsx`, `src/app/groups/[groupId]/reimbursement-list.tsx` | Show the "Create expense", "Create from receipt", "Create the first one" and reimbursement links. → Hide them when closed. |
| `src/app/groups/[groupId]/expenses/expense-form.tsx` | `ExpenseForm` saves through `onSubmit` and deletes through `DeletePopup`. → When closed, disable save and hide delete. |
| `src/app/groups/[groupId]/expenses/create-expense-form.tsx`, `src/app/groups/[groupId]/expenses/edit-expense-form.tsx` | Call the expense mutations; a rejected mutation fails silently. → Show the error in a destructive toast. |
| `src/app/groups/[groupId]/activity/activity-item.tsx` | Maps each `ActivityType` to a sentence. → Add the two new types. |
| `messages/en-US.json` | English strings; other locales are merged over it (`src/i18n/request.ts`). → New banner, button, toast and activity strings. |
| `package.json`, `prisma/seed-demo.ts` **(new)** | No demo data script. → Add `"seed:demo": "tsx prisma/seed-demo.ts"`, which builds the closed `final-demo` group (see Demo data, section 4). |
| `src/lib/api.test.ts`, `src/trpc/routers/groups/expenses/closed-group.test.ts` **(new)** | Jest unit tests with a mocked `prisma`. → The planned tests of section 4. |

Inspected, unchanged: `src/lib/schemas.ts` (the new inputs are inline zod, like `src/trpc/routers/groups/restore.procedure.ts`), `src/app/groups/[groupId]/group-header.tsx` and `src/app/groups/[groupId]/edit/edit-group.tsx` (it already passes the whole group, including `closedAt`, to `GroupForm`).

## 3. Requirements

- **FR-01 Close.** *Given* an open group, *when* a user clicks "Close group" in the settings and confirms, *then* `closedAt` is set, a `CLOSE_GROUP` activity is logged and the banner appears.
- **FR-02 Reopen.** *Given* a closed group, *when* a user clicks "Reopen group", *then* `closedAt` becomes null, a `REOPEN_GROUP` activity is logged, the banner disappears and expense actions return.
- **FR-03 Server rejection.** *Given* a closed group, *when* any client calls `groups.expenses.create`, `update` or `delete` (from the UI or directly on `/api/trpc`), *then* the call fails with code `FORBIDDEN` and the message "This group is closed. Reopen it to add, edit or delete expenses.". No expense or activity row is written, and the UI shows the message in a toast.
- **FR-04 Closed group pages.** *Given* a closed group:
  - **4a.** *when* any page under `/groups/[groupId]` is shown, *then* a "Closed" banner shows the closing date and a "Reopen group" button.
  - **4b.** *when* the expense pages are shown, *then* the create, edit and reimbursement actions are hidden (the expense form's save is disabled and its delete hidden); *when* the create or edit URL is opened directly, *then* the form still cannot save, because the server rejects it (FR-03).
- **FR-05 Recurring.** *Given* a closed group with a recurring expense that is due, *when* expenses are loaded (which runs `createRecurringExpenses`), *then* no occurrence is created for that group and its link is not advanced, so the overdue occurrences are created when the group is reopened; open groups still get theirs.
- **NFR-01 No regression.** *Given* the change, *when* `npm test`, `npm run check-types` and `npm run lint` run, *then* all pass, and groups with `closedAt = null` (every group after the migration) behave as before. Tests for FR-01 to FR-05 are Jest unit tests next to the code.

**Out of scope:** who may close or reopen (anyone with the link, as for deletion); closing as a soft delete or archive (a closed group stays listed, readable and exportable, independent of `deleteAt`); notifications or automatic closing; locking settings or participants; translating the 37 other locales (they fall back to English).

## 4. Design

**Database.** `Group.closedAt DateTime?` is null when the group is open and holds the closing time otherwise. It is a timestamp like `deleteAt`, so the banner can show the date. `ActivityType` gains `CLOSE_GROUP` and `REOPEN_GROUP`. The new migration, `npx prisma migrate dev --name add_group_closed`, should match `20261010120000_add_group_deletion`: two `ALTER TYPE "ActivityType" ADD VALUE` statements and `ALTER TABLE "Group" ADD COLUMN "closedAt" TIMESTAMP(3)`. Existing rows stay open.

**API.**
- `groups.close` and `groups.reopen` take `z.object({ groupId: z.string().min(1), participantId: z.string().optional() })`.
- `closeGroup` runs, in one `prisma.$transaction`, a conditional `group.updateMany({ where: { id, closedAt: null }, data: { closedAt: new Date() } })`, as `scheduleGroupDeletion` does, and the `CLOSE_GROUP` activity insert (`logActivity` gains an optional transaction client). Concurrent calls cannot both succeed, and if `count === 0` it throws, so nothing is written. `reopenGroup` mirrors it with `closedAt: { not: null }` → `null` and `REOPEN_GROUP`.
- **The check lives in `src/lib/api.ts`** because `createExpense`, `updateExpense` and `deleteExpense` are the only code that writes expenses, and only the three expense procedures call them. `assertGroupOpen(group)` throws `GroupClosedError` right after the group is loaded and before `logActivity`, so a rejected call leaves no trace.
- `updateExpense` and `deleteExpense` load the expense and throw if it does not exist or if `existingExpense.groupId` differs from the requested `groupId` (`getExpense` ignores its `groupId` argument); then they check that this group is open. `deleteExpense` gains a `getGroup` call.
- The procedures only translate the error to `FORBIDDEN`; without that mapping the write would still be refused.
- `createRecurringExpenses` adds `currentFrameExpense: { group: { closedAt: null } }` to its `findMany` filter, so the links of closed groups stay untouched until reopening.
- Authorization: access is by link, as in the rest of Spliit; `participantId` is attribution metadata for the activity log, not authentication.
- `closedAt` and `deleteAt` are independent states: closing does not schedule deletion, and deleting or restoring does not open or close the group.
- Limitation: the check and the write are separate statements, so an expense saved at the exact moment of closing can get through.

**UI.** The banner (`ClosedGroupNotice`) goes under the header on every group page. The close card goes on the settings page, above "Delete group". Both call `utils.groups.invalidate()` after their mutation, as `DeleteGroupNotice` does.

```
+-------------------------------------------------------------+
| Closed                                                      |
| This group was closed on December 2, 2026. Expenses can no  |
| longer be added, edited or deleted.        [ Reopen group ] |
+-------------------------------------------------------------+
+-- Close group ----------------------------------------------+
| Freeze the expenses once everything is settled.             |
| [ Close group ] -> "Close this group?" [ Confirm ]          |
+-------------------------------------------------------------+
```

**Sequence diagram.** [`design/final/sequence.puml`](../../design/final/sequence.puml) shows two flows: closing a group, then adding an expense to it, which `createExpense` rejects before any write. The error returns to the form as a toast. A note states that update and delete go through the same server-side check.

**Demo data.** An idempotent `seed:demo` script in `package.json` creates, or resets, a group with id `final-demo`, 3 participants and a few expenses, and leaves the group **closed** (`closedAt` set), so `/groups/final-demo` shows the Closed banner immediately. `.devcontainer/post-create.sh` runs it automatically when a Codespace is created, after `npm ci` has applied the migrations, so it must be safe to run twice: it deletes `final-demo` if present (participants, expenses and activities go with it in cascade), then recreates everything with fixed ids in one transaction. It writes with Prisma directly, not through `createExpense`, so the closed-group check does not block it.

**Planned tests** (Jest unit tests with a mocked `prisma`):
- closing an open group sets `closedAt` and logs `CLOSE_GROUP`; closing an already closed group fails;
- reopening a closed group clears `closedAt` and logs `REOPEN_GROUP`;
- create, update and delete in a closed group are rejected with `FORBIDDEN`, and no expense or activity is written;
- update and delete with a `groupId` that differs from the expense's group are rejected;
- a due recurring expense in a closed group is skipped and its link is not advanced, while an open group still gets its occurrence.

## 5. Test results

Run on 2026-12-02 in the Codespace. Unit tests are in `src/lib/api.test.ts` (`closeGroup`, `reopenGroup`, `expense writes to a closed group`, `createRecurringExpenses with a closed group`) and `src/trpc/routers/groups/expenses/closed-group.test.ts` (`expense procedures on a closed group`). Jest runs every test twice, once per timezone project (`America/Los_Angeles`, `Pacific/Auckland`); each one passed in both. Manual steps start from `npm run seed:demo`, which leaves `/groups/final-demo` closed.

| Requirement | Test (unit test name or manual steps) | Result |
|---|---|---|
| FR-01 Close | Unit: `closeGroup sets closedAt on an open group and logs CLOSE_GROUP in the same transaction`; `closeGroup fails on a group that is already closed, and logs nothing`. | pass |
| FR-01 Close (UI) | Manual: open `/groups/final-demo`, click "Reopen group" in the banner; go to Settings (`/groups/final-demo/edit`), click "Close group" in the "Close group" card, then "Confirm". Expected: the popover closes, the "Closed" banner appears with today's date, the "Close group" card disappears, and the Activity page shows "Group closed by …". | pass (manual) |
| FR-02 Reopen | Unit: `reopenGroup clears closedAt on a closed group and logs REOPEN_GROUP`; `reopenGroup fails on a group that is not closed, and logs nothing`. | pass |
| FR-02 Reopen (UI) | Manual: on `/groups/final-demo` (closed), click "Reopen group" in the banner. Expected: the banner disappears, the "+" (create expense) button, the "Mark as paid" links on the Balances page and the expense form's Save and Delete buttons come back, and the Activity page shows "Group reopened by …". | pass (manual) |
| FR-03 Server rejection | Unit: `expense procedures on a closed group groups.expenses.create / update / delete is rejected with FORBIDDEN and writes nothing` (3 tests, real `src/lib/api.ts` over a mocked prisma); `expense writes to a closed group createExpense / updateExpense / deleteExpense throws GroupClosedError and writes no expense or activity` (3 tests); `does not turn other errors into FORBIDDEN`. | pass |
| FR-03 Server rejection (HTTP) | Manual, run once against the dev server and the real database: `POST /api/trpc/groups.expenses.create?batch=1` and `groups.expenses.delete` on the closed `final-demo` group returned HTTP 403, code `FORBIDDEN`, message "This group is closed. Reopen it to add, edit or delete expenses."; afterwards the group still had 4 expenses and no new expense activity. | pass |
| FR-03 Ownership check | Unit: `expense writes to a closed group updateExpense rejects an expense that belongs to another group`; `… deleteExpense rejects an expense that belongs to another group`. | pass |
| FR-03 Toast (UI) | Manual: reopen `final-demo`, open the create form (`/groups/final-demo/expenses/create`) in a second tab, close the group from the first tab, then fill in and submit the form in the second tab. Expected: a red toast "Could not save the expense" / "This group is closed. Reopen it to add, edit or delete expenses.", no navigation, and no new expense in the list. Repeat with an expense's edit page (Save, and Delete → Yes). | pass (manual) |
| FR-04a Banner | Manual: open `/groups/final-demo`, then the Expenses, Balances, Information, Stats, Activity and Settings tabs. Expected: on every page, under the header, a "Closed" card "This group was closed on <date>. Expenses can no longer be added, edited or deleted." with a "Reopen group" button. | pass (manual) |
| FR-04b Hidden actions | Manual: with `final-demo` closed: the Expenses page shows no "+" button (and no "Create from receipt" button when that feature is on); the Balances page shows no "Mark as paid" links; clicking an expense opens its form with Save disabled and no Delete button. Opening `/groups/final-demo/expenses/create` directly shows the form with Create disabled (and the server refuses the call, see FR-03). | pass (manual) |
| FR-04b Open group unchanged | Unit: `expense writes to a closed group createExpense / updateExpense / deleteExpense still writes to an open group`; `expense procedures on a closed group groups.expenses.create / update / delete still succeeds on an open group`. | pass |
| FR-05 Recurring | Unit: `createRecurringExpenses with a closed group skips the due recurring expense of a closed group and leaves its link alone, while an open group gets its occurrence`. | pass |
| NFR-01 No regression | `npm test`: 44 suites, 550 tests passed (including the 20 new tests above, twice each). `npm run check-types`: no errors. `npm run lint`: exit code 0, no errors, and the same warnings as before the change (none in new code). The existing `updateExpense` and `createRecurringExpenses` tests pass unchanged. `npm run seed:demo` run three times in a row: exit code 0 each time, the group always ends with 3 participants, 4 expenses and `closedAt` set. | pass |

To check that the unit tests can fail, the closed-group filter in `createRecurringExpenses` and the `FORBIDDEN` mapping were removed temporarily: the FR-05 test and the three FR-03 procedure tests failed, and passed again once the code was restored.
