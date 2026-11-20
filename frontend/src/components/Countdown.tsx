import { formatCountdown, liveStatus, useNow } from '../lib/time'

interface Props {
  bidStartAt: string
  currentCloseAt: string
  forcedCloseAt: string
  triggerWindowMin: number
  size?: 'sm' | 'lg'
}

/** Live countdown to the current close; highlights the trigger window. */
export function Countdown({ bidStartAt, currentCloseAt, forcedCloseAt, triggerWindowMin, size = 'sm' }: Props) {
  const now = useNow()
  const status = liveStatus({ bidStartAt, currentCloseAt, forcedCloseAt }, now)
  const closeMs = Date.parse(currentCloseAt)
  const big = size === 'lg'

  if (status === 'SCHEDULED') {
    return (
      <span className={big ? 'text-2xl font-semibold tabular-nums text-slate-500' : 'text-xs tabular-nums text-slate-500'}>
        opens in {formatCountdown(Date.parse(bidStartAt) - now)}
      </span>
    )
  }
  if (status !== 'ACTIVE') {
    return <span className={big ? 'text-2xl font-semibold text-slate-400' : 'text-xs text-slate-400'}>ended</span>
  }

  const left = closeMs - now
  const inWindow = left <= triggerWindowMin * 60_000
  const color = left <= 60_000 ? 'text-rose-600' : inWindow ? 'text-amber-600' : 'text-emerald-700'
  return (
    <span className={`tabular-nums font-semibold ${color} ${big ? 'text-4xl tracking-tight' : 'text-xs'}`}>
      {formatCountdown(left)}
      {!big && inWindow && <span className="ml-1 font-normal">· in window</span>}
    </span>
  )
}
