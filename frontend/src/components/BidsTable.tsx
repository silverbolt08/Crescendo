import { Fragment, useState } from 'react'
import { formatDate, formatMoney, formatTime } from '../lib/time'
import type { BidView, RankedBid } from '../lib/types'
import { RankBadge } from './ui'

function QuoteBreakdown({ bid }: { bid: BidView }) {
  const rows: [string, string][] = [
    ['Carrier', bid.carrierName],
    ['Freight charges', formatMoney(bid.freightCharges)],
    ['Origin charges', formatMoney(bid.originCharges)],
    ['Destination charges', formatMoney(bid.destinationCharges)],
    ['Transit time', `${bid.transitTimeDays} day${bid.transitTimeDays === 1 ? '' : 's'}`],
    ['Quote valid until', formatDate(bid.quoteValidUntil)],
    ['Submitted at', formatTime(bid.createdAt)],
  ]
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="font-medium tabular-nums text-slate-800">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Current standing: one row per supplier (their latest bid), sorted by price. */
export function RankingTable({ ranking, highlightSupplierId }: { ranking: RankedBid[]; highlightSupplierId?: string }) {
  const [open, setOpen] = useState<string | null>(null)
  if (ranking.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">No bids yet. The first bid becomes L1.</p>
  }
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-5 py-2 font-medium">Rank</th>
            <th className="px-3 py-2 font-medium">Supplier</th>
            <th className="px-3 py-2 font-medium">Carrier</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 text-right font-medium">Transit</th>
            <th className="px-3 py-2 font-medium">Valid until</th>
            <th className="px-5 py-2" />
          </tr>
        </thead>
        <tbody>
          {ranking.map((r) => {
            const expanded = open === r.id
            const mine = r.supplierId === highlightSupplierId
            return (
              <Fragment key={r.id}>
                <tr
                  className={`cursor-pointer border-b border-slate-100 transition hover:bg-slate-50 ${
                    r.rank === 1 ? 'bg-amber-50/50' : ''
                  } ${mine ? 'outline outline-2 -outline-offset-2 outline-indigo-300' : ''}`}
                  onClick={() => setOpen(expanded ? null : r.id)}
                >
                  <td className="px-5 py-3">
                    <RankBadge label={r.label} />
                  </td>
                  <td className="px-3 py-3 font-medium text-slate-800">
                    {r.supplierName}
                    {mine && <span className="ml-2 text-xs font-normal text-indigo-600">(you)</span>}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{r.carrierName}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">{formatMoney(r.totalAmount)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-600">{r.transitTimeDays}d</td>
                  <td className="px-3 py-3 tabular-nums text-slate-600">{formatDate(r.quoteValidUntil)}</td>
                  <td className="px-5 py-3 text-right text-xs text-indigo-600">{expanded ? 'Hide' : 'Details'}</td>
                </tr>
                {expanded && (
                  <tr className="border-b border-slate-100 bg-slate-50">
                    <td colSpan={7} className="px-5 py-4">
                      <QuoteBreakdown bid={r} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Every bid ever placed, sorted by price; superseded bids are dimmed. */
export function AllBidsTable({ bids }: { bids: (BidView & { currentRank: string | null })[] }) {
  if (bids.length === 0) return <p className="py-6 text-center text-sm text-slate-500">No bids yet.</p>
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-5 py-2 font-medium">Supplier</th>
            <th className="px-3 py-2 text-right font-medium">Freight</th>
            <th className="px-3 py-2 text-right font-medium">Origin</th>
            <th className="px-3 py-2 text-right font-medium">Destination</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 font-medium">Submitted</th>
            <th className="px-5 py-2 font-medium">Standing</th>
          </tr>
        </thead>
        <tbody>
          {bids.map((b) => (
            <tr key={b.id} className={`border-b border-slate-100 ${b.currentRank ? '' : 'text-slate-400'}`}>
              <td className="px-5 py-2">{b.supplierName}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(b.freightCharges)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(b.originCharges)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(b.destinationCharges)}</td>
              <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(b.totalAmount)}</td>
              <td className="px-3 py-2 tabular-nums">{formatTime(b.createdAt)}</td>
              <td className="px-5 py-2">
                {b.currentRank ? <RankBadge label={b.currentRank} /> : <span className="text-xs">superseded</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
