import {
  closeGroup,
  createExpense,
  deleteExpense,
  getGroupExpenses,
  GroupClosedError,
  reopenGroup,
  updateExpense,
} from './api'
import { prisma } from './prisma'
import { ExpenseFormValues } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    activity: { create: jest.fn() },
    expense: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    group: { findUnique: jest.fn(), updateMany: jest.fn() },
    recurringExpenseLink: { findMany: jest.fn() },
  },
}))

let mockIdCount = 0
jest.mock('./random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

describe('getGroupExpenses', () => {
  it('copies the documents of a recurring expense to the next occurrence instead of moving them', async () => {
    const document = {
      id: 'document-1',
      url: 'https://example.com/receipt.jpg',
      width: 800,
      height: 600,
      expenseId: 'expense-1',
    }
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule: 'DAILY',
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [
        { expenseId: 'expense-1', participantId: 'participant-1', shares: 1 },
      ],
      documents: [document],
    }

    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      createdAt: new Date(),
    }))
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: jest.fn() },
    }

    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        // An hour ago, so exactly one daily occurrence is due.
        nextExpenseDate: new Date(Date.now() - 60 * 60 * 1000),
        nextExpenseCreatedAt: null,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])

    await getGroupExpenses('group-1')

    expect(createExpense).toHaveBeenCalledTimes(1)
    const { documents } = createExpense.mock.calls[0][0].data
    expect(documents).toEqual({
      createMany: {
        data: [
          {
            id: expect.any(String),
            url: document.url,
            width: document.width,
            height: document.height,
          },
        ],
      },
    })
    // Reusing the id would point the existing document at the new expense
    // and take it away from the expense it was uploaded for.
    expect(documents.createMany.data[0].id).not.toBe(document.id)
  })
})

describe('createRecurringExpenses', () => {
  const day = (date: Date) => date.toISOString().slice(0, 10)

  function setUp({
    recurrenceRule,
    expenseDate,
    nextExpenseDate,
    anchorDay,
  }: {
    recurrenceRule: string | null
    expenseDate: Date
    nextExpenseDate: Date
    anchorDay: number | null
  }) {
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule,
      expenseDate,
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [],
      documents: [],
    }
    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      expenseDate: data.expenseDate,
      createdAt: new Date(),
    }))
    const updateLink = jest.fn()
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: updateLink },
    }
    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        nextExpenseDate,
        nextExpenseCreatedAt: null,
        anchorDay,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])
    return { createExpense, updateLink }
  }

  beforeEach(() => jest.clearAllMocks())

  it.each([null, 'NONE'])(
    'creates nothing and returns when the rule is %p',
    async (recurrenceRule) => {
      const { createExpense } = setUp({
        recurrenceRule,
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: null,
      })

      await getGroupExpenses('group-1')

      expect(createExpense).not.toHaveBeenCalled()
    },
  )

  it('keeps the stored anchor day across a short month', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: 31,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
  })

  it('derives the anchor day of a link created before the column existed', async () => {
    const { createExpense, updateLink } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
    expect(updateLink.mock.calls[0][0].data.anchorDay).toBe(31)
  })

  it('repeats a yearly expense on 29 February in common years', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'YEARLY',
      expenseDate: new Date(Date.UTC(2024, 1, 29)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2026-02-28')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(29)
  })
})

describe('updateExpense', () => {
  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Rent',
    expenseDate: new Date(Date.UTC(2025, 0, 15)),
    recurrenceRule: 'MONTHLY',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
    recurringExpenseLink: {
      id: 'link-1',
      nextExpenseCreatedAt: null,
      nextExpenseDate: new Date(Date.UTC(2025, 1, 15)),
      anchorDay: 15,
    },
  }

  const formValues = (
    overrides: Partial<ExpenseFormValues>,
  ): ExpenseFormValues =>
    ({
      expenseDate: existingExpense.expenseDate,
      title: 'Rent',
      category: 0,
      amount: 1000,
      paidBy: 'participant-1',
      paidFor: [{ participant: 'participant-1', shares: 1 }],
      splitMode: 'EVENLY',
      isReimbursement: false,
      documents: [],
      recurrenceRule: 'MONTHLY',
      ...overrides,
    }) as ExpenseFormValues

  async function linkUpdate(values: ExpenseFormValues) {
    jest.mocked(prisma.group.findUnique).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findUnique)
      .mockResolvedValue(existingExpense as never)
    await updateExpense('group-1', 'expense-1', values)
    return jest.mocked(prisma.expense.update).mock.calls[0][0].data
      .recurringExpenseLink
  }

  beforeEach(() => jest.clearAllMocks())

  it('reschedules the next occurrence from the new expense date', async () => {
    const link = await linkUpdate(
      formValues({ expenseDate: new Date(Date.UTC(2025, 0, 31)) }),
    )

    expect(link).toEqual({
      update: {
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: 31,
      },
      delete: false,
    })
  })

  it('leaves the link alone when neither the date nor the rule changes', async () => {
    const link = await linkUpdate(formValues({ title: 'New rent' }))

    expect(link).toEqual({ delete: false })
  })

  it('only deletes the link when the rule is switched to NONE', async () => {
    const link = await linkUpdate(
      formValues({
        recurrenceRule: 'NONE',
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
      }),
    )

    expect(link).toEqual({ delete: true })
  })

  it('schedules the next occurrence a year later when switching to yearly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'YEARLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2026, 0, 15)),
      anchorDay: 15,
    })
  })

  it('clears the anchor day when switching to weekly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'WEEKLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2025, 0, 22)),
      anchorDay: null,
    })
  })
})

