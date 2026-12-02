# Deploying this fork

## Supabase

Use a Supabase project you control. The production project can be reused only
when the `rooms`, `queue_items`, and `chat_messages` tables match this app.
Apply `supabase/migrations/*.sql` in filename order to a fresh project, or
inspect an existing schema and apply only missing migrations. The latest
`20261202000000_persistent_rooms.sql` migration unschedules old room cleanup,
makes the legacy cleanup function a no-op, and removes anonymous room DELETE.
It preserves all existing room rows and queues.

Create a public `chat-images` Storage bucket if chat image uploads are needed.
Only add the storage policies from the initial migration if they do not already
exist. Check RLS before inviting people: upstream uses anonymous guests and
permits broad read/write access to room data.

## Vercel

Import this fork into an account you control. Set these environment variables:

- `NEXT_PUBLIC_SUPABASE_URL`: your Supabase Project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: its publishable key
- `NEXT_PUBLIC_APP_URL`: the production origin, such as `https://example.vercel.app`
- `YOUTUBE_API_KEY` or `YOUTUBE_API_KEYS`: your Google Cloud YouTube Data API key(s)
- `CRON_SECRET`: a random server-side secret for the daily ping
- `GEMINI_API_KEY` (optional): AI auto suggestions

The cron at `/api/cron/keepalive` only reads one room ID. Legacy cleanup
endpoints never remove rooms. The chat, queue and room rows persist between days.
Supabase free projects may still pause under their own inactivity policy; the
cron is intended to keep the project active while the site remains deployed.

Apply `20261202000001_room_admin_credentials.sql` before deploying the admin
password UI. New rooms require an admin password; the creator's browser keeps a
revocable session for 90 days. Anyone with the password can log in as admin on
another device. Existing rooms are preserved, but need a separately verified
owner migration before their admins can log in with a password.

## Browser extension

The extension points to the owned `jamroom-dropatrack-syren1.vercel.app`
domain. If the domain changes, update the extension host permission and each
`API_BASE` before packaging. A prebuilt extension ZIP in the upstream
repository can contain the old URL; always rebuild it from the `extension/`
directory.
