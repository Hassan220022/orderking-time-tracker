import { isIP } from 'node:net';
import { z } from 'zod';

function isPublishableKey(value: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]{6,}$/.test(value)) return true;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))
    return false;
  try {
    const payload = value.split('.')[1]!;
    return (
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role ===
      'anon'
    );
  } catch {
    return false;
  }
}

const configSchema = z.object({
  SUPABASE_URL: z
    .url()
    .refine((value) => {
      const url = new URL(value);
      return (
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      );
    }, 'Use HTTPS for hosted Supabase, or HTTP only for local loopback')
    .transform((v) => v.replace(/\/+$/, '')),
  SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(20)
    .refine(
      isPublishableKey,
      'Use a Supabase sb_publishable_ key or legacy anon JWT, never a privileged key',
    ),
  SUPABASE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30000)
    .default(10000),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z
    .string()
    .default(
      'http://localhost:5173,http://localhost:8081,http://127.0.0.1:5173,http://127.0.0.1:8081',
    )
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  TRUSTED_PROXY_IPS: z
    .string()
    .default('')
    .transform((v) => [
      ...new Set(
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ])
    .refine(
      (ips) =>
        ips.length <= 10 &&
        ips.every((ip) => !ip.includes('%') && isIP(ip) !== 0),
      'Supply up to ten exact reverse-proxy IPs, not CIDRs or hostnames',
    ),
  PASSWORD_RESET_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .default('info'),
});
export type Config = z.infer<typeof configSchema>;
export const parseConfig = (env: Record<string, unknown> = process.env) =>
  configSchema.parse(env);
