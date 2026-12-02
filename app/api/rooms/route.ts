import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  const { slug, name, username, isPublic, password } = await request.json();
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,49}$/.test(slug)
      || typeof name !== 'string' || name.trim().length < 1 || name.length > 50
      || typeof username !== 'string' || typeof password !== 'string'
      || password.length < 8 || password.length > 256) {
    return NextResponse.json({ error: 'Enter a room name and an admin password (at least 8 characters).' }, { status: 400 });
  }
  const { data: token, error } = await supabase.rpc('create_owned_room', {
    p_slug: slug, p_name: name, p_username: username, p_public: isPublic === true, p_password: password,
  });
  if (error) {
    return NextResponse.json({ error: error.code === '23505' ? 'This room name is already taken.' : 'Could not create room.' }, { status: error.code === '23505' ? 409 : 500 });
  }
  const response = NextResponse.json({ slug });
  response.cookies.set(`synora_admin_${slug}`, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/', maxAge: 60 * 60 * 24 * 90,
  });
  return response;
}
