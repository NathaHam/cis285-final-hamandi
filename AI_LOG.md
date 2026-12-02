# AI Log – CIS 285 Final Project (Nathanael Hamandi)

Tools used: Claude Code (in the Codespace) for code and documents, Claude (chat) for step-by-step guidance and review, ChatGPT for the plan review.

## Step 1 – Setup
- Tool: Claude (chat)
- Use: guidance for creating the repository from the template, opening the Codespace, and fixing an HTTP 401 error on port 3000 (solved by setting the port visibility to Public).
- Result: app running, group with 3 participants and one $60 expense, balances correct; `npm test` 510/510 passed; branch feature/hamandi-final created.

## Step 2A – Existing architecture and data model
- Tool: Claude Code
- Prompt:
```text
You are working in my copy of Spliit (Next.js, React, TypeScript, tRPC, Prisma 7, PostgreSQL), on the current branch feature/hamandi-final. Do not create branches, do not commit or push, do not modify .devcontainer/, prisma/migrations/ or any existing source file. Only create the three files listed below.

Task: document the EXISTING system (not a new feature), reverse-engineered from the actual code.

1. design/final/data-model.puml — a PlantUML class diagram built from prisma/schema.prisma:
   - every model (Group, Participant, Expense, ExpensePaidFor, Category, ExpenseDocument, RecurringExpenseLink, Activity) with its main fields and their types (mark optional fields with ?)
   - the enums SplitMode, RecurrenceRule and ActivityType with all their values
   - every relationship declared with @relation, with correct multiplicities (for example Group "1" -- "0..*" Expense). Be careful with: an Expense has one payer (paidBy) and many ExpensePaidFor rows; Category is optional for an Expense; ExpenseDocument.expenseId is optional; an Expense has at most one RecurringExpenseLink. Fields that only store an id without a @relation (Activity.participantId, Activity.expenseId, RecurringExpenseLink.groupId) must NOT be drawn as relationships; add a note explaining this.

2. design/final/architecture.puml — a PlantUML component diagram of the existing layers:
   - the browser, the Next.js pages and components (src/app/, src/components/)
   - the tRPC client (src/trpc/client.tsx), the HTTP endpoint src/app/api/trpc/[trpc]/route.ts, and the routers in src/trpc/routers/ (groups, expenses, balances, stats, activities, categories)
   - the shared logic in src/lib/ (api.ts, schemas.ts with zod validation, balances.ts, totals.ts) and src/lib/prisma.ts
   - Prisma Client and the PostgreSQL database
   - arrows showing which layer calls which, with short labels

3. docs/final/feature-plan.md containing ONLY this first section, in English:
   # Feature plan: (to be decided)
   ## 1. Existing system
   - Architecture: one paragraph explaining design/final/architecture.puml
   - Data model: one paragraph explaining design/final/data-model.puml
   - Request trace "add an expense": from the React form to the database, step by step, naming the actual files and functions (form component, tRPC mutation, procedure, zod schema, function in src/lib/api.ts, Prisma calls, Activity logging)

Read the real files to confirm every name before writing it; do not guess. Check that both .puml files are syntactically valid PlantUML (use a local plantuml jar if one is available, otherwise review them carefully). At the end, list the files you created and anything you were unsure about.
```
- Result: created design/final/data-model.puml (8 models, 3 enums, 9 relations with multiplicities, note on id-only fields), design/final/architecture.puml (browser → pages/components → tRPC client → API route → routers → src/lib → Prisma → PostgreSQL) and section 1 of docs/final/feature-plan.md (request trace "add an expense" in 9 steps). The AI corrected my prompt: expenses, balances, stats and activities are sub-routers of groups. No Java in the Codespace, so the diagrams were checked by hand, then rendered and reviewed outside the Codespace.