// Feature F1 "Close a group" (docs/final/feature-plan.md).

/** Runs `prisma.$transaction(callback)` against a fake transaction client. */
function mockTransaction({ count }: { count: number }) {
  const tx = {
    group: { updateMany: jest.fn().mockResolvedValue({ count }) },
    activity: { create: jest.fn() },
  }
  jest
    .mocked(prisma.$transaction)
    .mockImplementation((async (callback: (tx: unknown) => unknown) =>
      callback(tx)) as never)
  return tx
}

describe('closeGroup', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sets closedAt on an open group and logs CLOSE_GROUP in the same transaction', async () => {
    const tx = mockTransaction({ count: 1 })

    await closeGroup('group-1', 'participant-1')

    expect(tx.group.updateMany).toHaveBeenCalledWith({
      where: { id: 'group-1', closedAt: null },
      data: { closedAt: expect.any(Date) },
    })
    expect(tx.activity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        groupId: 'group-1',
        activityType: 'CLOSE_GROUP',
        participantId: 'participant-1',
      }),
    })
    // Written through the transaction, not outside it.
    expect(prisma.activity.create).not.toHaveBeenCalled()
  })

  it('fails on a group that is already closed, and logs nothing', async () => {
    const tx = mockTransaction({ count: 0 })

    await expect(closeGroup('group-1')).rejects.toThrow('already closed')

    expect(tx.activity.create).not.toHaveBeenCalled()
    expect(prisma.activity.create).not.toHaveBeenCalled()
  })
})

describe('reopenGroup', () => {
  beforeEach(() => jest.clearAllMocks())

  it('clears closedAt on a closed group and logs REOPEN_GROUP', async () => {
    const tx = mockTransaction({ count: 1 })

    await reopenGroup('group-1', 'participant-1')

    expect(tx.group.updateMany).toHaveBeenCalledWith({
      where: { id: 'group-1', closedAt: { not: null } },
      data: { closedAt: null },
    })
    expect(tx.activity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        groupId: 'group-1',
        activityType: 'REOPEN_GROUP',
        participantId: 'participant-1',
      }),
    })
  })

  it('fails on a group that is not closed, and logs nothing', async () => {
    const tx = mockTransaction({ count: 0 })

    await expect(reopenGroup('group-1')).rejects.toThrow('not closed')

    expect(tx.activity.create).not.toHaveBeenCalled()
  })
})

