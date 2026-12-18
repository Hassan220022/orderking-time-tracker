import { STATUS_CODES } from 'node:http';
import Fastify, { type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { v } from './validation.js';
import {
  registerAuth,
  fields,
  publicProfile,
  type ProfileRow,
} from './auth.js';
import {
  collectBatches,
  HttpError,
  pageOrEmpty,
  parseBody,
  parseQuery,
  requireResult,
} from './http.js';
import {
  currentReportWeek,
  makeReport,
  reportAddDays,
  reportCsv,
  reportDayBoundary,
  reportWeekStart,
  reportQueryWindows,
  type ReportEntry,
} from './reports.js';

const max = (a: string, b: string) => (a > b ? a : b);
const routeId = (request: FastifyRequest) => v.id.parse(request.params).id;

export async function createApp(
  config: Config,
  transport: typeof fetch = fetch,
) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers.set-cookie',
      ],
    },
    bodyLimit: 16 * 1024,
    trustProxy: config.TRUSTED_PROXY_IPS.length
      ? config.TRUSTED_PROXY_IPS
      : false,
  });
  await app.register(cors, {
    origin: (origin, callback) =>
      callback(null, !origin || config.CORS_ORIGINS.includes(origin)),
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Date', 'Content-Disposition'],
  });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  const protect = registerAuth(app, config, transport);
  type Identity = Awaited<ReturnType<typeof protect>>;
  const signedProfile = async (ctx: Identity) => {
    const path = ctx.profile.avatar_path;
    if (!path) return publicProfile(ctx.profile);
    const link = await ctx.db.storage
      .from('tracker-avatars')
      .createSignedUrl(path, 3600);
    return publicProfile(ctx.profile, link.data?.signedUrl ?? null);
  };
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.protocol === 'https')
      reply.header('Strict-Transport-Security', 'max-age=31536000');
    return payload;
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({
      statusCode: 404,
      error: 'Not Found',
      message: 'The requested route does not exist.',
    }),
  );
  app.setErrorHandler((error, request, reply) => {
    let code = 500;
    let message = 'The request could not be completed.';
    if (error instanceof ZodError) {
      code = 400;
      message = error.issues
        .map((i) => `${i.path.join('.') || 'request'}: ${i.message}`)
        .join('; ')
        .slice(0, 450);
    } else if (error instanceof HttpError) {
      code = error.statusCode;
      message = error.message;
    } else if (
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      code = error.statusCode;
      message =
        code === 429
          ? 'Too many requests. Try again shortly.'
          : code === 413
            ? 'The request exceeds the upload limit.'
            : 'Check the request body and try again.';
    } else {
      request.log.error(
        { msg: error instanceof Error ? error.message : 'Unexpected failure' },
        'Request failed',
      );
    }
    return reply.code(code).send({
      statusCode: code,
      error: STATUS_CODES[code] ?? 'Error',
      message,
    });
  });

  app.get('/health', async (r) => {
    parseQuery(r, v.empty);
    return { status: 'ok' };
  });
  app.get('/auth/me', async (req) => {
    parseQuery(req, v.empty);
    return signedProfile(await protect(req));
  });
  app.patch(
    '/auth/avatar',
    {
      bodyLimit: 2_850_000,
      config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
    },
    async (req) => {
      const ctx = await protect(req);
      const body = parseBody(req, v.avatar);
      const bytes = Buffer.from(body.data_base64, 'base64');
      const type = body.content_type;
      const matches =
        type === 'image/png'
          ? bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : type === 'image/jpeg'
            ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
            : bytes.toString('ascii', 0, 4) === 'RIFF' &&
              bytes.toString('ascii', 8, 12) === 'WEBP';
      if (!matches || bytes.length > 2_097_152 || bytes.length < 12)
        throw new HttpError(
          400,
          'Upload a matching PNG, JPEG or WebP image under 2 MB.',
        );
      const path = `${ctx.uid}/avatar.${type.split('/')[1]}`;
      requireResult(
        await ctx.db.storage
          .from('tracker-avatars')
          .upload(path, bytes, { contentType: type, upsert: true }),
      );
      requireResult(await ctx.db.rpc('tracker_set_avatar', { p_path: path }));
      // Keep at most one file per accepted extension; removing a previous path
      // here can race a concurrent upload of the old format and delete its image.
      return signedProfile({
        ...ctx,
        profile: { ...ctx.profile, avatar_path: path },
      });
    },
  );

  app.get('/employees', async (req) => {
    parseQuery(req, v.empty);
    const { db } = await protect(req, true);
    const people = await collectBatches<ProfileRow>((first, last) =>
      db
        .from('profiles')
        .select(fields)
        .eq('role', 'employee')
        .order('name')
        .order('id')
        .range(first, last),
    );
    return { items: people.map((p) => publicProfile(p)) };
  });
  app.get('/break-rules', async (req) => {
    parseQuery(req, v.empty);
    const { db } = await protect(req);
    return {
      items: requireResult(
        await db
          .from('break_rules')
          .select('id,min_work_minutes,required_break_minutes')
          .order('min_work_minutes'),
      ),
    };
  });
  app.get('/shifts/my', async (req) => {
    const q = parseQuery(req, v.myShifts);
    const { db, uid } = await protect(req);
    const items = await collectBatches((first, last) => {
      let query = db
        .from('shifts')
        .select('*')
        .eq('user_id', uid)
        .neq('status', 'cancelled')
        .order('planned_start')
        .order('id');
      // Include overnight shifts that overlap the selected range.
      if (q.from) query = query.gt('planned_end', reportDayBoundary(q.from));
      if (q.to)
        query = query.lt(
          'planned_start',
          reportDayBoundary(reportAddDays(q.to, 1)),
        );
      return query.range(first, last);
    });
    return { items };
  });
  app.get('/shifts', async (req) => {
    const q = parseQuery(req, v.shifts);
    const { db } = await protect(req, true);
    const monday = q.week ? reportWeekStart(q.week) : undefined;
    const from = q.from ?? monday;
    const to = q.to ?? (monday ? reportAddDays(monday, 6) : undefined);
    const items = await collectBatches((first, last) => {
      let query = db
        .from('shifts')
        .select('*')
        .order('planned_start')
        .order('id');
      if (q.employee_id) query = query.eq('user_id', q.employee_id);
      if (from) query = query.gt('planned_end', reportDayBoundary(from));
      if (to)
        query = query.lt(
          'planned_start',
          reportDayBoundary(reportAddDays(to, 1)),
        );
      return query.range(first, last);
    });
    return { items };
  });
  app.post('/shifts', async (req, reply) => {
    const p_data = parseBody(req, v.newShift);
    const { db } = await protect(req, true);
    const shift = requireResult(
      await db.rpc('tracker_write_shift', { p_id: null, p_data }),
    );
    return reply.code(201).send(shift);
  });
  app.patch('/shifts/:id', async (req) => {
    const p_id = routeId(req),
      p_data = parseBody(req, v.editShift);
    const { db } = await protect(req, true);
    return requireResult(await db.rpc('tracker_write_shift', { p_id, p_data }));
  });

  const clock = async (
    ctx: Identity,
    action: string,
    id?: string,
    data?: Record<string, unknown>,
  ) => {
    const entryId = requireResult(
      await ctx.db.rpc('tracker_clock', {
        p_action: action,
        ...(id ? { p_id: id } : {}),
        ...(data ? { p_data: data } : {}),
      }),
    );
    // The clock transaction has already committed. An expired read token here
    // must not look like a rejected write and trigger a second client mutation.
    const fetched = await ctx.db
      .from('tracker_entry_view')
      .select('*')
      .eq('id', entryId)
      .single();
    if (fetched.error || !fetched.data)
      throw new HttpError(
        502,
        'The change was saved. Refresh to see the entry.',
      );
    return { entry: fetched.data };
  };
  app.post('/time-entries/clock-in', async (req) => {
    parseBody(req, v.empty);
    return clock(await protect(req), 'clock_in');
  });
  app.post('/time-entries/clock-out', async (req) => {
    parseBody(req, v.empty);
    return clock(await protect(req), 'clock_out');
  });
  app.post('/time-entries/:id/breaks', async (req) => {
    parseBody(req, v.empty);
    const id = routeId(req);
    return clock(await protect(req), 'break_start', id);
  });
  app.patch('/breaks/:id/end', async (req) => {
    parseBody(req, v.empty);
    const id = routeId(req);
    return clock(await protect(req), 'break_end', id);
  });
  app.get('/time-entries/current', async (req) => {
    parseQuery(req, v.empty);
    const { db, uid } = await protect(req);
    return {
      entry: requireResult(
        await db
          .from('tracker_entry_view')
          .select('*')
          .eq('user_id', uid)
          .is('clock_out', null)
          .maybeSingle(),
      ),
    };
  });
  const listEntries = async (req: FastifyRequest, all: boolean) => {
    const q = parseQuery(req, v.entries);
    const { db, uid } = await protect(req, all);
    const employee = all ? q.employee_id : uid;
    function requestRows(head = false) {
      let query = db
        .from('tracker_entry_view')
        .select('*', { count: 'exact', head })
        .order('clock_in', { ascending: false })
        .order('id');
      if (employee) query = query.eq('user_id', employee);
      if (q.status) query = query.eq('status', q.status);
      if (q.open !== undefined)
        query = q.open
          ? query.is('clock_out', null)
          : query.not('clock_out', 'is', null);
      if (q.from) {
        const lower = reportDayBoundary(q.from);
        query = q.overlaps
          ? query.or(`clock_out.gt.${lower},clock_out.is.null`)
          : query.gte('clock_in', lower);
      }
      if (q.to)
        query = query.lt('clock_in', reportDayBoundary(reportAddDays(q.to, 1)));
      return query;
    }
    const first = (q.page - 1) * q.limit;
    const page = await pageOrEmpty(
      await requestRows().range(first, first + q.limit - 1),
      async () => {
        const count = await requestRows(true);
        requireResult(count);
        return count.count ?? 0;
      },
    );
    return { ...page, page: q.page, limit: q.limit };
  };
  app.get('/time-entries/my', (req) => listEntries(req, false));
  app.get('/time-entries', (req) => listEntries(req, true));
  app.patch('/time-entries/:id', async (req) => {
    const data = parseBody(req, v.correction),
      id = routeId(req);
    return clock(await protect(req, true), 'correct', id, data);
  });
  app.patch('/time-entries/:id/approve', async (req) => {
    parseBody(req, v.empty);
    const id = routeId(req);
    return clock(await protect(req, true), 'approve', id);
  });

  const report = async (req: FastifyRequest) => {
    const q = parseQuery(req, v.report);
    const { db, uid } = await protect(req, true);
    const now = new Date(),
      { today, monday, sunday } = currentReportWeek(now);
    const from =
      q.from ?? (q.to ? reportAddDays(q.to, -27) : reportAddDays(monday, -14));
    const to = q.to ?? (q.from ? max(from, today) : sunday);
    if (to < from || to > reportAddDays(from, 366))
      throw new HttpError(
        400,
        'Choose a reporting window no longer than 367 days.',
      );
    let head = db
      .from('time_entries')
      .select('id', { count: 'exact', head: true })
      .is('clock_out', null);
    if (q.employee_id) head = head.eq('user_id', q.employee_id);
    const active = await head;
    requireResult(active);
    const rows: ReportEntry[] = [];
    for (const { lower, upper } of reportQueryWindows(
      from,
      to,
      monday,
      sunday,
    )) {
      const batch = await collectBatches<ReportEntry>((first, last) => {
        let query = db
          .from('tracker_entry_view')
          .select(
            'user_id,clock_in,clock_out,worked_minutes,overtime_minutes,late_minutes',
          )
          .gte('clock_in', lower)
          .lt('clock_in', upper)
          .order('clock_in')
          .order('id');
        if (q.employee_id) query = query.eq('user_id', q.employee_id);
        return query.range(first, last);
      });
      rows.push(...batch);
    }
    return {
      db,
      uid,
      result: makeReport(
        rows,
        active.count ?? 0,
        q.group_by,
        from,
        to,
        q.employee_id,
        now,
      ),
      from,
      to,
    };
  };
  app.get('/reports/summary', async (req) => (await report(req)).result);
  app.get('/reports/export', async (req, reply) => {
    const { db, uid, result, from, to } = await report(req);
    const data = reportCsv(result);
    const filename = `time-report-${from}-to-${to}.csv`;
    requireResult(
      await db.storage
        .from('tracker-exports')
        .upload(`${uid}/latest.csv`, Buffer.from(data), {
          contentType: 'text/csv',
          upsert: true,
        }),
    );
    return reply
      .type('text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(data);
  });

  return app;
}
