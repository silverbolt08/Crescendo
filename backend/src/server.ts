import 'dotenv/config';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { startCloser } from './jobs/closer.js';
import { prisma } from './lib/prisma.js';
import { initSocket } from './realtime/socket.js';

const port = Number(process.env.PORT ?? 4000);
const corsOrigin = process.env.CORS_ORIGIN ?? '*';

const httpServer = createServer(createApp());
const io = initSocket(httpServer, corsOrigin);
const stopCloser = startCloser(Number(process.env.CLOSER_INTERVAL_MS ?? 1000));

httpServer.listen(port, () => {
  console.log(`API + WebSocket listening on http://localhost:${port}`);
});

async function shutdown() {
  stopCloser();
  io.close();
  httpServer.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
