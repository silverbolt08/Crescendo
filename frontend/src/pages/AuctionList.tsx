import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Countdown } from '../components/Countdown'
import { buttonCls, ErrorState, Spinner, StatusBadge } from '../components/ui'
import { api } from '../lib/api'
import { useLiveListing } from '../lib/socket'
import { formatDateTime, formatMoney, liveStatus, useNow } from '../lib/time'
import type { AuctionStatus } from '../lib/types'

const FILTERS: { key: 'ALL' | AuctionStatus; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'SCHEDULED', label: 'Scheduled' },
  { key: 'CLOSED', label: 'Closed' },
  { key: 'FORCE_CLOSED', label: 'Force Closed' },
]

export default function AuctionList() {
  const { data, isLoading, error } = useQuery({ queryKey: ['rfqs'], queryFn: api.listRfqs })
  useLiveListing()
  const now = useNow()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('ALL')

  const rows = useMemo(
    () => (data ?? []).map((r) => ({ ...r, status: liveStatus(r, now) })),
    [data, now],
  )
  const visible = filter === 'ALL' ? rows : rows.filter((r) => r.status === filter)
  const count = (k: AuctionStatus) => rows.filter((r) => r.status === k).length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">British Auctions</h1>
          <p className="mt-1 text-sm text-slate-500">
            {count('ACTIVE')} active · {count('SCHEDULED')} scheduled · {count('CLOSED') + count('FORCE_CLOSED')} closed
          </p>
        </div>
        <Link to="/rfqs/new" className={buttonCls}>
          + New RFQ
        </Link>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`rounded-full px-3 py-1 text-sm font-medium transition ${
              filter === f.key ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} />
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <p className="text-sm text-slate-500">No auctions here yet.</p>
          <Link to="/rfqs/new" className="mt-3 inline-block text-sm font-medium text-indigo-600 hover:underline">
            Create the first RFQ →
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-medium">RFQ</th>
                <th className="px-3 py-3 text-right font-medium">Current lowest bid</th>
                <th className="px-3 py-3 font-medium">Current bid close</th>
                <th className="px-3 py-3 font-medium">Forced close</th>
                <th className="px-5 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => navigate(`/rfqs/${r.id}`)}
                  className="cursor-pointer border-b border-slate-100 transition last:border-0 hover:bg-indigo-50/40"
                >
                  <td className="px-5 py-3">
                    <Link to={`/rfqs/${r.id}`} className="font-medium text-slate-900 hover:text-indigo-700" onClick={(e) => e.stopPropagation()}>
                      {r.name}
                    </Link>
                    <div className="text-xs text-slate-500">{r.referenceId}</div>
                  </td>
                  <td className="px-3 py-3 text-right">
                    {r.lowestBid ? (
                      <>
                        <div className="font-semibold tabular-nums text-slate-900">{formatMoney(r.lowestBid.amount)}</div>
                        <div className="text-xs text-slate-500">
                          {r.lowestBid.supplierName} · {r.bidCount} bid{r.bidCount === 1 ? '' : 's'}
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">No bids</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="tabular-nums text-slate-800">
                      {formatDateTime(r.currentCloseAt)}
                      {r.extensionCount > 0 && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          +{r.extensionCount} ext
                        </span>
                      )}
                    </div>
                    <Countdown {...r} />
                  </td>
                  <td className="px-3 py-3 tabular-nums text-slate-600">{formatDateTime(r.forcedCloseAt)}</td>
                  <td className="px-5 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
