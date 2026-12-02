import { TRPCClientError } from '@trpc/client'

/**
 * The description of the toast shown when saving or deleting an expense
 * fails: the closed-group message for a `FORBIDDEN` error (see
 * `forbidIfGroupClosed`), a generic one otherwise.
 */
export function expenseErrorDescription(
  error: unknown,
  t: (key: 'groupClosed' | 'description') => string,
) {
  return error instanceof TRPCClientError && error.data?.code === 'FORBIDDEN'
    ? t('groupClosed')
    : t('description')
}
