import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ActivityLog } from '../components/ActivityLog'
import { BidForm } from '../components/BidForm'
import { useActingSupplier } from '../lib/useActingSupplier'
import { AllBidsTable, RankingTable } from '../components/BidsTable'
import { Countdown } from '../components/Countdown'
import { Card, ErrorState, Spinner, StatusBadge } from '../components/ui'
import { api } from '../lib/api'
import { useLiveRfq } from '../lib/socket'
import { formatDate, formatDateTime, formatMoney, formatTime, liveStatus, useNow } from '../lib/time'
import { TRIGGER_LABELS } from '../lib/types'

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums text-slate-900">{value}</dd>
      {sub && <dd className="text-xs text-slate-500">{sub}</dd>}
    </div>
  )
}

export default function AuctionDetails() {
  const { id } = useParams()
  const { data: rfq, isLoading, error } = useQuery({
    queryKey: ['rfq', id],
    queryFn: () => api.getRfq(id!),
    enabled: !!id,
  })
  const { lastExtension } = useLiveRfq(id)
  const now = useNow()
  const [supplierId, setSupplierId] = useActingSupplier()
  const [showHistory, setShowHistory] = useState(false)
  // Show the extension banner for 8s after a live extension event.
  const flash = !!lastExtension && now - lastExtension.at < 8000

  if (isLoading) return <Spinner />
  if (error || !rfq) return <ErrorState error={error ?? new Error('RFQ not found')} />

  const status = liveStatus(rfq, now)
  const extendedMin = Math.round((Date.parse(rfq.currentCloseAt) - Date.parse(rfq.bidCloseAt)) / 60_000)
  const atForcedCap = rfq.currentCloseAt === rfq.forcedCloseAt

  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm text-slate-500 hover:text-slate-700">
          ← All auctions
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{rfq.name}</h1>
          <StatusBadge status={status} />
        </div>
        <p className="text-sm text-slate-500">
          {rfq.referenceId} · Pickup {formatDate(rfq.pickupDate)}
        </p>
      </div>

      {flash && lastExtension && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-sm">
          <span aria-hidden className="text-lg">⏱</span>
          <div>
            <p className="font-semibold">
              Auction extended: {formatTime(lastExtension.oldCloseAt)} → {formatTime(lastExtension.newCloseAt)}
            </p>
            <p>{lastExtension.reason}</p>
          </div>
        </div>
      )}

      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-[auto_1fr] md:items-center md:gap-10">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">
            {status === 'SCHEDULED' ? 'Bidding opens' : status === 'ACTIVE' ? 'Time remaining' : 'Auction ended'}
          </p>
          <Countdown {...rfq} size="lg" />
        </div>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat
            label="Lowest bid (L1)"
            value={rfq.lowestBid ? formatMoney(rfq.lowestBid.amount) : '—'}
            sub={rfq.lowestBid?.supplierName}
          />
          <Stat
            label="Current close"
            value={formatDateTime(rfq.currentCloseAt)}
            sub={
              rfq.extensionCount > 0
                ? `Extended ${rfq.extensionCount}× (+${extendedMin} min)`
                : `Originally ${formatTime(rfq.bidCloseAt)}`
            }
          />
          <Stat
            label="Forced close"
            value={formatDateTime(rfq.forcedCloseAt)}
            sub={atForcedCap ? 'No further extensions possible' : undefined}
          />
          <Stat label="Bids" value={rfq.bidCount} sub={`${rfq.ranking.length} supplier${rfq.ranking.length === 1 ? '' : 's'}`} />
        </dl>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <Card
            title="Supplier ranking"
            actions={<span className="text-xs text-slate-500">Lowest total wins · click a row for the quote breakdown</span>}
          >
            <RankingTable ranking={rfq.ranking} highlightSupplierId={supplierId} />
          </Card>

          <Card
            title={`All bids (${rfq.bids.length})`}
            actions={
              <button className="text-xs font-medium text-indigo-600 hover:underline" onClick={() => setShowHistory((v) => !v)}>
                {showHistory ? 'Hide' : 'Show'}
              </button>
            }
          >
            {showHistory ? (
              <AllBidsTable bids={rfq.bids} />
            ) : (
              <p className="text-sm text-slate-500">Every submitted bid sorted by price, including superseded ones.</p>
            )}
          </Card>

          <Card title="Activity log">
            <ActivityLog entries={rfq.activity} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Place a bid">
            <BidForm rfq={rfq} status={status} supplierId={supplierId} onSupplierChange={setSupplierId} />
          </Card>

          <Card title="Auction configuration">
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Trigger window (X)</dt>
                <dd className="font-medium">{rfq.triggerWindowMin} min</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Extension duration (Y)</dt>
                <dd className="font-medium">{rfq.extensionMin} min</dd>
              </div>
              <div>
                <dt className="text-slate-500">Extension trigger</dt>
                <dd className="font-medium">{TRIGGER_LABELS[rfq.triggerType].title.replace('X', String(rfq.triggerWindowMin))}</dd>
                <dd className="text-xs text-slate-500">{TRIGGER_LABELS[rfq.triggerType].help}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-3">
                <dt className="text-slate-500">Bid start</dt>
                <dd className="tabular-nums">{formatDateTime(rfq.bidStartAt)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Original close</dt>
                <dd className="tabular-nums">{formatDateTime(rfq.bidCloseAt)}</dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </div>
  )
}
