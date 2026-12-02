'use client'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useToast } from '@/components/ui/use-toast'
import { useActiveUser } from '@/lib/hooks'
import { formatDate } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { Loader2, LockOpen } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { useCurrentGroup } from './current-group-context'

export const ClosedGroupNotice = () => {
  const { group, groupId } = useCurrentGroup()
  const t = useTranslations('ClosedGroupNotice')
  const locale = useLocale()
  const { toast } = useToast()
  const activeUserId = useActiveUser(groupId)
  const { mutateAsync } = trpc.groups.reopen.useMutation()
  const utils = trpc.useUtils()
  const [isReopening, setIsReopening] = useState(false)

  if (!group?.closedAt) return null

  const reopen = async () => {
    setIsReopening(true)
    try {
      await mutateAsync({
        groupId: group.id,
        participantId: activeUserId ?? undefined,
      })
      await utils.groups.invalidate()
    } catch {
      toast({
        title: t('ErrorToast.title'),
        description: t('ErrorToast.description'),
        variant: 'destructive',
      })
    } finally {
      setIsReopening(false)
    }
  }

  return (
    <Card className="mb-4" data-testid="closed-group-notice">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {t('description', {
            date: formatDate(group.closedAt, locale, { dateStyle: 'long' }),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="secondary" onClick={reopen} disabled={isReopening}>
          {isReopening ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <LockOpen className="w-4 h-4 mr-2" />
          )}
          {t('reopen')}
        </Button>
      </CardContent>
    </Card>
  )
}
