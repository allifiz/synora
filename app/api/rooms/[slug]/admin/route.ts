import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

type Context = { params: Promise<{ slug: string }> };
const cookieName = (slug: string) => `synora_admin_${slug}`;

export async function GET(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const token = request.cookies.get(cookieName(slug))?.value || '';
  if (!token) return NextResponse.json({ admin: false });
  const { data, error } = await supabase.rpc('is_room_admin', { p_slug: slug, p_token: token });
  if (error) return NextResponse.json({ error: 'Could not check admin session.' }, { status: 503 });
  return NextResponse.json({ admin: data === true });
}

export async function POST(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const { password } = await request.json();
  if (typeof password !== 'string' || password.length > 256) return NextResponse.json({ error: 'Invalid password.' }, { status: 400 });
  const { data: token, error } = await supabase.rpc('login_room_admin', { p_slug: slug, p_password: password });
  if (error) return NextResponse.json({ error: 'Login unavailable.' }, { status: 503 });
  if (!token) return NextResponse.json({ error: 'Incorrect admin password.' }, { status: 401 });
  const response = NextResponse.json({ admin: true });
  response.cookies.set(cookieName(slug), token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/', maxAge: 60 * 60 * 24 * 90,
  });
  return response;
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const token = request.cookies.get(cookieName(slug))?.value || '';
  const { setting, value } = await request.json();
  if (!token || typeof setting !== 'string') return NextResponse.json({ error: 'Admin login required.' }, { status: 401 });
  const { data, error } = await supabase.rpc('update_room_admin_setting', {
    p_slug: slug, p_token: token, p_setting: setting, p_value: value,
  });
  if (error) return NextResponse.json({ error: 'Could not save setting.' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Invalid setting or expired admin login.' }, { status: 403 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const token = request.cookies.get(cookieName(slug))?.value || '';
  if (token) await supabase.rpc('logout_room_admin', { p_slug: slug, p_token: token });
  const response = NextResponse.json({ admin: false });
  response.cookies.delete(cookieName(slug));
  return response;
}
