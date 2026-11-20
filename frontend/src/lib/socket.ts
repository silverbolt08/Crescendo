import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { serverNow, syncServerClock } from './time'
import type { ListingRow } from './types'

let socket: Socket | null = null
export function getSocket() {
  socket ??= io({ path: '/socket.io', transports: ['websocket', 'polling'] })
  return socket
}

interface RfqEvent {
  rfqId?: string
  rfq: ListingRow
  serverTime: string
}

const LISTING_EVENTS = ['rfq:created', 'bid:placed', 'auction:extended', 'auction:started', 'auction:closed']
const DETAIL_EVENTS = ['bid:placed', 'auction:extended', 'auction:started', 'auction:closed']

/** Tracks socket connectivity for the "Live" indicator. */
export function useSocketConnected() {
  const [connected, setConnected] = useState(() => getSocket().connected)
  useEffect(() => {
    const s = getSocket()
    const on = () => setConnected(true)
    const off = () => setConnected(false)
    s.on('connect', on)
    s.on('disconnect', off)
    return () => {
      s.off('connect', on)
      s.off('disconnect', off)
    }
  }, [])
  return connected
}

/** Keeps the listing query in sync by upserting rows pushed from the server. */
export function useLiveListing() {
  const qc = useQueryClient()
  useEffect(() => {
    const s = getSocket()
    const onEvent = (p: RfqEvent) => {
      syncServerClock(p.serverTime)
      qc.setQueryData<ListingRow[]>(['rfqs'], (rows) => {
        if (!rows) return rows
        const i = rows.findIndex((r) => r.id === p.rfq.id)
        if (i === -1) return [p.rfq, ...rows]
        const next = rows.slice()
        next[i] = p.rfq
        return next
      })
    }
    // After a reconnect we may have missed events: refetch.
    const onReconnect = () => qc.invalidateQueries({ queryKey: ['rfqs'] })
    LISTING_EVENTS.forEach((e) => s.on(e, onEvent))
    s.io.on('reconnect', onReconnect)
    return () => {
      LISTING_EVENTS.forEach((e) => s.off(e, onEvent))
      s.io.off('reconnect', onReconnect)
    }
  }, [qc])
}

export interface ExtensionNotice {
  oldCloseAt: string
  newCloseAt: string
  reason: string
  at: number
}

/** Joins one RFQ's room; refetches details on any change and surfaces extensions. */
export function useLiveRfq(rfqId: string | undefined) {
  const qc = useQueryClient()
  const [lastExtension, setLastExtension] = useState<ExtensionNotice | null>(null)

  useEffect(() => {
    if (!rfqId) return
    const s = getSocket()
    const subscribe = () => {
      s.emit('rfq:subscribe', rfqId)
      qc.invalidateQueries({ queryKey: ['rfq', rfqId] })
    }
    const refresh = (p: RfqEvent) => {
      if (p.rfqId !== rfqId) return
      syncServerClock(p.serverTime)
      qc.invalidateQueries({ queryKey: ['rfq', rfqId] })
    }
    const onExtended = (p: RfqEvent & { oldCloseAt: string; newCloseAt: string; reason: string }) => {
      if (p.rfqId !== rfqId) return
      setLastExtension({ oldCloseAt: p.oldCloseAt, newCloseAt: p.newCloseAt, reason: p.reason, at: serverNow() })
    }

    if (s.connected) s.emit('rfq:subscribe', rfqId)
    s.on('connect', subscribe) // re-join (and catch up) after reconnects
    DETAIL_EVENTS.forEach((e) => s.on(e, refresh))
    s.on('auction:extended', onExtended)
    return () => {
      s.emit('rfq:unsubscribe', rfqId)
      s.off('connect', subscribe)
      DETAIL_EVENTS.forEach((e) => s.off(e, refresh))
      s.off('auction:extended', onExtended)
    }
  }, [rfqId, qc])

  return { lastExtension }
}
