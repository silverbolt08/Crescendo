import type { ListingRow, RfqDetails, Supplier, TriggerType } from './types'
import { syncServerClock } from './time'

export interface FieldError {
  path: string
  message: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: FieldError[]
  constructor(status: number, code: string, message: string, details?: FieldError[]) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const e = body?.error
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? res.statusText, e?.details)
  }
  if (body?.serverTime) syncServerClock(body.serverTime)
  if (body?.data?.serverTime) syncServerClock(body.data.serverTime)
  return body.data as T
}

export interface CreateRfqPayload {
  referenceId?: string
  name: string
  pickupDate: string
  bidStartAt: string
  bidCloseAt: string
  forcedCloseAt: string
  triggerWindowMin: number
  extensionMin: number
  triggerType: TriggerType
}

export interface PlaceBidPayload {
  supplierId: string
  carrierName: string
  freightCharges: number
  originCharges: number
  destinationCharges: number
  transitTimeDays: number
  quoteValidUntil: string
}

export interface PlaceBidResult {
  rank: string
  extension: { oldCloseAt: string; newCloseAt: string; cappedAtForced: boolean; reason: string } | null
}

export const api = {
  listRfqs: () => call<ListingRow[]>('/rfqs'),
  getRfq: (id: string) => call<RfqDetails>(`/rfqs/${id}`),
  createRfq: (p: CreateRfqPayload) => call<ListingRow>('/rfqs', { method: 'POST', body: JSON.stringify(p) }),
  placeBid: (id: string, p: PlaceBidPayload) =>
    call<PlaceBidResult>(`/rfqs/${id}/bids`, { method: 'POST', body: JSON.stringify(p) }),
  listSuppliers: () => call<Supplier[]>('/suppliers'),
}
