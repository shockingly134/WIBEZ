import type { FeedPost } from "@wibez/core";

export type ExploreFilter =
  | "all"
  | "joined"
  | "upcoming"
  | "completed"
  | "suggested"
  | "nearby";
export const eventDay = (value: string | Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
const normalise = (value: string) => value.trim().toLowerCase();
export function eventMatch(
  event: FeedPost,
  profile?: { interests: string[]; neighbourhood: string | null } | null,
  now = Date.now(),
) {
  const joined = !!(event.viewer_joined || event.viewer_host);
  const completed =
    !!event.event_at && new Date(event.event_at).getTime() < now;
  const joinable =
    !completed &&
    !event.group_id &&
    (event.capacity === null || event.interest_count + 1 < event.capacity);
  const nearby =
    !!profile?.neighbourhood &&
    !!event.neighbourhood &&
    normalise(profile.neighbourhood) === normalise(event.neighbourhood);
  const interest =
    !!event.activity_type &&
    !!profile?.interests.some(
      (value) => normalise(value) === normalise(event.activity_type!),
    );
  return {
    joined,
    completed,
    joinable,
    nearby,
    interest,
    score: Number(nearby) * 2 + Number(interest),
  };
}
export function exploreEvents(
  events: FeedPost[],
  options: {
    filter: ExploreFilter;
    day: string | null;
    activities?: string[];
    profile?: { interests: string[]; neighbourhood: string | null } | null;
    query?: string;
    includeCommunityPast?: boolean;
    now?: number;
  },
) {
  const now = options.now ?? Date.now();
  return events
    .filter((event) => {
      const state = eventMatch(event, options.profile, now);
      if (
        !state.joined &&
        !state.joinable &&
        !(options.includeCommunityPast && state.completed)
      )
        return false;
      if (
        options.day &&
        (!event.event_at || eventDay(event.event_at) !== options.day)
      )
        return false;
      if (
        options.activities &&
        !options.activities.includes(normalise(event.activity_type ?? ""))
      )
        return false;
      if (
        options.query &&
        ![
          event.caption,
          event.activity_type,
          event.venue_name,
          event.neighbourhood,
          event.author_name,
        ].some((value) =>
          value?.toLowerCase().includes(options.query!.trim().toLowerCase()),
        )
      )
        return false;
      switch (options.filter) {
        case "joined":
          return state.joined;
        case "upcoming":
          return !state.completed;
        case "completed":
          return state.joined && state.completed;
        case "suggested":
          return !state.joined && state.joinable && state.score > 0;
        case "nearby":
          return state.nearby;
        default:
          return true;
      }
    })
    .sort((a, b) => {
      const left = eventMatch(a, options.profile, now),
        right = eventMatch(b, options.profile, now);
      if (left.completed !== right.completed)
        return Number(left.completed) - Number(right.completed);
      if (left.completed)
        return Date.parse(b.event_at!) - Date.parse(a.event_at!);
      if (left.joined !== right.joined)
        return Number(right.joined) - Number(left.joined);
      if (left.score !== right.score) return right.score - left.score;
      return (
        Date.parse(a.event_at ?? a.created_at) -
        Date.parse(b.event_at ?? b.created_at)
      );
    });
}
