-- Room ownership is a password plus a remembered, revocable browser session.
-- Public listeners can still read rooms and operate the shared player.
CREATE TABLE public.room_admin_credentials (
  room_id uuid PRIMARY KEY REFERENCES public.rooms(id) ON DELETE CASCADE,
  password_hash text NOT NULL
);
CREATE TABLE public.room_admin_sessions (
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (room_id, token_hash)
);
CREATE INDEX room_admin_sessions_expiry ON public.room_admin_sessions(expires_at);
ALTER TABLE public.room_admin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_admin_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_admin_credentials, public.room_admin_sessions FROM anon, authenticated;

-- Remove public ownership and privacy writes. Playback and presence remain shared.
REVOKE INSERT, UPDATE, DELETE ON public.rooms FROM anon, authenticated;
GRANT UPDATE (current_song_index, current_playback_time, playback_updated_at,
  volume, is_playing, repeat, auto_suggest, last_active_at,
  listener_snapshot, snapshot_at, updated_at) ON public.rooms TO anon, authenticated;
DROP POLICY IF EXISTS "Anyone can insert rooms" ON public.rooms;
DROP POLICY IF EXISTS "Anyone can delete rooms" ON public.rooms;

CREATE OR REPLACE FUNCTION public.create_owned_room(
  p_slug text, p_name text, p_username text, p_public boolean, p_password text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_token text;
BEGIN
  IF p_slug !~ '^[a-z0-9][a-z0-9-]{0,49}$' OR length(trim(p_name)) < 1
     OR length(p_name) > 50 OR length(p_password) < 8 OR length(p_password) > 256 THEN
    RAISE EXCEPTION 'Invalid room name or password';
  END IF;
  INSERT INTO public.rooms(slug, name, created_by, is_public, default_role, user_roles, auto_suggest)
  VALUES (p_slug, trim(p_name), left(p_username, 80), coalesce(p_public,false), 'dj', '{}'::jsonb, true)
  RETURNING id INTO v_id;
  INSERT INTO public.room_admin_credentials(room_id,password_hash)
  -- Hash the entire password first: bcrypt alone ignores bytes after its 72-byte limit.
  VALUES(v_id, extensions.crypt(
    encode(extensions.digest(convert_to(p_password, 'UTF8'), 'sha256'), 'hex'),
    extensions.gen_salt('bf', 10)));
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.room_admin_sessions(room_id,token_hash,expires_at)
  VALUES(v_id, encode(extensions.digest(v_token,'sha256'),'hex'), now() + interval '90 days');
  RETURN v_token;
END $$;

CREATE OR REPLACE FUNCTION public.login_room_admin(p_slug text, p_password text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_hash text; v_token text;
BEGIN
  SELECT r.id,c.password_hash INTO v_id,v_hash FROM public.rooms r
  JOIN public.room_admin_credentials c ON c.room_id=r.id WHERE r.slug=p_slug;
  IF v_hash IS NULL OR p_password IS NULL OR v_hash <> extensions.crypt(
    encode(extensions.digest(convert_to(p_password, 'UTF8'), 'sha256'), 'hex'), v_hash) THEN
    RETURN NULL;
  END IF;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.room_admin_sessions(room_id,token_hash,expires_at)
  VALUES(v_id, encode(extensions.digest(v_token,'sha256'),'hex'), now() + interval '90 days');
  RETURN v_token;
END $$;

CREATE OR REPLACE FUNCTION public.is_room_admin(p_slug text, p_token text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.rooms r JOIN public.room_admin_sessions s ON s.room_id=r.id
    WHERE r.slug=p_slug AND s.token_hash=encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex')
      AND s.expires_at>now() AND length(coalesce(p_token,''))=64);
$$;

CREATE OR REPLACE FUNCTION public.update_room_admin_setting(
  p_slug text, p_token text, p_setting text, p_value jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.is_room_admin(p_slug,p_token) THEN RETURN false; END IF;
  SELECT id INTO v_id FROM public.rooms WHERE slug=p_slug;
  IF p_setting='privacy' AND jsonb_typeof(p_value)='boolean' THEN
    UPDATE public.rooms SET is_public=(p_value::text)::boolean WHERE id=v_id;
  ELSIF p_setting='default_role' AND p_value #>> '{}' IN ('dj','moderator') THEN
    UPDATE public.rooms SET default_role=p_value #>> '{}' WHERE id=v_id;
  ELSIF p_setting='user_role' AND p_value->>'role' IN ('dj','moderator','muted')
       AND length(coalesce(p_value->>'user_id','')) BETWEEN 1 AND 100 THEN
    UPDATE public.rooms SET user_roles=jsonb_set(coalesce(user_roles,'{}'::jsonb),
      ARRAY[p_value->>'user_id'],to_jsonb(p_value->>'role')) WHERE id=v_id;
  ELSE
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.logout_room_admin(p_slug text, p_token text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.room_admin_sessions s USING public.rooms r
  WHERE s.room_id=r.id AND r.slug=p_slug
    AND s.token_hash=encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex');
$$;

REVOKE ALL ON FUNCTION public.create_owned_room(text,text,text,boolean,text),
  public.login_room_admin(text,text), public.is_room_admin(text,text),
  public.update_room_admin_setting(text,text,text,jsonb),
  public.logout_room_admin(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_owned_room(text,text,text,boolean,text),
  public.login_room_admin(text,text), public.is_room_admin(text,text),
  public.update_room_admin_setting(text,text,text,jsonb),
  public.logout_room_admin(text,text) TO anon, authenticated;
