import { Router } from 'express';
import { prisma } from '../lib/prisma.js';

export const supplierRouter = Router();

supplierRouter.get('/', async (_req, res) => {
  const suppliers = await prisma.supplier.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } });
  res.json({ data: suppliers });
});
