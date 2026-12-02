import { createClient } from '@supabase/supabase-js';

// Vercel invokes this daily. It only pings the database; it never deletes data.
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
  const { error } = await supabase.from('rooms').select('id').limit(1);
  if (error) {
    console.error('Keepalive ping failed:', error);
    return Response.json({ error: 'Database ping failed' }, { status: 500 });
  }
  return Response.json({ success: true, timestamp: new Date().toISOString() });
}
