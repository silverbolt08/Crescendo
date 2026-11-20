export type TriggerType = 'BID_RECEIVED' | 'ANY_RANK_CHANGE' | 'L1_CHANGE'
export type AuctionStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED' | 'FORCE_CLOSED'
export type ActivityType =
  | 'BID_SUBMITTED'
  | 'TIME_EXTENDED'
  | 'AUCTION_STARTED'
  | 'AUCTION_CLOSED'
  | 'AUCTION_FORCE_CLOSED'

export interface ListingRow {
  id: string
  referenceId: string
  name: string
  pickupDate: string
  bidStartAt: string
  bidCloseAt: string
  currentCloseAt: string
  forcedCloseAt: string
  triggerType: TriggerType
  triggerWindowMin: number
  extensionMin: number
  extensionCount: number
  status: AuctionStatus
  lowestBid: { amount: number; supplierName: string } | null
  bidCount: number
}

export interface BidView {
  id: string
  supplierId: string
  supplierName: string
  carrierName: string
  freightCharges: number
  originCharges: number
  destinationCharges: number
  totalAmount: number
  transitTimeDays: number
  quoteValidUntil: string
  createdAt: string
}

export interface RankedBid extends BidView {
  rank: number
  label: string
}

export interface ActivityEntry {
  id: string
  type: ActivityType
  supplierName: string | null
  bidId: string | null
  oldCloseAt: string | null
  newCloseAt: string | null
  reason: string
  createdAt: string
}

export interface RfqDetails extends ListingRow {
  ranking: RankedBid[]
  bids: (BidView & { currentRank: string | null })[]
  activity: ActivityEntry[]
  serverTime: string
}

export interface Supplier {
  id: string
  name: string
}

export const TRIGGER_LABELS: Record<TriggerType, { title: string; help: string }> = {
  BID_RECEIVED: {
    title: 'Bid received in last X minutes',
    help: 'Any new bid inside the trigger window extends the auction.',
  },
  ANY_RANK_CHANGE: {
    title: 'Any supplier rank change in last X minutes',
    help: "Extends when any supplier's rank (L1, L2, …) changes inside the window.",
  },
  L1_CHANGE: {
    title: 'Lowest bidder (L1) change in last X minutes',
    help: 'Extends only when a different supplier becomes the lowest bidder.',
  },
}
