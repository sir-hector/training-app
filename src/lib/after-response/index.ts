import { after } from "next/server";

/**
 * Run `task` once the response has been sent (Next's `after`), so slow side
 * effects such as email neither delay the user nor change what they see.
 * Outside a request (tests, scripts) `after` throws; the task then runs
 * right away and the returned promise settles when it's done.
 *
 * `task` must not throw: nothing is left to catch it once the response is out.
 */
export function afterResponse(task: () => Promise<void>): Promise<void> {
  try {
    after(task);
    return Promise.resolve();
  } catch {
    return task();
  }
}
