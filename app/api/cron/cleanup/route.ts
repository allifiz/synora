// Retired: rooms and their queues are persistent. Keep this route harmless for
// deployments or external schedulers that still call the old cleanup URL.
export async function GET() {
  return Response.json({ deleted: 0, message: 'Room expiration is disabled.' });
}
