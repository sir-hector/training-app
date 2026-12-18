import { describe, expect, it } from "vitest";
import { afterResponse } from "./index";

describe("afterResponse", () => {
  it("outside a request, runs the task right away and settles when it's done", async () => {
    const order: string[] = [];
    await afterResponse(async () => {
      await Promise.resolve();
      order.push("task");
    });
    order.push("after");
    expect(order).toEqual(["task", "after"]);
  });
});
