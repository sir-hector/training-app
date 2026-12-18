# Inlane

A calendar-based training planner. Each user plans and tracks their own training; a user may also coach a small number of other users.

## Language

### People

**User**:
Anyone with an account. Every user has their own calendar, plans, and stats, whether or not they also coach.
_Avoid_: Account, member, athlete

**Trainer**:
A user who coaches one or more students. A role a user has _in a coaching relationship_, not a kind of account.
_Avoid_: Coach, admin

**Student**:
A user who is coached by a trainer. Every student is also a full user with their own calendar.
_Avoid_: Athlete, client, trainee

**Coaching relationship**:
The link between one trainer and one student that lets the trainer see and plan the student's training. Either side can end it; a student has at most one active coaching relationship, and ended ones are kept as history.
_Avoid_: Connection, subscription, team

**Invite link**:
A single-use, expiring link a trainer shares so that a user can accept them as their trainer.
_Avoid_: Invitation code, referral

**Coaching request**:
A request a user sends to an email address, asking its owner to become their trainer; the addressee sees it in the app once they sign in with that address, and it starts the coaching relationship only once they accept. The sender is never told whether the address has an account.
_Avoid_: Follow request, application

### Training

**Workout**:
One training session on one date in a user's calendar, with a type, optional notes, optional structure, and a done state.
_Avoid_: Training, session, activity

**Assigned workout**:
A workout a trainer added to their student's calendar, one at a time or by applying a plan. It belongs to the student's calendar; the trainer may edit or delete it, but only the student marks it done.
_Avoid_: Trainer workout, prescribed workout

**Workout structure**:
The optional detail of a workout: exercises with sets for strength work, repeats for intervals, or distance/duration for endurance.
_Avoid_: Details, program

**Plan**:
A reusable multi-week program of plan days that can be applied to a calendar starting on a Monday, or so that it ends on an event (its last week is the event's week; plan days after the event are left out): the owner's own calendar, or a student's, where it creates assigned workouts.
_Avoid_: Template, program, block

**Plan day**:
A workout inside a plan, placed by week and weekday rather than by date.
_Avoid_: Plan workout, template day

**Done**:
A workout the user has completed. For strength workouts, done when every exercise is ticked.
_Avoid_: Completed, finished, checked

**Exercise history**:
How one strength exercise has gone over time: each session it was ticked done, on a workout dated today or earlier (the workout itself need not be done yet), with its best set and est. 1RM. Exercises are the same when their names match ignoring case and spacing ("Back squat" = "back squat"); there is no alias merging. Computed from workouts, never stored; the owner and their trainer see it on the Stats page.
_Avoid_: Log, progress, lift history

**Est. 1RM**:
Estimated one-rep max of a set with a weight: weight × (1 + reps / 30) (Epley), for 1–12 reps, rounded to 0.5 kg; a single is its own weight.
_Avoid_: 1RM, max (that's a lift actually done once), e1RM (in the UI)

**Personal record**:
A session of an exercise that beats every earlier one: a higher est. 1RM, a heavier weight, or (for bodyweight sets, which have no weight) more reps. A tie is not a record, and neither is an exercise's first session. Shown as "PR" on the workout and in the exercise history.
_Avoid_: PB, best, max

**Event**:
A date a user trains for, on their calendar: a race (with an optional distance in km), a test, or anything else, with a name and optional notes. Not a workout: it is never done, has no feedback and doesn't count in stats. The calendar counts down the days to every upcoming one ("23 days to go", in calendar days in the user's time zone). Only the calendar's owner adds, edits and deletes events; their trainer sees them read-only, with each student's next event on the Students list.
_Avoid_: Goal, competition, target date, race (that's one kind of event)

**Training profile**:
What a user tells the app about their training, once and editable later: their goal (a race, optionally linked to one of their events, getting stronger, general fitness or losing weight, with an optional target), where they are now (experience, optional running and strength bests, limitations) and their availability (the weekdays they can train, sessions per week per sport, equipment). Asked in a short questionnaire after their first sign-in; until it's finished the calendar shows a dismissible reminder. Only its owner edits it; their trainer sees it read-only. It never holds body weight (that stays in daily check-ins, under weight sharing). The input for drafting plans.
_Avoid_: Questionnaire (that's how it's asked), onboarding, athlete profile, intake

**AI plan draft**:
A plan an AI drafts from its user's training profile, for their own plans only: training data goes to the AI provider (never their name, email, or event names), and only after a one-time consent. It's an ordinary plan of theirs, marked "Drafted by AI" in the editor; they review and edit it, then apply it like any plan. Nothing goes on the calendar on its own. A few drafts per user per day.
_Avoid_: AI plan, generated plan, auto-plan

### Feedback

**Workout feedback**:
What a user reports about one done workout: effort, actual duration, distance, pain, and a note. Always optional.
_Avoid_: Log, review, rating

**Effort**:
How hard a workout felt, from 1 (very easy) to 10 (maximal).
_Avoid_: RPE (in the UI), intensity, difficulty

**Training load**:
Effort multiplied by actual duration in minutes; summed per week to compare training volume across different kinds of workouts.
_Avoid_: Volume, stress, TSS

**Workout comment**:
A short message on one workout, in a thread between the workout's owner and their trainer; both read and post, each deletes only their own, nobody edits. A comment by someone else that the reader hasn't opened yet is unread (a dot on the card). After the coaching relationship ends the trainer loses access, but their comments stay.
_Avoid_: Message, chat, note (that's the workout's own notes)

**Daily check-in**:
A user's once-a-day report on their body: weight, sleep, energy, and soreness. Independent of whether they trained.
_Avoid_: Wellness log, journal, diary

**Readiness**:
The combined picture of sleep, energy, and soreness from daily check-ins; a falling trend is a warning sign.
_Avoid_: Recovery score, form

**Flag**:
A warning shown to a trainer next to a student on the Students list, computed from the student's recent data: pain reported (in the last 7 days), readiness dropping (the last 3 check-ins clearly below the 14 days before), or no check-in for 5 days (only for a student who has checked in before).
_Avoid_: Alert, notification

**Weight sharing**:
A student's choice, per coaching relationship and off by default, to let their trainer see their body weight. Sleep, energy and soreness are always visible to the trainer; weight never leaves the database for them until the student turns sharing on in Settings.
_Avoid_: Weight permission, privacy setting

### Integrations

**Strava activity**:
An activity imported from Strava; visible only to the user who connected, never to their trainer.
_Avoid_: Workout (that is planned in this app), Garmin activity (Garmin reaches the app through Strava)

**Strava suggestion**:
A Strava activity offered on a matching workout (same day, fitting type) in its owner's calendar. The owner confirms it ("Use this"), which marks the workout done and turns the activity's time and distance into their own workout feedback; nothing is marked done automatically, and the trainer only ever sees the resulting feedback.
_Avoid_: Auto-match, sync, import (that's what brings the Strava activity in)

## Example dialogue

> **Dev:** When Ola picks Marek as her trainer, does Marek get a new kind of account?
> **Domain expert:** No. Marek is a normal **user** with his own calendar. The **coaching relationship** makes him Ola's **trainer** and her his **student**.
> **Dev:** And Ola still plans her own **workouts**?
> **Domain expert:** Yes, she's a full user too. Marek can additionally plan for her.

## Flagged ambiguities

- "Training" was used for both a single **workout** and a user's overall training. Use **workout** for the single session.
