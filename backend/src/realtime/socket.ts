import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { AUCTIONS_ROOM, attachIo, rfqRoom } from './broadcast.js';

export function initSocket(httpServer: HttpServer, corsOrigin: string) {
  const io = new Server(httpServer, { cors: { origin: corsOrigin } });
  io.on('connection', (socket) => {
    socket.join(AUCTIONS_ROOM);
    socket.on('rfq:subscribe', (rfqId: unknown) => {
      if (typeof rfqId === 'string' && rfqId.length <= 64) socket.join(rfqRoom(rfqId));
    });
    socket.on('rfq:unsubscribe', (rfqId: unknown) => {
      if (typeof rfqId === 'string') socket.leave(rfqRoom(rfqId));
    });
  });
  attachIo(io);
  return io;
}
