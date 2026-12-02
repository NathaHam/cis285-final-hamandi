# AI Log – CIS 285 Final Project (Nathanael Hamandi)

Tools used: Claude Code (in the Codespace) for code and documents, Claude (chat) for step-by-step guidance and review, ChatGPT for the plan review.

## Step 1 – Setup
- Tool: Claude (chat)
- Use: guidance for creating the repository from the template, opening the Codespace, and fixing an HTTP 401 error on port 3000 (solved by setting the port visibility to Public).
- Result: app running, group with 3 participants and one $60 expense, balances correct; `npm test` 510/510 passed; branch feature/hamandi-final created.

## Step 2A – Existing architecture and data model
- Tool: Claude Code
- Prompt:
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
- Result: created design/final/data-model.puml (8 models, 3 enums, 9 relations with multiplicities, note on id-only fields), design/final/architecture.puml (browser → pages/components → tRPC client → API route → routers → src/lib → Prisma → PostgreSQL) and section 1 of docs/final/feature-plan.md (request trace "add an expense" in 9 steps). The AI corrected my prompt: expenses, balances, stats and activities are sub-routers of groups. No Java in the Codespace, so the diagrams were checked by hand, then rendered and reviewed outside the Codespace.