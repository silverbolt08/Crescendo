import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type PlaceBidResult } from '../lib/api'
import { formatMoney, formatTime, todayPlus } from '../lib/time'
import type { AuctionStatus, RfqDetails } from '../lib/types'
import { buttonCls, Field, inputCls, RankBadge } from './ui'

interface Props {
  rfq: RfqDetails
  status: AuctionStatus
  supplierId: string
  onSupplierChange: (id: string) => void
}

type FormState = {
  carrierName: string
  freightCharges: string
  originCharges: string
  destinationCharges: string
  transitTimeDays: string
  quoteValidUntil: string
}

const emptyForm = (): FormState => ({
  carrierName: '',
  freightCharges: '',
  originCharges: '0',
  destinationCharges: '0',
  transitTimeDays: '',
  quoteValidUntil: todayPlus(30),
})

const num = (s: string) => (s.trim() === '' ? NaN : Number(s))

function validate(f: FormState, supplierId: string, previousTotal: number | null) {
  const e: Partial<Record<keyof FormState | 'supplierId', string>> = {}
  if (!supplierId) e.supplierId = 'Choose which supplier you are bidding as'
  if (!f.carrierName.trim()) e.carrierName = 'Carrier name is required'
  for (const k of ['freightCharges', 'originCharges', 'destinationCharges'] as const) {
    const v = num(f[k])
    if (Number.isNaN(v) || v < 0) e[k] = 'Enter an amount ≥ 0'
  }
  const total = num(f.freightCharges) + num(f.originCharges) + num(f.destinationCharges)
  if (!e.freightCharges && total <= 0) e.freightCharges = 'Total must be greater than zero'
  if (previousTotal !== null && total >= previousTotal) {
    e.freightCharges = `Must be lower than your current bid of ${formatMoney(previousTotal)}`
  }
  const t = num(f.transitTimeDays)
  if (!Number.isInteger(t) || t < 1 || t > 365) e.transitTimeDays = 'Whole days, 1–365'
  if (!f.quoteValidUntil) e.quoteValidUntil = 'Required'
  else if (f.quoteValidUntil < todayPlus(0)) e.quoteValidUntil = 'Cannot be in the past'
  return e
}

export function BidForm({ rfq, status, supplierId, onSupplierChange }: Props) {
  const qc = useQueryClient()
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: api.listSuppliers, staleTime: Infinity })
  const [form, setForm] = useState<FormState>(emptyForm)
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<PlaceBidResult | null>(null)

  const mine = rfq.ranking.find((r) => r.supplierId === supplierId) ?? null
  const previousTotal = mine?.totalAmount ?? null

  // Pre-fill carrier/transit from the supplier's last quote so lowering a price is quick.
  useEffect(() => {
    setResult(null)
    setTouched(false)
    if (mine) {
      setForm((f) => ({
        ...f,
        carrierName: mine.carrierName,
        transitTimeDays: String(mine.transitTimeDays),
        originCharges: String(mine.originCharges),
        destinationCharges: String(mine.destinationCharges),
        freightCharges: '',
      }))
    } else {
      setForm(emptyForm())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId])

  const mutation = useMutation({
    mutationFn: () =>
      api.placeBid(rfq.id, {
        supplierId,
        carrierName: form.carrierName.trim(),
        freightCharges: num(form.freightCharges),
        originCharges: num(form.originCharges),
        destinationCharges: num(form.destinationCharges),
        transitTimeDays: num(form.transitTimeDays),
        quoteValidUntil: form.quoteValidUntil,
      }),
    onSuccess: (r) => {
      setResult(r)
      setTouched(false)
      setForm((f) => ({ ...f, freightCharges: '' }))
      qc.invalidateQueries({ queryKey: ['rfq', rfq.id] })
      qc.invalidateQueries({ queryKey: ['rfqs'] })
    },
  })

  const clientErrors = validate(form, supplierId, previousTotal)
  const serverErrors = Object.fromEntries(
    (mutation.error instanceof ApiError ? mutation.error.details ?? [] : []).map((d) => [d.path, d.message]),
  )
  const err = (k: keyof typeof clientErrors) => (touched ? clientErrors[k] : undefined) ?? serverErrors[k]

  const total = [form.freightCharges, form.originCharges, form.destinationCharges]
    .map(num)
    .reduce((a, b) => a + (Number.isNaN(b) ? 0 : b), 0)

  const open = status === 'ACTIVE'
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    setResult(null)
    if (Object.keys(clientErrors).length === 0) mutation.mutate()
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label="Bidding as" error={err('supplierId')}>
        <select
          className={inputCls}
          value={supplierId}
          onChange={(e) => onSupplierChange(e.target.value)}
          aria-invalid={!!err('supplierId')}
        >
          <option value="">Select supplier…</option>
          {suppliers.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>

      {mine && (
        <div className="flex items-center justify-between rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
          <span>
            Your standing: <RankBadge label={mine.label} />
          </span>
          <span className="tabular-nums font-semibold">{formatMoney(mine.totalAmount)}</span>
        </div>
      )}

      <fieldset disabled={!open || mutation.isPending} className="space-y-4">
        <Field label="Carrier name" error={err('carrierName')}>
          <input className={inputCls} value={form.carrierName} onChange={set('carrierName')} aria-invalid={!!err('carrierName')} />
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Freight" error={err('freightCharges')}>
            <input className={inputCls} inputMode="decimal" value={form.freightCharges} onChange={set('freightCharges')} aria-invalid={!!err('freightCharges')} />
          </Field>
          <Field label="Origin" error={err('originCharges')}>
            <input className={inputCls} inputMode="decimal" value={form.originCharges} onChange={set('originCharges')} aria-invalid={!!err('originCharges')} />
          </Field>
          <Field label="Destination" error={err('destinationCharges')}>
            <input className={inputCls} inputMode="decimal" value={form.destinationCharges} onChange={set('destinationCharges')} aria-invalid={!!err('destinationCharges')} />
          </Field>
        </div>
        <div className="flex items-baseline justify-between rounded-lg border border-dashed border-slate-300 px-3 py-2">
          <span className="text-sm text-slate-600">Total quote</span>
          <span className="text-lg font-bold tabular-nums text-slate-900">{formatMoney(total)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Transit time (days)" error={err('transitTimeDays')}>
            <input className={inputCls} inputMode="numeric" value={form.transitTimeDays} onChange={set('transitTimeDays')} aria-invalid={!!err('transitTimeDays')} />
          </Field>
          <Field label="Quote valid until" error={err('quoteValidUntil')}>
            <input type="date" className={inputCls} value={form.quoteValidUntil} min={todayPlus(0)} onChange={set('quoteValidUntil')} aria-invalid={!!err('quoteValidUntil')} />
          </Field>
        </div>
        <button type="submit" className={`${buttonCls} w-full`}>
          {mutation.isPending ? 'Submitting…' : open ? 'Submit bid' : status === 'SCHEDULED' ? 'Bidding not open yet' : 'Bidding closed'}
        </button>
      </fieldset>

      {mutation.error && !(mutation.error instanceof ApiError && mutation.error.details) && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {mutation.error.message}
        </p>
      )}
      {result && (
        <div role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Bid accepted. You are now <strong>{result.rank}</strong>.
          {result.extension && (
            <span className="mt-1 block text-amber-800">
              Auction extended to <strong>{formatTime(result.extension.newCloseAt)}</strong>
              {result.extension.cappedAtForced && ' (capped at forced close)'}.
            </span>
          )}
        </div>
      )}
    </form>
  )
}
