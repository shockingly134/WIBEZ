import { describe, expect, it } from "vitest";
import type { FeedPost } from "@wibez/core";
import { eventDay, exploreEvents } from "./explore";
const now = Date.parse("2026-10-15T00:00:00Z");
const base: FeedPost = {
  id: "new",
  kind: "open_event",
  caption: "Bowling night",
  activity_type: "bowling",
  event_at: "2026-10-17T18:00:00+08:00",
  capacity: 4,
  created_at: "2026-10-01T00:00:00Z",
  group_id: null,
  author_id: "host",
  author_name: "Host",
  author_avatar: null,
  group_name: null,
  venue_name: "Bowl",
  neighbourhood: "Bishan",
  like_count: 0,
  comment_count: 0,
  interest_count: 0,
  liked_by_me: false,
  media: [],
};
const profile = { interests: ["Bowling"], neighbourhood: "bishan" };
const past = {
  ...base,
  id: "past",
  event_at: "2026-09-01T18:00:00+08:00",
  viewer_joined: true,
};
const options = { filter: "all" as const, day: null, now, profile };
describe("unified Explore events", () => {
  it("keeps joined past and future, hides unrelated past and full unjoined events", () => {
    const events = [
      base,
      past,
      { ...past, id: "unjoined", viewer_joined: false },
      { ...base, id: "full", interest_count: 3 },
      { ...base, id: "mine-full", interest_count: 3, viewer_joined: true },
    ];
    expect(exploreEvents(events, options).map((e) => e.id)).toEqual([
      "mine-full",
      "new",
      "past",
    ]);
  });
  it("filters joined/hosting and completed separately", () => {
    const hosting = { ...base, id: "hosting", viewer_host: true };
    expect(
      exploreEvents([base, past, hosting], {
        ...options,
        filter: "joined",
      }).map((e) => e.id),
    ).toEqual(["hosting", "past"]);
    expect(
      exploreEvents([base, past, hosting], {
        ...options,
        filter: "completed",
      }).map((e) => e.id),
    ).toEqual(["past"]);
  });
  it("ranks real interest/area matches and does not infer missing location", () => {
    const unknown = {
      ...base,
      id: "unknown",
      neighbourhood: null,
      activity_type: "cycling",
    };
    expect(exploreEvents([unknown, base], options).map((e) => e.id)).toEqual([
      "new",
      "unknown",
    ]);
    expect(
      exploreEvents([unknown, base], { ...options, filter: "nearby" }).map(
        (e) => e.id,
      ),
    ).toEqual(["new"]);
    expect(
      exploreEvents([unknown, base], { ...options, filter: "suggested" }).map(
        (e) => e.id,
      ),
    ).toEqual(["new"]);
    expect(
      exploreEvents([base], { ...options, profile: null, filter: "suggested" }),
    ).toEqual([]);
  });
  it("combines Singapore dates, activity and search filters", () => {
    expect(eventDay("2026-10-16T18:00:00Z")).toBe("2026-10-17");
    expect(
      exploreEvents([base], {
        ...options,
        day: "2026-10-17",
        activities: ["bowling"],
        query: "Bishan",
      }),
    ).toHaveLength(1);
    expect(exploreEvents([base], { ...options, day: "2026-10-16" })).toEqual(
      [],
    );
  });
});

describe("community archive fallback", () => {
  it("only includes unrelated past events when the archive is explicitly enabled", () => {
    const archive = {...past, viewer_joined:false};
    expect(exploreEvents([archive],options)).toEqual([]);
    expect(exploreEvents([archive],{...options,includeCommunityPast:true})).toEqual([archive]);
    expect(exploreEvents([archive],{...options,includeCommunityPast:true,day:"2026-10-15"})).toEqual([]);
    expect(exploreEvents([archive],{...options,includeCommunityPast:true,filter:"joined"})).toEqual([]);
  });
});
