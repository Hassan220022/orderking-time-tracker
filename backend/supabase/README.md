# Supabase workspace

The authoritative schema and forward changes are in `migrations/`. Apply them in order in a new Time Tracker project. For an existing Time Tracker environment, apply only pending migrations. `seed.template.sql` is not a migration and must not be linked into production seeds; render it using the private credential workflow in the [backend README](../README.md).

Five exposed tables are RLS-protected. Read access is granted to authenticated roles; approved mutations use individually checked RPCs. The underlying privileged functions sit in a non-exposed `tracker_private` schema with a fixed empty search path. Never add that schema to the exposed API schema list. The two Storage buckets are private. The Realtime publication includes time entries and breaks.
