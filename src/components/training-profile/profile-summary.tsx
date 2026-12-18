import { format, parseISO } from "date-fns";
import { formatEventDistance } from "@/lib/events/kinds";
import type { TrainingProfileRecord } from "@/lib/training-profile";
import { formatDuration } from "@/lib/training-profile/form";
import {
  EQUIPMENT_LABEL,
  EXPERIENCE_LABEL,
  GOAL_KIND_LABEL,
  RACE_DISTANCE_LABEL,
  SPORTS,
  SPORT_LABEL,
  WEEKDAY_LABEL,
  totalSessions,
  type TrainingProfile,
} from "@/lib/training-profile/schema";

function runningText(running: NonNullable<TrainingProfile["current"]["running"]>): string[] {
  const parts: string[] = [];
  if (running.weeklyKm !== null) parts.push(`${running.weeklyKm} km a week`);
  if (running.recentResult) {
    const { distance, timeSeconds } = running.recentResult;
    parts.push(`${RACE_DISTANCE_LABEL[distance]} in ${formatDuration(timeSeconds)}`);
  }
  if (running.longestRunKm !== null) {
    parts.push(`longest run ${running.longestRunKm} km in the last month`);
  }
  return parts;
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/**
 * A training profile, read-only: on Settings for its owner and on the
 * student's page for their trainer. Shows only what was answered.
 */
export function ProfileSummary({ record }: { record: TrainingProfileRecord }) {
  const { goal, current, availability } = record.profile;
  const event = record.goalEvent;
  const running = current.running ? runningText(current.running) : [];
  const sessions = SPORTS.filter((s) => availability.sessions[s] > 0).map(
    (s) => `${availability.sessions[s]} × ${SPORT_LABEL[s]}`,
  );
  const total = totalSessions(availability.sessions);

  return (
    <div data-slot="training-profile-summary" className="flex flex-col gap-4 text-sm">
      <section aria-labelledby="tp-goal" className="flex flex-col gap-2">
        <h3 id="tp-goal" className="font-medium">
          Goal
        </h3>
        <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5">
          <Row term="Kind">{GOAL_KIND_LABEL[goal.kind]}</Row>
          {event && (
            <Row term="Event">
              {event.name} · {format(parseISO(event.date), "d MMM yyyy")}
              {event.distanceM !== null && ` · ${formatEventDistance(event.distanceM)}`}
            </Row>
          )}
          {goal.target && <Row term="Target">{goal.target}</Row>}
        </dl>
      </section>

      <section aria-labelledby="tp-current" className="flex flex-col gap-2">
        <h3 id="tp-current" className="font-medium">
          Current state
        </h3>
        <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5">
          <Row term="Experience">{EXPERIENCE_LABEL[current.experience]}</Row>
          {running.length > 0 && <Row term="Running">{running.join(" · ")}</Row>}
          {current.lifts.length > 0 && (
            <Row term="Strength">
              <ul className="flex flex-col gap-0.5">
                {current.lifts.map((lift, i) => (
                  <li key={i} className="tabular-nums">
                    {lift.name}: {lift.kg} kg × {lift.reps}
                  </li>
                ))}
              </ul>
            </Row>
          )}
          {current.limitations && (
            <Row term="Limitations">
              <span className="whitespace-pre-wrap">{current.limitations}</span>
            </Row>
          )}
        </dl>
      </section>

      <section aria-labelledby="tp-availability" className="flex flex-col gap-2">
        <h3 id="tp-availability" className="font-medium">
          Availability
        </h3>
        <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5">
          <Row term="Days">
            <ul className="flex flex-wrap gap-1.5">
              {availability.days.map((d) => (
                <li key={d.weekday} className="bg-muted rounded-md px-1.5 py-0.5 tabular-nums">
                  {WEEKDAY_LABEL[d.weekday].slice(0, 3)}
                  {d.maxMinutes !== null && ` · ≤${d.maxMinutes} min`}
                </li>
              ))}
            </ul>
          </Row>
          <Row term="Sessions">
            {total} a week: {sessions.join(", ")}
            {availability.twoPerDay && " (two a day is fine)"}
          </Row>
          <Row term="Equipment">{EQUIPMENT_LABEL[availability.equipment]}</Row>
        </dl>
      </section>
    </div>
  );
}
