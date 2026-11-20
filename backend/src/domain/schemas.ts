import { z } from 'zod';

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const isoDateTime = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const money = z.coerce.number().finite().nonnegative().max(1_000_000_000);
export const triggerTypes = ['BID_RECEIVED', 'ANY_RANK_CHANGE', 'L1_CHANGE'] as const;

export const createRfqSchema = z
  .object({
    referenceId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{3,40}$/, 'Use 3–40 letters, digits, - or _')
      .optional(),
    name: z.string().trim().min(1, 'Name is required').max(200),
    pickupDate: dateOnly,
    bidStartAt: isoDateTime,
    bidCloseAt: isoDateTime,
    forcedCloseAt: isoDateTime,
    triggerWindowMin: z.coerce.number().int().min(1).max(1440),
    extensionMin: z.coerce.number().int().min(1).max(1440),
    triggerType: z.enum(triggerTypes),
  })
  .superRefine((v, ctx) => {
    if (v.bidCloseAt <= v.bidStartAt) {
      ctx.addIssue({ code: 'custom', path: ['bidCloseAt'], message: 'Bid close time must be after bid start time' });
    }
    if (v.forcedCloseAt <= v.bidCloseAt) {
      ctx.addIssue({ code: 'custom', path: ['forcedCloseAt'], message: 'Forced close time must be later than bid close time' });
    }
    if (v.bidCloseAt.getTime() <= Date.now()) {
      ctx.addIssue({ code: 'custom', path: ['bidCloseAt'], message: 'Bid close time must be in the future' });
    }
  });
export type CreateRfqInput = z.infer<typeof createRfqSchema>;

export const placeBidSchema = z
  .object({
    supplierId: z.string().uuid('Select a supplier'),
    carrierName: z.string().trim().min(1, 'Carrier name is required').max(120),
    freightCharges: money,
    originCharges: money,
    destinationCharges: money,
    transitTimeDays: z.coerce.number().int().min(1).max(365),
    quoteValidUntil: dateOnly,
  })
  .superRefine((v, ctx) => {
    if (v.freightCharges + v.originCharges + v.destinationCharges <= 0) {
      ctx.addIssue({ code: 'custom', path: ['freightCharges'], message: 'Total charges must be greater than zero' });
    }
    if (v.quoteValidUntil < new Date().toISOString().slice(0, 10)) {
      ctx.addIssue({ code: 'custom', path: ['quoteValidUntil'], message: 'Quote validity cannot be in the past' });
    }
  });
export type PlaceBidInput = z.infer<typeof placeBidSchema>;
