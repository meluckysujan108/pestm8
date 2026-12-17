import { useCallback } from 'react'
import { useConvex } from 'convex/react'
import { api } from '../../convex/_generated/api'
import type { MapStreet } from '../../convex/lib/geoapify'

export type { MapStreet }

/**
 * The street lookups behind the address forms: Convex's `addressLookup`
 * actions, which ask Geoapify with the deployment's key
 * (convex/lib/geoapify.ts). Passed in rather than imported, so the rules in
 * addressLookup.ts and addressVerify.ts are tested without a backend.
 */
export type SuggestReply =
  { status: 'ok'; streets: Array<MapStreet> } | { status: 'unavailable' }

export type CheckReply =
  | { status: 'ok'; streets: Array<MapStreet>; areas: Array<string> }
  | { status: 'unavailable' }

export type SuggestStreets = (args: {
  street: string
  biasState?: string
}) => Promise<SuggestReply | null>

export type CheckStreet = (args: {
  street: string
  suburb: string
  state?: string
}) => Promise<CheckReply | null>

/**
 * Set in localStorage, under a test runner only, to the reply the suggest
 * action should give: the lookup goes over the Convex socket, which a spec
 * cannot answer with `page.route`, and the e2e deployment has no Geoapify
 * key on purpose. Ignored in a browser nobody is driving.
 */
export const SUGGEST_REPLY_UNDER_AUTOMATION_KEY = 'pestm8:address-suggest-reply'

function replyUnderAutomation(): SuggestReply | null {
  if (typeof navigator === 'undefined' || !navigator.webdriver) return null
  try {
    const raw = localStorage.getItem(SUGGEST_REPLY_UNDER_AUTOMATION_KEY)
    return raw ? (JSON.parse(raw) as SuggestReply) : null
  } catch {
    return null
  }
}

/**
 * The client from context, read without `useAction`: that throws outside a
 * ConvexProvider, and the forms are also drawn without one (render tests).
 * With no client there is nothing to ask, which reads as unavailable.
 */
export function useSuggestStreets(): SuggestStreets {
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  return useCallback<SuggestStreets>(
    (args) => {
      const given = replyUnderAutomation()
      if (given) return Promise.resolve(given)
      return convex
        ? convex.action(api.addressLookup.suggest, args)
        : Promise.resolve(null)
    },
    [convex],
  )
}

export function useCheckStreet(): CheckStreet {
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  return useCallback<CheckStreet>(
    (args) =>
      convex
        ? convex.action(api.addressLookup.check, args)
        : Promise.resolve(null),
    [convex],
  )
}

/**
 * The reply, or 'no-answer' when none came within `timeoutMs` or `signal`
 * was aborted (a slow socket on one bar reads as no signal), or
 * 'unavailable' when the call itself failed: the server answered, and said
 * no. Never throws.
 *
 * A Convex call cannot be called off; one given up on is left to land
 * unread.
 */
export async function askWithin<T extends { status: string }>(
  call: () => Promise<T | null>,
  opts: { timeoutMs: number; signal?: AbortSignal },
): Promise<T | { status: 'unavailable' } | 'no-answer'> {
  if (opts.signal?.aborted) return 'no-answer'
  let giveUp: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const stop = new Promise<'no-answer'>((resolve) => {
    giveUp = setTimeout(() => resolve('no-answer'), opts.timeoutMs)
    onAbort = () => resolve('no-answer')
    opts.signal?.addEventListener('abort', onAbort)
  })
  const reply = call().then(
    (answer) => answer ?? ({ status: 'unavailable' } as const),
    () => ({ status: 'unavailable' }) as const,
  )
  try {
    return await Promise.race([reply, stop])
  } finally {
    clearTimeout(giveUp)
    if (onAbort) opts.signal?.removeEventListener('abort', onAbort)
  }
}
