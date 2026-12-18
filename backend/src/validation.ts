import { z } from 'zod';

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      Number.isFinite(+parsed) &&
      parsed.toISOString().slice(0, 10) === value &&
      value >= '1900-01-01' &&
      value <= '2200-12-31'
    );
  }, 'Use a valid date in YYYY-MM-DD format');
const dateWindow = { from: date.optional(), to: date.optional() };
const ordered = (b: { from?: string; to?: string }) =>
  !(b.from && b.to && b.from > b.to);
const shiftWindow = (b: { from?: string; to?: string }) =>
  !!b.from &&
  !!b.to &&
  (Date.parse(`${b.to}T00:00:00Z`) - Date.parse(`${b.from}T00:00:00Z`)) /
    86_400_000 <
    367;
const dateError = { message: 'from must be on or before to', path: ['to'] };
const windowError = {
  message: 'Provide from and to dates spanning no more than 367 days',
  path: ['to'],
};
const isoTime = z.iso
  .datetime({ offset: true })
  .refine(
    (v) => Number.isFinite(+new Date(v)),
    'Use a valid ISO timestamp with a timezone',
  );
const id = z.guid();
const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const password = z
  .string()
  .min(8)
  .max(72)
  .refine(
    (v) => Buffer.byteLength(v, 'utf8') <= 72,
    'Use at most 72 UTF-8 bytes',
  );
const shift = z.strictObject({
  user_id: id,
  planned_start: isoTime,
  planned_end: isoTime,
  location: z.string().trim().min(1).max(160),
});
const truth = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();
export const v = {
  empty: z.strictObject({}),
  id: z.strictObject({ id }),
  register: z.strictObject({
    name: z.string().trim().min(1).max(100),
    email,
    password,
  }),
  login: z.strictObject({ email, password: z.string().min(1).max(256) }),
  forgot: z.strictObject({ email }),
  reset: z.strictObject({
    email,
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6,10}$/, 'Use the emailed numeric recovery code'),
    password,
  }),
  refresh: z.strictObject({
    refresh_token: z
      .string()
      .trim()
      .min(6)
      .max(8192)
      .regex(/^[A-Za-z0-9._~-]+$/),
  }),
  avatar: z.strictObject({
    content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    data_base64: z.base64().max(2_796_204),
  }),
  myShifts: z
    .strictObject(dateWindow)
    .refine(ordered, dateError)
    .refine(shiftWindow, windowError),
  shifts: z
    .strictObject({
      ...dateWindow,
      employee_id: id.optional(),
      week: date.optional(),
    })
    .refine(ordered, dateError)
    .refine((b) => (b.week ? !b.from && !b.to : shiftWindow(b)), windowError),
  newShift: shift.refine(
    (b) => Date.parse(b.planned_end) > Date.parse(b.planned_start),
    { message: 'Shift end must be after shift start', path: ['planned_end'] },
  ),
  editShift: shift
    .extend({ status: z.enum(['scheduled', 'cancelled']) })
    .partial()
    .refine(
      (b) => Object.keys(b).length > 0,
      'Provide at least one shift field',
    )
    .refine(
      (b) =>
        !(
          b.planned_start &&
          b.planned_end &&
          Date.parse(b.planned_end) <= Date.parse(b.planned_start)
        ),
      'Shift end must be after shift start',
    ),
  entries: z
    .strictObject({
      ...dateWindow,
      employee_id: id.optional(),
      status: z.enum(['pending', 'approved', 'corrected']).optional(),
      open: truth,
      overlaps: truth,
      page: z.coerce.number().int().min(1).max(10_000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .refine(ordered, dateError),
  correction: z
    .strictObject({
      clock_in: isoTime,
      clock_out: isoTime,
      correction_note: z.string().trim().min(1).max(500),
    })
    .refine((b) => Date.parse(b.clock_out) > Date.parse(b.clock_in), {
      message: 'Clock-out must be after clock-in',
      path: ['clock_out'],
    }),
  report: z
    .strictObject({
      ...dateWindow,
      group_by: z.enum(['day', 'week', 'month']).default('week'),
      employee_id: id.optional(),
    })
    .refine(ordered, dateError),
};
