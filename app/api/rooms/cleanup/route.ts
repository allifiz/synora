// Retired: a room must survive inactivity so its link and music queue persist.
export async function POST() {
  return Response.json({ deleted: 0, message: 'Room expiration is disabled.' });
}
