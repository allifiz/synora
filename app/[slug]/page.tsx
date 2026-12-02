import { supabase } from '@/lib/supabase';
import RoomClient from '@/components/room/RoomClient';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ogImageVersion, ogImagePath } from '@/lib/share';

// ── Dynamic OG metadata per room ──────────────────────────────────────────
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;

  const { data: room } = await supabase
    .from('rooms')
    .select('name, slug, snapshot_at')
    .eq('slug', slug)
    .single();

  const roomName = room?.name ?? slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  // template in layout.tsx appends " · DropATrack" — so just use the room name here
  const title = roomName;
  const ogTitle = `${roomName} — listening now on DropATrack`;
  const description = `Drop tracks and listen together in real-time inside "${roomName}".`;

  // Versioned so each share-time snapshot is a fresh CDN cache key
  const ogImageUrl = ogImagePath(slug, ogImageVersion(room?.snapshot_at));

  return {
    title,
    description,
    openGraph: {
      title: ogTitle,
      description,
      type: 'website',
      url: `/${slug}`,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `${roomName} — DropATrack Room`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function RoomPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  // Prevent asset/metadata paths (e.g. /favicon.ico) from being treated as room slugs.
  const isValidRoomSlug = /^[a-z0-9-]+$/i.test(slug);
  if (!isValidRoomSlug) {
    notFound();
  }

  // Fetch room data server-side
  const { data: room } = await supabase
    .from('rooms')
    .select('*')
    .eq('slug', slug)
    .single();

  // Rooms can only be created with an admin credential.
  if (!room) {
    notFound();
  }

  // Fetch queue
  const { data: queue } = await supabase
    .from('queue_items')
    .select('*')
    .eq('room_id', room.id)
    .order('is_suggested', { ascending: true })
    .order('position', { ascending: true, nullsFirst: false })
    .order('suggested_position', { ascending: true, nullsFirst: false });

  return <RoomClient initialRoom={room} initialQueue={queue || []} />;
}