## Step 2B – Feature plan
- Tool: Claude Code
- Prompt:
```text
Continue on the current branch feature/hamandi-final. Do not create branches, do not commit or push, and do not change any source code yet: this step is planning only.

I chose feature F1 "Close a group". Minimum behavior from the assignment: a "Close group" / "Reopen group" button; while a group is closed, the server rejects new, edited or deleted expenses, and the group pages show a "Closed" banner.

Inspect the code first (src/lib/api.ts: createExpense, updateExpense, deleteExpense, createRecurringExpenses, scheduleGroupDeletion, restoreGroup; src/trpc/routers/groups/ and groups/expenses/; src/lib/schemas.ts; the group pages in src/app/groups/[groupId]/ including the layout, header and edit page; messages/en-US.json; prisma/schema.prisma). Follow the existing pattern of Group.deleteAt + scheduleGroupDeletion/restoreGroup.

Then complete docs/final/feature-plan.md: replace the title with "# Feature plan: Close a group" and keep section 1 unchanged. Add:

## 2. Existing code I will change
Every file involved, each with one sentence on what it does today and what will change.

## 3. Requirements
- FR-01 to FR-05 (3 to 5 requirements), each with an acceptance criterion in Given / When / Then form. Cover: closing, reopening, server rejection of create/update/delete on a closed group (with a clear error message), the Closed banner and hidden or disabled expense actions, and no recurring expense being generated for a closed group.
- NFR-01: existing features and all existing tests keep working.
- Out of scope: what will not be built (for example permissions on who may close, closing as a soft delete, notifications).

## 4. Design
- Database: the new field on Group (for example closedAt DateTime?), any new ActivityType values, and the migration name (for example add_group_closed). New migration only, never edit old ones.
- API: the new or changed tRPC procedures with their zod input validation, and where the "group is closed" check lives so that it cannot be bypassed (server side, in src/lib/api.ts).
- UI: which pages and components change, with a short text sketch of the banner and the button.
- Sequence diagram: create design/final/sequence.puml, a PlantUML sequence diagram of "add an expense to a closed group is rejected" (UI -> tRPC procedure -> api.ts -> Prisma -> back to the UI with the error), plus the close action if it fits.

Keep the whole document about 2 to 3 pages. Name only files and functions that really exist, or mark them as new. At the end, list what you created and anything uncertain.
```
- Result: sections 2–4 of docs/final/feature-plan.md and design/final/sequence.puml. The AI found that expense save/delete errors are not shown to the user today (toast handling added to the plan) and that getExpense ignores groupId (the closed check uses the expense's real group). My decisions: keep the existing catch-up of recurring expenses on reopen, use FORBIDDEN like delete.procedure.ts, put Close in the settings page and Reopen in the banner and settings, accept the documented race between the check and the write.


## Step 2C – Review of the plan by a second AI
- Tool: ChatGPT (GitHub connector, read-only)
- Prompt: review docs/final/feature-plan.md and design/final/sequence.puml against the real code; list issues with high/medium/low importance; no commits.
- Result: 12 findings. Accepted: ownership check on update/delete (existingExpense.groupId), close/reopen in one transaction, FR-04 split into scenarios 4a/4b with direct URL access, a list of planned tests, recurring links not advanced while closed, full file paths, authorization and closedAt/deleteAt sentences, a note in the sequence diagram. Rejected: database row locking for the close/save race (disproportionate for this project; the limitation stays documented), the remark that the schema lacks closedAt (expected, it is a plan), and the seed idempotency remark (already in the plan).

## Step 3 – Implementation
- Tool: Claude Code
- Prompt: 
'''You are working in a GitHub Codespace on my copy of Spliit (Next.js, TypeScript, tRPC, Prisma 7, PostgreSQL), on the current branch feature/hamandi-final. Do not create branches. Do not commit or push.

Read docs/final/feature-plan.md and design/final/sequence.puml, then inspect the files the plan lists. Implement feature F1 "Close a group" exactly as planned (FR-01 to FR-05, NFR-01, section 4 Design, Demo data, Planned tests):
- Follow existing patterns: tRPC procedures in src/trpc/routers, zod validation, shadcn/ui components, UI text in messages/en-US.json. Model close/reopen on scheduleGroupDeletion / restoreGroup and the close button on delete-group-button.tsx.
- Update prisma/schema.prisma and create the migration yourself with: npx prisma migrate dev --name add_group_closed. Never edit or delete existing migrations. Do not modify .devcontainer/.
- Enforce the rule on the server in src/lib/api.ts (assertGroupOpen, the ownership check on update/delete, closeGroup/reopenGroup in one prisma.$transaction, the createRecurringExpenses filter), and map GroupClosedError to TRPCError FORBIDDEN in the three expense procedures.
- Write the Jest unit tests listed in "Planned tests" (at least 3, *.test.ts next to the code, mocked prisma like the existing src/lib/api.test.ts), run them and make them pass.
- Add an idempotent "seed:demo" script in package.json (prisma/seed-demo.ts, run with tsx) that resets and creates a demo group with id "final-demo", 3 participants and a few expenses, and leaves the group closed. Reuse the project's existing Prisma client setup. .devcontainer/post-create.sh runs it automatically in a fresh Codespace with "set -e", so it must never fail: run "npm run seed:demo" twice yourself to prove it.

Then run npm test, npm run check-types and npm run lint. Fix any problem you caused; do not change unrelated code. Report what you changed and the real results. Do not claim a test passed unless you ran it.

Finally, add a "## 5. Test results" section to docs/final/feature-plan.md: a table with columns Requirement, Test (unit test name or manual steps), Result (pass/fail), covering FR-01 to FR-05 and NFR-01. For UI behavior you cannot test automatically (banner, hidden buttons, toast), write the manual steps and mark the result "to verify manually". List the files I need to commit.'''
- Result: F1 implemented (migration add_group_closed, server checks in src/lib/api.ts, groups.close/reopen procedures, FORBIDDEN mapping, banner, Close card, error toast, seed:demo). npm test 550/550 (20 new tests), check-types and lint pass, seed:demo run 3 times. The AI checked that the tests really fail by temporarily removing the recurring filter and the FORBIDDEN mapping (4 tests failed, then passed again). I verified the UI manually in the browser.

## Step 4 – Delivery
- Tool: Claude (chat)
- Use: help writing the pull request description and the README section, and checking the order of the delivery steps (PR, merge, fresh Codespace check on main, video).