import cors from 'cors';
import express from 'express';
import { errorHandler } from './lib/errors.js';
import { rfqRouter } from './routes/rfqs.js';
import { supplierRouter } from './routes/suppliers.js';

export function createApp() {
  const app = express();
  app.use(cors({ origin: process.env.CORS_ORIGIN ?? '*' }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });
  app.use('/api/rfqs', rfqRouter);
  app.use('/api/suppliers', supplierRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });
  app.use(errorHandler);
  return app;
}
