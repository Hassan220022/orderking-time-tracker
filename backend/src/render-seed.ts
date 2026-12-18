import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';

const keys = ['DEMO_EMPLOYEE_PASSWORD', 'DEMO_ADMIN_PASSWORD'] as const;
const values = keys.map((key) => {
  const value = process.env[key];
  if (!value || value.length < 16 || Buffer.byteLength(value, 'utf8') > 72) {
    throw new Error(
      `${key} must have at least 16 characters and no more than 72 UTF-8 bytes.`,
    );
  }
  return value;
});
const [employee, admin] = values;
if (!employee || !admin || employee === admin)
  throw new Error('Use different demo employee and manager passwords.');
const template = await readFile(
  new URL('../supabase/seed.template.sql', import.meta.url),
  'utf8',
);
process.stdout.write(
  template
    .replace('__DEMO_EMPLOYEE_BCRYPT__', () => bcrypt.hashSync(employee, 12))
    .replace('__DEMO_ADMIN_BCRYPT__', () => bcrypt.hashSync(admin, 12)),
);
