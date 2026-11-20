import { formatTime } from '../lib/time'
import type { ActivityEntry, ActivityType } from '../lib/types'

const META: Record<ActivityType, { icon: string; title: string; cls: string }> = {
  BID_SUBMITTED: { icon: '₹', title: 'Bid submitted', cls: 'bg-indigo-100 text-indigo-700' },
  TIME_EXTENDED: { icon: '⏱', title: 'Time extended', cls: 'bg-amber-100 text-amber-700' },
  AUCTION_STARTED: { icon: '▶', title: 'Auction started', cls: 'bg-emerald-100 text-emerald-700' },
  AUCTION_CLOSED: { icon: '■', title: 'Auction closed', cls: 'bg-slate-200 text-slate-700' },
  AUCTION_FORCE_CLOSED: { icon: '⛔', title: 'Force closed', cls: 'bg-rose-100 text-rose-700' },
}

export function ActivityLog({ entries }: { entries: ActivityEntry[] }) {
  if (entries.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-500">No activity yet.</p>
  }
  return (
    <ol className="relative space-y-4 border-l border-slate-200 pl-6">
      {entries.map((e) => {
        const m = META[e.type]
        return (
          <li key={e.id} className="relative">
            <span
              className={`absolute -left-[35px] flex h-6 w-6 items-center justify-center rounded-full text-xs ring-4 ring-white ${m.cls}`}
              aria-hidden
            >
              {m.icon}
            </span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="text-sm font-medium text-slate-800">{m.title}</p>
              <time className="text-xs tabular-nums text-slate-500" dateTime={e.createdAt}>
                {formatTime(e.createdAt)}
              </time>
            </div>
            {e.type === 'TIME_EXTENDED' && e.oldCloseAt && e.newCloseAt && (
              <p className="mt-0.5 text-sm tabular-nums text-amber-700">
                {formatTime(e.oldCloseAt)} → <strong>{formatTime(e.newCloseAt)}</strong>
              </p>
            )}
            <p className="mt-0.5 text-sm text-slate-600">{e.reason}</p>
          </li>
        )
      })}
    </ol>
  )
}
