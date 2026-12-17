# Mobile · Time Tracker

An Expo SDK 58 / React Native employee time clock built in TypeScript. The app talks to the Fastify API; it does not hold a Supabase secret.

## Run the native app

1. Run the backend and apply its Supabase migrations and demo seed. Use the **OrderKing → Time_Tracker_Task** project if using the hosted environment.
2. In this directory, run `npm ci` with Node.js 24 LTS and copy `.env.example` to `.env.local`.
3. Set `EXPO_PUBLIC_API_URL`: the API's HTTPS URL, or local API `http://localhost:4000` on an iOS simulator, `http://10.0.2.2:4000` on an Android emulator, or your computer's reachable LAN IP on a physical device. Use the same business time zone as the backend.
4. Run `npm run ios` or `npm run android` on a machine with the respective simulator/toolchain, or `npx expo start` for a compatible Expo Go client. Use a standalone/development build (`npx expo run:ios` or `npx expo run:android`) when testing the custom reset link and native permission handling.
5. Use the seeded employee credentials documented at the repository root. Registration creates an employee; if confirmation is enabled in Supabase, complete it before signing in.

## Password reset

Set backend `PASSWORD_RESET_REDIRECT=timetracker://reset-password` and add that **exact** URL to the hosted project's Auth → URL Configuration → Redirect URLs. The default Supabase recovery email template must retain the confirmation link. Open the email on a device with the custom-scheme development/standalone build installed. The app parses the standard recovery fragment, sends the new password to the backend using the temporary recovery token, erases it from app state, and returns the user to sign-in. It never saves the recovery token. The custom URL scheme is for this challenge; before a production app-store release, use verified universal/app links for recovery. Hosted Supabase's default email sender may only deliver to team addresses; use approved SMTP or a local Supabase dev mailbox before testing arbitrary recipients.

## How the app works

- **Clock:** Server-created times are the source of truth. The live readout subtracts both completed and running breaks. The clock pulls current status, policy, planned shift and today's history together and reconciles from the backend after every action. End a running break before clocking out. Worked minutes are grouped by the business date on which a time entry starts.
- **Shifts & History:** Navigate weeks or days in the work time zone; view locations, status, worked hours, overtime and correction notes. Pull down to refresh on native.
- **Profile:** Native photo chooser uploads a resized JPEG through the authenticated API. Pick system, light or dark theme; enable optional device-scheduled reminders 15 minutes before a shift and when a break reaches its threshold. The reminder schedule is refreshed with the Clock tab and canceled on logout.
- **Session:** Native access token and expiry are stored in Expo SecureStore; the app signs out on expiry or a protected API 401. It does not store the refresh token or silently extend an expired session.

## Checks and web preview

```sh
npm run typecheck
npm test
npm run export:web
```

The web export is a viewable QA/demo build: it uses the same API and UI, but only holds the session in memory; reloading signs out. Native photo, notification and deep-link features are not available in the browser demo. When building under a read-only home directory, set `EXPO_HOME=/tmp/time-tracker-expo EXPO_NO_TELEMETRY=1`. A Metro bundle alone does not verify iOS Keychain, Android Keystore, reminders or recovery on a physical device.
