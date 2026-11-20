import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { buttonCls, Card, Field, ghostButtonCls, inputCls } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { serverNow, toLocalInput, todayPlus } from '../lib/time'
import { TRIGGER_LABELS, type TriggerType } from '../lib/types'

type FormState = {
  referenceId: string
  name: string
  pickupDate: string
  bidStartAt: string
  bidCloseAt: string
  forcedCloseAt: string
  triggerWindowMin: string
  extensionMin: string
  triggerType: TriggerType
}

const MIN = 60_000
const initial = (): FormState => {
  const now = serverNow()
  return {
    referenceId: '',
    name: '',
    pickupDate: todayPlus(7),
    bidStartAt: toLocalInput(now),
    bidCloseAt: toLocalInput(now + 60 * MIN),
    forcedCloseAt: toLocalInput(now + 90 * MIN),
    triggerWindowMin: '10',
    extensionMin: '5',
    triggerType: 'BID_RECEIVED',
  }
}

type Errors = Partial<Record<keyof FormState, string>>

function validate(f: FormState): Errors {
  const e: Errors = {}
  if (f.referenceId && !/^[A-Za-z0-9_-]{3,40}$/.test(f.referenceId)) e.referenceId = 'Use 3–40 letters, digits, - or _'
  if (!f.name.trim()) e.name = 'RFQ name is required'
  if (!f.pickupDate) e.pickupDate = 'Required'
  const start = Date.parse(f.bidStartAt)
  const close = Date.parse(f.bidCloseAt)
  const forced = Date.parse(f.forcedCloseAt)
  if (Number.isNaN(start)) e.bidStartAt = 'Required'
  if (Number.isNaN(close)) e.bidCloseAt = 'Required'
  else if (close <= serverNow()) e.bidCloseAt = 'Must be in the future'
  else if (!Number.isNaN(start) && close <= start) e.bidCloseAt = 'Must be after bid start'
  if (Number.isNaN(forced)) e.forcedCloseAt = 'Required'
  else if (!Number.isNaN(close) && forced <= close) e.forcedCloseAt = 'Must be later than bid close time'
  const x = Number(f.triggerWindowMin)
  const y = Number(f.extensionMin)
  if (!Number.isInteger(x) || x < 1 || x > 1440) e.triggerWindowMin = 'Whole minutes, 1–1440'
  if (!Number.isInteger(y) || y < 1 || y > 1440) e.extensionMin = 'Whole minutes, 1–1440'
  return e
}

