import { defineConfig } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://127.0.0.1:4178',
    browserName: 'chromium',
    viewport: { width: 1360, height: 860 },
    launchOptions: { executablePath },
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4178 --strictPort',
    url: 'http://127.0.0.1:4178',
    reuseExistingServer: !process.env.CI,
    env: {
      VITE_API_URL: 'http://localhost:4000',
      VITE_SUPABASE_URL: 'http://127.0.0.1:4188',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dashboard_fixture',
    },
  },
});
