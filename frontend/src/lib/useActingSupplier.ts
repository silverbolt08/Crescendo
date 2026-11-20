import { useState } from 'react'

const SUPPLIER_KEY = 'rfq.actingSupplier'

const readStored = () => {
  try {
    return localStorage.getItem(SUPPLIER_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Which supplier the viewer is "bidding as" (stand-in for supplier login), remembered per browser. */
export function useActingSupplier() {
  const [supplierId, setSupplierId] = useState(readStored)
  const update = (id: string) => {
    setSupplierId(id)
    try {
      localStorage.setItem(SUPPLIER_KEY, id)
    } catch {
      /* storage unavailable: keep in memory */
    }
  }
  return [supplierId, update] as const
}
