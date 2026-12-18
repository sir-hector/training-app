import {
  EQUIPMENT_LABEL,
  EXPERIENCE_LABEL,
  GOAL_KIND_LABEL,
  RACE_DISTANCE_LABEL,
  SPORTS,
  SPORT_LABEL,
  WEEKDAY_LABEL,
} from "@/lib/training-profile/schema";
import { formatDuration } from "@/lib/training-profile/form";
import type { PlanDraftRequest } from "./request";

/** One turn of the conversation with the drafter. */
export type PromptMessage = { role: "user" | "model"; text: string };

/** What a provider sends: instructions, then the conversation so far. */
export type PlanPrompt = { system: string; messages: PromptMessage[] };

const SYSTEM = `You are an experienced endurance and strength coach. You write a multi-week training plan for one athlete from their training data.

Rules:
- Use exactly the number of weeks asked for, numbered from 1.
- Every week has exactly the number of sessions per sport the athlete asked for, unless a rule below says otherwise.
- Sessions go only on the weekdays the athlete can train, with at most one session a day unless they said two a day is fine.
- The minutes of all sessions on one day must not exceed that day's limit, when the day has one.
- Session types per sport: run → run, long_run, tempo or interval; bike → bike; strength → strength or gym; mobility → mobility.
- Give every session a structure of the right kind (strength for strength and gym, intervals for tempo and interval, endurance for run, long_run and bike); leave it out for mobility.
- When the plan ends on a race, the race is in the last week: taper that week, plan nothing on or after race day, and it may have fewer sessions than usual.
- Progress the load gradually, with an easier week every 3–4 weeks, and respect the athlete's experience, equipment and limitations.
- Notes are one or two short sentences for the athlete: the purpose of the session and how hard it should feel.

Reply with JSON only, in the given schema.`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The athlete's training data as plain lines. Reads only the request, so only training data. */
export function describeRequest(r: PlanDraftRequest): string {
  const lines: string[] = [];
  lines.push(`Plan length: ${plural(r.weeks, "week")}.`);

  const { goal } = r;
  lines.push(`Goal: ${GOAL_KIND_LABEL[goal.kind]}.`);
  if (goal.target) lines.push(`Target: ${goal.target}`);
  if (goal.race) {
    const distance = goal.race.distanceKm === null ? "" : `, ${goal.race.distanceKm} km`;
    lines.push(
      `The plan ends on a race: ${WEEKDAY_LABEL[goal.race.weekday]} of week ${r.weeks}${distance}.`,
    );
  }

  const { current } = r;
  lines.push(`Experience: ${EXPERIENCE_LABEL[current.experience]}.`);
  const running = current.running;
  if (running) {
    if (running.weeklyKm !== null) lines.push(`Runs about ${running.weeklyKm} km a week.`);
    if (running.recentResult) {
      const { distance, timeSeconds } = running.recentResult;
      lines.push(
        `Recent result: ${RACE_DISTANCE_LABEL[distance]} in ${formatDuration(timeSeconds)}.`,
      );
    }
    if (running.longestRunKm !== null) {
      lines.push(`Longest run in the last month: ${running.longestRunKm} km.`);
    }
  }
  for (const lift of current.lifts) {
    lines.push(`Lift: ${lift.name}, ${lift.kg} kg × ${lift.reps}.`);
  }
  if (current.limitations) lines.push(`Limitations: ${current.limitations}`);

  const { availability } = r;
  const days = availability.days.map(
    (d) =>
      `${WEEKDAY_LABEL[d.weekday]} (weekday ${d.weekday}${d.maxMinutes ? `, at most ${d.maxMinutes} min` : ""})`,
  );
  lines.push(`Can train on: ${days.join("; ")}.`);
  const sessions = SPORTS.map((s) => `${SPORT_LABEL[s]}: ${availability.sessions[s]}`);
  lines.push(`Sessions per week: ${sessions.join(", ")}.`);
  lines.push(availability.twoPerDay ? "Two sessions a day is fine." : "At most one session a day.");
  lines.push(`Equipment: ${EQUIPMENT_LABEL[availability.equipment]}.`);
  return lines.join("\n");
}

/** The first prompt for a draft. */
export function buildPrompt(request: PlanDraftRequest): PlanPrompt {
  return {
    system: SYSTEM,
    messages: [{ role: "user", text: `Athlete:\n${describeRequest(request)}` }],
  };
}

/** The same conversation, with the rejected reply and what to fix. */
export function retryPrompt(prompt: PlanPrompt, reply: string, errors: string[]): PlanPrompt {
  return {
    system: prompt.system,
    messages: [
      ...prompt.messages,
      { role: "model", text: reply },
      {
        role: "user",
        text: `That plan breaks these rules:\n${errors.map((e) => `- ${e}`).join("\n")}\nReply with the whole corrected plan.`,
      },
    ],
  };
}
