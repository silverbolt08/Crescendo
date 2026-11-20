import type { Server } from 'socket.io';

/**
 * Thin indirection so services can publish events without depending on Socket.IO
 * (and so tests can run without a socket server).
 */
let io: Server | null = null;

export const AUCTIONS_ROOM = 'auctions';
export const rfqRoom = (id: string) => `rfq:${id}`;

export function attachIo(server: Server | null) {
  io = server;
}

export function publish(event: string, payload: Record<string, unknown>, rfqId?: string) {
  if (!io) return;
  const body = { ...payload, serverTime: new Date().toISOString() };
  const target = rfqId ? io.to([AUCTIONS_ROOM, rfqRoom(rfqId)]) : io.to(AUCTIONS_ROOM);
  target.emit(event, body);
}
