import { prisma } from '@/lib/prisma'
import { expenseFormSchema } from '@/lib/schemas'
import { createTRPCRouter } from '@/trpc/init'
import { createGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/create.procedure'
import { deleteGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/delete.procedure'
import { updateGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/update.procedure'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

// Feature F1 "Close a group" (docs/final/feature-plan.md, FR-03): the three
// expense procedures, running the real `src/lib/api.ts` over a mocked prisma.
// A relative path: jest.mock is not rewritten like the `@/` imports.
jest.mock('../../../../lib/prisma', () => ({
  prisma: {
    activity: { create: jest.fn() },
    expense: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    group: { findUnique: jest.fn() },
  },
}))

// nanoid is an ES module too (see `src/lib/api.test.ts`).
let mockIdCount = 0
jest.mock('../../../../lib/random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

// `src/trpc/init.ts` loads superjson, an ES module Jest cannot require. The
// transformer only matters over HTTP, not for a server-side caller.
jest.mock('../../../init', () => {
  const { initTRPC } = jest.requireActual('@trpc/server')
  const t = initTRPC.create()
  return { createTRPCRouter: t.router, baseProcedure: t.procedure }
})

const caller = createTRPCRouter({
  create: createGroupExpenseProcedure,
  update: updateGroupExpenseProcedure,
  delete: deleteGroupExpenseProcedure,
}).createCaller({})

// Valid for `expenseFormSchema`, so the call reaches `src/lib/api.ts`.
const expenseFormValues: z.input<typeof expenseFormSchema> = {
  expenseDate: '2026-12-01',
  title: 'Dinner',
  category: 0,
  amount: 3000,
  paidBy: 'participant-1',
  paidFor: [{ participant: 'participant-1', shares: 1 }],
  splitMode: 'EVENLY',
  saveDefaultSplittingOptions: false,
  isReimbursement: false,
  documents: [],
  recurrenceRule: 'NONE',
}

function mockGroup({ closedAt }: { closedAt: Date | null }) {
  jest.mocked(prisma.group.findUnique).mockResolvedValue({
    id: 'group-1',
    closedAt,
    participants: [{ id: 'participant-1' }],
  } as never)
  jest.mocked(prisma.expense.findUnique).mockResolvedValue({
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Dinner',
    expenseDate: new Date(Date.UTC(2026, 11, 1)),
    recurrenceRule: 'NONE',
    paidFor: [],
    documents: [],
    recurringExpenseLink: null,
  } as never)
  jest
    .mocked(prisma.expense.create)
    .mockResolvedValue({ id: 'expense-2' } as never)
  jest
    .mocked(prisma.expense.update)
    .mockResolvedValue({ id: 'expense-1' } as never)
}

const calls = [
  [
    'groups.expenses.create',
    () => caller.create({ groupId: 'group-1', expenseFormValues }),
  ],
  [
    'groups.expenses.update',
    () =>
      caller.update({
        groupId: 'group-1',
        expenseId: 'expense-1',
        expenseFormValues,
      }),
  ],
  [
    'groups.expenses.delete',
    () => caller.delete({ groupId: 'group-1', expenseId: 'expense-1' }),
  ],
] as const

describe('expense procedures on a closed group', () => {
  beforeEach(() => jest.clearAllMocks())

  it.each(calls)(
    '%s is rejected with FORBIDDEN and writes nothing',
    async (_, call) => {
      mockGroup({ closedAt: new Date(Date.UTC(2026, 11, 2)) })

      const error = await call().catch((error: unknown) => error)

      expect(error).toBeInstanceOf(TRPCError)
      expect(error).toMatchObject({
        code: 'FORBIDDEN',
        message:
          'This group is closed. Reopen it to add, edit or delete expenses.',
      })
      expect(prisma.activity.create).not.toHaveBeenCalled()
      expect(prisma.expense.create).not.toHaveBeenCalled()
      expect(prisma.expense.update).not.toHaveBeenCalled()
      expect(prisma.expense.delete).not.toHaveBeenCalled()
    },
  )

  it.each(calls)('%s still succeeds on an open group', async (_, call) => {
    mockGroup({ closedAt: null })

    await expect(call()).resolves.toBeDefined()
    expect(prisma.activity.create).toHaveBeenCalledTimes(1)
  })

  it('does not turn other errors into FORBIDDEN', async () => {
    jest.mocked(prisma.group.findUnique).mockResolvedValue(null)

    const error = await calls[0][1]().catch((error: unknown) => error)

    expect(error).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' })
  })
})
