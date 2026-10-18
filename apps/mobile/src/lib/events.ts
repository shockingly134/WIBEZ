export function eventAttendance(
  event: {
    author_id: string;
    event_at: string | null;
    capacity: number | null;
    group_id: string | null;
  },
  interests: { user_id: string; status: string }[],
  viewerId: string | undefined,
  now = Date.now(),
) {
  const memberIds = new Set(
    interests
      .filter(
        (person) =>
          person.status === "joined" && person.user_id !== event.author_id,
      )
      .map((person) => person.user_id),
  );
  const going = memberIds.size + 1;
  const spots =
    event.capacity === null ? null : Math.max(0, event.capacity - going);
  const past = !!event.event_at && new Date(event.event_at).getTime() < now;
  const host = viewerId === event.author_id;
  const joined = !!viewerId && memberIds.has(viewerId);
  return {
    going,
    spots,
    past,
    host,
    joined,
    canAct:
      !!viewerId && !past && !event.group_id && (host || joined || spots !== 0),
  };
}