describe('expense writes to a closed group', () => {
  const values = {
    expenseDate: new Date(Date.UTC(2026, 11, 1)),
    title: 'Dinner',
    category: 0,
    amount: 3000,
    paidBy: 'participant-1',
    paidFor: [{ participant: 'participant-1', shares: 1 }],
    splitMode: 'EVENLY',
    isReimbursement: false,
    documents: [],
    recurrenceRule: 'NONE',
  } as unknown as ExpenseFormValues

  function setUp({ closedAt }: { closedAt: Date | null }) {
    jest.mocked(prisma.group.findUnique).mockResolvedValue({
      id: 'group-1',
      closedAt,
      participants: [{ id: 'participant-1' }],
    } as never)
    jest.mocked(prisma.expense.findUnique).mockResolvedValue({
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Dinner',
      expenseDate: values.expenseDate,
      recurrenceRule: 'NONE',
      paidFor: [],
      documents: [],
      recurringExpenseLink: null,
    } as never)
  }

  function expectNothingWritten() {
    expect(prisma.activity.create).not.toHaveBeenCalled()
    expect(prisma.expense.create).not.toHaveBeenCalled()
    expect(prisma.expense.update).not.toHaveBeenCalled()
    expect(prisma.expense.delete).not.toHaveBeenCalled()
  }

  beforeEach(() => jest.clearAllMocks())

  it.each([
    ['createExpense', () => createExpense(values, 'group-1', 'participant-1')],
    ['updateExpense', () => updateExpense('group-1', 'expense-1', values)],
    ['deleteExpense', () => deleteExpense('group-1', 'expense-1')],
  ])(
    '%s throws GroupClosedError and writes no expense or activity',
    async (_, write) => {
      setUp({ closedAt: new Date(Date.UTC(2026, 11, 2)) })

      await expect(write()).rejects.toBeInstanceOf(GroupClosedError)
      await expect(write()).rejects.toThrow(
        'This group is closed. Reopen it to add, edit or delete expenses.',
      )

      expectNothingWritten()
    },
  )

  it.each([
    ['createExpense', () => createExpense(values, 'group-1'), 'create'],
    [
      'updateExpense',
      () => updateExpense('group-1', 'expense-1', values),
      'update',
    ],
    ['deleteExpense', () => deleteExpense('group-1', 'expense-1'), 'delete'],
  ] as const)('%s still writes to an open group', async (_, write, method) => {
    setUp({ closedAt: null })

    await write()

    expect(prisma.expense[method]).toHaveBeenCalledTimes(1)
    expect(prisma.activity.create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['updateExpense', () => updateExpense('group-2', 'expense-1', values)],
    ['deleteExpense', () => deleteExpense('group-2', 'expense-1')],
  ])(
    '%s rejects an expense that belongs to another group',
    async (_, write) => {
      // group-2 is open, but expense-1 belongs to group-1: the open state of
      // group-2 must not let the caller write to it.
      setUp({ closedAt: null })

      await expect(write()).rejects.toThrow('Invalid expense ID: expense-1')

      expectNothingWritten()
    },
  )
})

describe('createRecurringExpenses with a closed group', () => {
  beforeEach(() => jest.clearAllMocks())

  it('skips the due recurring expense of a closed group and leaves its link alone, while an open group gets its occurrence', async () => {
    const dueLink = (group: string, closedAt: Date | null) => ({
      id: `link-${group}`,
      groupId: group,
      currentFrameExpenseId: `expense-${group}`,
      // An hour ago, so exactly one daily occurrence is due.
      nextExpenseDate: new Date(Date.now() - 60 * 60 * 1000),
      nextExpenseCreatedAt: null,
      anchorDay: null,
      currentFrameExpense: {
        id: `expense-${group}`,
        groupId: group,
        group: { closedAt },
        title: 'Rent',
        amount: 1000,
        categoryId: 0,
        paidById: 'participant-1',
        recurrenceRule: 'DAILY',
        expenseDate: new Date(Date.now() - 25 * 60 * 60 * 1000),
        createdAt: new Date(),
        category: null,
        paidBy: { id: 'participant-1' },
        paidFor: [],
        documents: [],
      },
    })
    const links = [
      dueLink('closed', new Date(Date.UTC(2026, 11, 2))),
      dueLink('open', null),
    ]
    // Stands in for the database: applies the closed-group filter of the
    // query, if the query has one.
    jest
      .mocked(prisma.recurringExpenseLink.findMany)
      .mockImplementation((async ({ where }: any) =>
        links.filter(
          (link) =>
            where.currentFrameExpense?.group?.closedAt !== null ||
            link.currentFrameExpense.group.closedAt === null,
        )) as never)

    const createExpense = jest.fn(async ({ data }) => ({
      ...links[1].currentFrameExpense,
      id: data.id,
      createdAt: new Date(),
    }))
    const updateLink = jest.fn()
    jest.mocked(prisma.$transaction).mockImplementation((async (
      callback: (tx: unknown) => unknown,
    ) =>
      callback({
        expense: { create: createExpense },
        recurringExpenseLink: { update: updateLink },
      })) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])

    await getGroupExpenses('open')

    expect(createExpense).toHaveBeenCalledTimes(1)
    expect(createExpense.mock.calls[0][0].data.groupId).toBe('open')
    expect(updateLink).toHaveBeenCalledTimes(1)
    expect(updateLink.mock.calls[0][0].where.id).toBe('link-open')
  })
})
