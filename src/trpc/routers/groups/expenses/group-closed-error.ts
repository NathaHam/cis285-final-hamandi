import { GroupClosedError } from '@/lib/api'
import { TRPCError } from '@trpc/server'

/**
 * Runs an expense write and turns a `GroupClosedError` into a `FORBIDDEN`
 * TRPCError, so that clients get the reason instead of an internal error.
 * Any other error is rethrown unchanged.
 */
export async function forbidIfGroupClosed<T>(write: () => Promise<T>) {
  try {
    return await write()
  } catch (error) {
    if (error instanceof GroupClosedError)
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: error.message,
        cause: error,
      })
    throw error
  }
}
