import { Router } from 'express';
import { z } from 'zod';
import { createRfqSchema, placeBidSchema } from '../domain/schemas.js';
import { notFound } from '../lib/errors.js';
import { placeBid } from '../services/bidService.js';
import { createRfq, getRfqDetails, listRfqs } from '../services/rfqService.js';

const idParam = z.string().uuid();

export const rfqRouter = Router();

rfqRouter.get('/', async (_req, res) => {
  res.json({ data: await listRfqs(), serverTime: new Date().toISOString() });
});

rfqRouter.post('/', async (req, res) => {
  const input = createRfqSchema.parse(req.body);
  res.status(201).json({ data: await createRfq(input) });
});

rfqRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw notFound('RFQ');
  res.json({ data: await getRfqDetails(id.data) });
});

rfqRouter.post('/:id/bids', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw notFound('RFQ');
  const input = placeBidSchema.parse(req.body);
  res.status(201).json({ data: await placeBid(id.data, input) });
});
