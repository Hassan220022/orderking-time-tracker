# Mobile · Time Tracker

An Expo SDK 58 / React Native employee time clock built in TypeScript. The app talks to the Fastify API; it does not hold a Supabase secret.

## Run the native app

1. Run the backend and apply its Supabase migrations and demo seed. Use the **OrderKing → Time_Tracker_Task** project if using the hosted environment.
2. In this directory, run `npm ci` with Node.js 24 LTS and copy `.env.example` to `.env.local`.
3. Set `EXPO_PUBLIC_API_URL`: the API's HTTPS URL, or local API `http://localhost:4000` on an iOS simulator, `http://10.0.2.2:4000` on an Android emulator, or your computer's reachable LAN IP on a physical device. Use the same business time zone as the backend.
4. Run `npm run ios` or `npm run android` on a machine with the respective simulator/toolchain, or `npx expo start` for a compatible Expo Go client. Use a standalone/development build (`npx expo run:ios` or `npx expo run:android`) when testing native permissions and delivery of local reminders.
5. Sign in with the [synthetic employee account](../README.md#demo-accounts) and its privately shared password. Registration creates an employee; if confirmation is enabled in Supabase, complete it before signing in.

## Navigation appearance on iPhone

The floating bottom navigation uses Apple’s native Liquid Glass material through `expo-glass-effect` on iOS 26 or later when the installed app and system support it. It uses an opaque surface in the same light/dark theme when **Reduce Transparency** is on, on older iOS, on Android, and on web. Content cards and forms stay opaque on every platform.

Use an Expo SDK 58-compatible Expo Go client or rebuild your custom iOS development client after installing the native dependency. A JavaScript-only update to a custom build made before that dependency was added cannot enable the material.

## Password reset

Use **Forgot password** to request an email code, enter that code and the new password, then sign in again. Password recovery is disabled unless the backend and Supabase email are configured as described in [backend setup](../backend/README.md#setup). The mobile app never saves the recovery code.

## How the app works

- **Clock:** Server-created times are the source of truth. The live readout subtracts both completed and running breaks. The clock pulls current status, policy, planned shift and today's history together and reconciles from the backend after every action. End a running break before clocking out; the app asks for confirmation before recording clock-out. Worked minutes are grouped by the business date on which a time entry starts.
- **Shifts & History:** Navigate weeks or days in the work time zone; view locations, status, worked hours, overtime and correction notes. Pull down to refresh on native. The latest loaded view is kept in memory and marked stale when its refresh fails. It is not a persistent offline cache, and attendance changes are not queued offline.
- **Profile:** Native photo chooser uploads a resized JPEG through the authenticated API. Pick system, light or dark theme; enable optional device-scheduled reminders 15 minutes before a shift and when a break reaches its threshold. The reminder schedule is refreshed with the Clock tab and canceled on logout.
- **Session:** Native session credentials are stored in Expo SecureStore. The app refreshes sessions while the refresh credential remains valid; a revoked or invalid session returns the user to sign-in.

## Checks and web preview

```sh
npm run typecheck
npm test
npm run export:web
```

The web export is a viewable QA/demo build: it uses the same API and UI, but only holds the session in memory; reloading signs out. Native photo and notification features are not available in the browser demo. When building under a read-only home directory, set `EXPO_HOME=/tmp/time-tracker-expo EXPO_NO_TELEMETRY=1`. A Metro bundle alone does not verify iOS Keychain, Android Keystore, reminders or recovery on a physical device.
