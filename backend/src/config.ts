import { z } from 'zod';

const configSchema = z.object({
  SUPABASE_URL: z.url().transform((v) => v.replace(/\/+$/, '')),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:8081,http://127.0.0.1:5173,http://127.0.0.1:8081')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  PASSWORD_RESET_REDIRECT: z.url().default('timetracker://reset-password'),
  APP_TIME_ZONE: z.literal('Africa/Cairo').default('Africa/Cairo'),
  LOG_LEVEL: z.enum(['trace','debug','info','warn','error','fatal','silent']).default('info'),
});
export type Config = z.infer<typeof configSchema>;
export const parseConfig = (env: Record<string,unknown> = process.env) => configSchema.parse(env);