export default function CreateRfq() {
  const [form, setForm] = useState<FormState>(initial)
  const [touched, setTouched] = useState(false)
  const navigate = useNavigate()
  const qc = useQueryClient()

  const mutation = useMutation({
    mutationFn: () =>
      api.createRfq({
        referenceId: form.referenceId.trim() || undefined,
        name: form.name.trim(),
        pickupDate: form.pickupDate,
        bidStartAt: new Date(form.bidStartAt).toISOString(),
        bidCloseAt: new Date(form.bidCloseAt).toISOString(),
        forcedCloseAt: new Date(form.forcedCloseAt).toISOString(),
        triggerWindowMin: Number(form.triggerWindowMin),
        extensionMin: Number(form.extensionMin),
        triggerType: form.triggerType,
      }),
    onSuccess: (rfq) => {
      qc.invalidateQueries({ queryKey: ['rfqs'] })
      navigate(`/rfqs/${rfq.id}`)
    },
  })

  const clientErrors = validate(form)
  const serverErrors: Errors = Object.fromEntries(
    (mutation.error instanceof ApiError ? mutation.error.details ?? [] : []).map((d) => [d.path, d.message]),
  )
  const err = (k: keyof FormState) => (touched ? clientErrors[k] : undefined) ?? serverErrors[k]
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  function demoTimings() {
    const now = serverNow()
    setForm((f) => ({
      ...f,
      name: f.name || 'Demo lane: Pune → Nagpur, 20ft',
      bidStartAt: toLocalInput(now),
      bidCloseAt: toLocalInput(now + 3 * MIN),
      forcedCloseAt: toLocalInput(now + 8 * MIN),
      triggerWindowMin: '2',
      extensionMin: '1',
    }))
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (Object.keys(clientErrors).length === 0) mutation.mutate()
  }

  const x = form.triggerWindowMin || 'X'
  const y = form.extensionMin || 'Y'

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/" className="text-sm text-slate-500 hover:text-slate-700">
            ← All auctions
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Create RFQ</h1>
          <p className="text-sm text-slate-500">British Auction enabled. Suppliers bid down openly.</p>
        </div>
        <button type="button" onClick={demoTimings} className={ghostButtonCls}>
          ⚡ Quick demo timings
        </button>
      </div>

      <form onSubmit={submit} noValidate className="space-y-6">
        <Card title="RFQ details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="RFQ name" error={err('name')}>
              <input className={inputCls} value={form.name} onChange={set('name')} placeholder="Mumbai → Dubai, 2×40ft" aria-invalid={!!err('name')} />
            </Field>
            <Field label="Reference ID" hint="Optional; generated if left blank" error={err('referenceId')}>
              <input className={inputCls} value={form.referenceId} onChange={set('referenceId')} placeholder="RFQ-2026-001" aria-invalid={!!err('referenceId')} />
            </Field>
            <Field label="Pickup / service date" error={err('pickupDate')}>
              <input type="date" className={inputCls} value={form.pickupDate} onChange={set('pickupDate')} aria-invalid={!!err('pickupDate')} />
            </Field>
          </div>
        </Card>

        <Card title="Bidding schedule">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Bid start" error={err('bidStartAt')}>
              <input type="datetime-local" className={inputCls} value={form.bidStartAt} onChange={set('bidStartAt')} aria-invalid={!!err('bidStartAt')} />
            </Field>
            <Field label="Bid close" error={err('bidCloseAt')}>
              <input type="datetime-local" className={inputCls} value={form.bidCloseAt} onChange={set('bidCloseAt')} aria-invalid={!!err('bidCloseAt')} />
            </Field>
            <Field label="Forced bid close" hint="Hard stop; extensions never pass this" error={err('forcedCloseAt')}>
              <input type="datetime-local" className={inputCls} value={form.forcedCloseAt} onChange={set('forcedCloseAt')} aria-invalid={!!err('forcedCloseAt')} />
            </Field>
          </div>
        </Card>

        <Card title="British Auction configuration">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Trigger window (X minutes)" hint={`Monitor activity in the last ${x} min before close`} error={err('triggerWindowMin')}>
              <input className={inputCls} inputMode="numeric" value={form.triggerWindowMin} onChange={set('triggerWindowMin')} aria-invalid={!!err('triggerWindowMin')} />
            </Field>
            <Field label="Extension duration (Y minutes)" hint={`Add ${y} min to the close when triggered`} error={err('extensionMin')}>
              <input className={inputCls} inputMode="numeric" value={form.extensionMin} onChange={set('extensionMin')} aria-invalid={!!err('extensionMin')} />
            </Field>
          </div>
          <fieldset className="mt-5">
            <legend className="mb-2 text-sm font-medium text-slate-700">Extension trigger</legend>
            <div className="grid gap-2">
              {(Object.keys(TRIGGER_LABELS) as TriggerType[]).map((t) => (
                <label
                  key={t}
                  className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition ${
                    form.triggerType === t ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input type="radio" name="triggerType" className="mt-1 accent-indigo-600" checked={form.triggerType === t} onChange={() => setForm({ ...form, triggerType: t })} />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">{TRIGGER_LABELS[t].title.replace('X', x)}</span>
                    <span className="block text-xs text-slate-500">{TRIGGER_LABELS[t].help}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </Card>

        {mutation.error && (
          <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {mutation.error.message}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <Link to="/" className={ghostButtonCls}>
            Cancel
          </Link>
          <button type="submit" className={buttonCls} disabled={mutation.isPending}>
            {mutation.isPending ? 'Creating…' : 'Create RFQ'}
          </button>
        </div>
      </form>
    </div>
  )
}
