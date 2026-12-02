'use client'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useToast } from '@/components/ui/use-toast'
import { Group } from '@/generated/prisma/client'
import { useActiveUser } from '@/lib/hooks'
import { trpc } from '@/trpc/client'
import { Loader2, Lock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

type Props = {
  group: Group
}

export function CloseGroupButton({ group }: Props) {
  const { mutateAsync } = trpc.groups.close.useMutation()
  const utils = trpc.useUtils()
  const t = useTranslations('CloseGroupButton')
  const { toast } = useToast()
  const activeUserId = useActiveUser(group.id)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button title={t('title')} variant="secondary" type="button">
          <Lock className="w-4 h-4 mr-2" /> {t('title')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start">
        <form
          className="[&_p]:text-sm flex flex-col gap-3"
          onSubmit={async (event) => {
            event.preventDefault()
            // The popover is portaled out of the group form in the DOM, but
            // React still bubbles the submit event up to it.
            event.stopPropagation()
            if (isSubmitting) return
            setIsSubmitting(true)
            try {
              await mutateAsync({
                groupId: group.id,
                participantId: activeUserId ?? undefined,
              })
              setOpen(false)
              await utils.groups.invalidate()
            } catch {
              toast({
                title: t('ErrorToast.title'),
                description: t('ErrorToast.description'),
                variant: 'destructive',
              })
            } finally {
              setIsSubmitting(false)
            }
          }}
        >
          <p className="font-semibold">{t('confirmTitle')}</p>
          <p>{t('description')}</p>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {t('confirm')}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
