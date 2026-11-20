import { useEffect, useState } from 'react'
import type { AuctionStatus } from './types'

/** Offset (ms) to add to the local clock to get server time. */
let serverOffset = 0

export function syncServerClock(serverIso: string) {
  const offset = new Date(serverIso).getTime() - Date.now()
  // Ignore small jitter; network latency makes this approximate anyway.
  if (Math.abs(offset - serverOffset) > 250) serverOffset = offset
}

export const serverNow = () => Date.now() + serverOffset

/** Re-renders every second with the current (server-corrected) time. */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

/** Mirrors backend deriveStatus so the UI flips at 00:00 without waiting for the closer job. */
export function liveStatus(
  r: { bidStartAt: string; currentCloseAt: string; forcedCloseAt: string },
  now: number,
): AuctionStatus {
  if (now < Date.parse(r.bidStartAt)) return 'SCHEDULED'
  if (now < Date.parse(r.currentCloseAt)) return 'ACTIVE'
  return Date.parse(r.currentCloseAt) >= Date.parse(r.forcedCloseAt) ? 'FORCE_CLOSED' : 'CLOSED'
}

export function formatCountdown(ms: number) {
  if (ms <= 0) return '00:00'
  const total = Math.floor(ms / 1000)
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`
  return `${pad(m)}:${pad(s)}`
}

const dtFmt = new Intl.DateTimeFormat(undefined, {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const dateFmt = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })

export const formatDateTime = (iso: string) => dtFmt.format(new Date(iso))
export const formatTime = (iso: string) => timeFmt.format(new Date(iso))
/** Date-only values (YYYY-MM-DD) are calendar dates, not instants. */
export const formatDate = (ymd: string) => dateFmt.format(new Date(`${ymd}T00:00:00Z`))

const moneyFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
export const formatMoney = (n: number) => moneyFmt.format(n)

/** Value for <input type="datetime-local"> in the browser's timezone. */
export function toLocalInput(ms: number) {
  const d = new Date(ms)
  d.setSeconds(0, 0)
  const off = d.getTimezoneOffset() * 60_000
  return new Date(d.getTime() - off).toISOString().slice(0, 16)
}

export const todayPlus = (days: number) => toLocalInput(Date.now() + days * 86_400_000).slice(0, 10)
