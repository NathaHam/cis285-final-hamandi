import { deleteExpense } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { forbidIfGroupClosed } from '@/trpc/routers/groups/expenses/group-closed-error'
import { z } from 'zod'

export const deleteGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      participantId: z.string().optional(),
    }),
  )
  .mutation(async ({ input: { expenseId, groupId, participantId } }) => {
    await forbidIfGroupClosed(() =>
      deleteExpense(groupId, expenseId, participantId),
    )
    return {}
  })
