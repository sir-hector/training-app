import { describe, expect, it } from "vitest";
import { decodeDraftEvents, encodeDraftEvent } from "./stream";

describe("draft event stream", () => {
  it("decodes complete lines and carries a partial one over", () => {
    const text =
      encodeDraftEvent({ type: "stage", stage: "drafting" }) +
      encodeDraftEvent({ type: "ping" }) +
      encodeDraftEvent({ type: "done", planId: "p1" });
    const cut = text.length - 10;
    const first = decodeDraftEvents(text.slice(0, cut));
    expect(first.events).toEqual([{ type: "stage", stage: "drafting" }, { type: "ping" }]);
    const second = decodeDraftEvents(first.rest + text.slice(cut));
    expect(second).toEqual({ events: [{ type: "done", planId: "p1" }], rest: "" });
  });
});
