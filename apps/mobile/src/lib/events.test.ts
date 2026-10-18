import { describe, expect, it } from "vitest";
import { eventAttendance } from "./events";
const event = {
  author_id: "host",
  event_at: "2026-11-01T12:00:00+08:00",
  capacity: 2,
  group_id: null,
};
const now = Date.parse("2026-10-15T00:00:00Z");
describe("event attendance controls", () => {
  it("counts host once and ignores interested-only people and duplicate joins", () => {
    expect(
      eventAttendance(
        event,
        [
          { user_id: "host", status: "joined" },
          { user_id: "guest", status: "joined" },
          { user_id: "guest", status: "joined" },
          { user_id: "other", status: "interested" },
        ],
        "other",
        now,
      ),
    ).toMatchObject({ going: 2, spots: 0, canAct: false });
  });
  it("allows withdrawal and host conversion even when full", () => {
    const interests = [{ user_id: "guest", status: "joined" }];
    expect(eventAttendance(event, interests, "guest", now)).toMatchObject({
      joined: true,
      canAct: true,
    });
    expect(eventAttendance(event, interests, "host", now)).toMatchObject({
      host: true,
      canAct: true,
    });
  });
  it("closes past and converted events", () => {
    expect(
      eventAttendance(event, [], "host", Date.parse("2026-11-02")),
    ).toMatchObject({ past: true, canAct: false });
    expect(
      eventAttendance({ ...event, group_id: "group" }, [], "host", now).canAct,
    ).toBe(false);
  });
  it("permits unlimited and undated events but requires a loaded viewer", () => {
    expect(
      eventAttendance(
        { ...event, capacity: null, event_at: null },
        [],
        "guest",
        now,
      ),
    ).toMatchObject({ spots: null, past: false, canAct: true });
    expect(eventAttendance(event, [], undefined, now).canAct).toBe(false);
  });
});
