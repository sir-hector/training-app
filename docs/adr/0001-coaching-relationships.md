# Coaching relationships with student-owned calendars

The PRD rejected multi-user features ("this is a single-user planner"). We reversed that for a handful of real users: any user can be another user's **trainer** through a **coaching relationship** (one trainer per student, started by an invite link or a coaching request). It is a relationship between ordinary accounts, not an account type, so trainers keep their own calendars.

A **coaching request** is addressed to an email and matched to a user only when that user views their requests, so the sender learns nothing about which addresses have accounts.

Data access changes from "only your own rows" to "your own rows, plus your students' rows where the relationship grants it". The student stays in control of their calendar: a trainer can see everything and add **assigned workouts**, can edit or delete only workouts they added, and never marks anything done. Every workout records who created it so this can be enforced and shown.

**Events** (the races and tests a student trains for) are the student's alone to add, edit and delete; the trainer sees them, and their countdown, read-only. They are the student's goals, not the trainer's plan, so unlike assigned workouts there is nothing for the trainer to add.

A student's **training profile** (goal, current state, availability) follows the same rule as events: the student fills it in and edits it; their active trainer reads it, on the student's page; an ended trainer reads nothing.

Body weight is the exception to "see everything": it is private by default and the student opts in per relationship (**weight sharing**, `share_weight` on the relationship); the trainer's check-in read masks the column in SQL until then, so it never reaches their browser.

## Considered Options

- **Trainer as an account type** with a separate app: rejected, trainers train too and it needs a roles system.
- **Trainer can edit everything**: simpler, but the student loses control of their own calendar and "done" stops meaning "I trained".
