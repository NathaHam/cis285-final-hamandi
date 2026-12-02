/**
 * Demo data for feature F1 "Close a group" (docs/final/feature-plan.md).
 *
 *   npm run seed:demo
 *
 * Creates, or resets, the group `final-demo` with 3 participants and a few
 * expenses, and leaves it closed, so that /groups/final-demo shows the
 * "Closed" banner right away.
 *
 * `.devcontainer/post-create.sh` runs it with `set -e` when a Codespace is
 * created, so it must be safe to run any number of times: everything is
 * deleted and recreated with fixed ids in a single transaction.
 *
 * It writes with Prisma directly rather than through `createExpense`, which
 * would refuse to write to a closed group.
 */
import 'dotenv/config'
import { prisma } from '../src/lib/prisma'

const GROUP_ID = 'final-demo'

const participants = [
  { id: 'final-demo-alice', name: 'Alice' },
  { id: 'final-demo-bob', name: 'Bob' },
  { id: 'final-demo-chloe', name: 'Chloe' },
]
const [alice, bob, chloe] = participants
const everyone = participants.map(({ id }) => id)

// Amounts are in minor units (cents). Split evenly between `paidFor`.
const expenses = [
  {
    id: 'final-demo-expense-1',
    title: 'Groceries',
    amount: 8550,
    expenseDate: new Date(Date.UTC(2026, 10, 20)),
    paidById: alice.id,
    paidFor: everyone,
  },
  {
    id: 'final-demo-expense-2',
    title: 'Train tickets',
    amount: 12000,
    expenseDate: new Date(Date.UTC(2026, 10, 22)),
    paidById: bob.id,
    paidFor: everyone,
  },
  {
    id: 'final-demo-expense-3',
    title: 'Museum',
    amount: 3600,
    expenseDate: new Date(Date.UTC(2026, 10, 23)),
    paidById: chloe.id,
    paidFor: [alice.id, chloe.id],
  },
  {
    id: 'final-demo-expense-4',
    title: 'Dinner',
    amount: 9000,
    expenseDate: new Date(Date.UTC(2026, 10, 24)),
    paidById: alice.id,
    paidFor: everyone,
  },
]

async function main() {
  await prisma.$transaction(async (tx) => {
    // Participants, expenses (and their splits) and activities are deleted
    // with the group in cascade. `deleteMany` does not fail when it is absent.
    await tx.group.deleteMany({ where: { id: GROUP_ID } })

    await tx.group.create({
      data: {
        id: GROUP_ID,
        name: 'Final demo: weekend trip',
        information:
          'Demo group for the "Close a group" feature. It is closed: reopen it from the banner to add, edit or delete expenses.',
        currency: '$',
        currencyCode: 'USD',
        participants: { createMany: { data: participants } },
      },
    })

    for (const { paidFor, ...expense } of expenses) {
      await tx.expense.create({
        data: {
          ...expense,
          groupId: GROUP_ID,
          paidFor: {
            createMany: {
              data: paidFor.map((participantId) => ({
                participantId,
                shares: 1,
              })),
            },
          },
        },
      })
      await tx.activity.create({
        data: {
          id: `${expense.id}-created`,
          groupId: GROUP_ID,
          activityType: 'CREATE_EXPENSE',
          participantId: expense.paidById,
          expenseId: expense.id,
          data: expense.title,
        },
      })
    }

    await tx.group.update({
      where: { id: GROUP_ID },
      data: { closedAt: new Date() },
    })
    await tx.activity.create({
      data: {
        id: 'final-demo-closed',
        groupId: GROUP_ID,
        activityType: 'CLOSE_GROUP',
        participantId: alice.id,
      },
    })
  })

  console.log(
    `Demo group "${GROUP_ID}" reset: ${participants.length} participants, ${expenses.length} expenses, closed. Open /groups/${GROUP_ID}`,
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
