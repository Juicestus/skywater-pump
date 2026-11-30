# User evaluation test cases

These are the task cards and test cases for the formative usability study (see the study protocol). The answers are in [answer-key.md](answer-key.md).

## Setup (each laptop, before the first session)

1. Set the laptop's time zone to **US Central**.
2. From the repo root, run `npm run dev` in `client/`, or serve a build.
3. Open `http://localhost:5173/?demo=2` and **bookmark it**. The demo banner should be showing.
4. Check that the sidebar's pump list shows 8 pumps, ML07805 to ML08419.

**Resetting between tasks:** use the bookmark, not the bare URL. Without `?demo=2`, the portal tries to reach the server and shows errors.

## Task cards

Read each card aloud and show it on paper. Start the stopwatch when you finish reading. Stop at the verbal answer or at 120 s. After each task, ask the SEQ: "Overall, how difficult or easy was this task?" (1 = very difficult, 7 = very easy).

| # | Card text | Page(s) exercised | Success when |
|---|---|---|---|
| 1 | Find pump **ML08157** and tell me which chemical it dispenses. | Pump picker in the sidebar | Says "Developer" |
| 2 | For pump **ML08206**, what was the confirmation percentage of its most recent dispense, and at what time did that dispense happen? | Status | Says 96 % and 8:50 AM (to the minute) |
| 3 | Compare pump **ML08142**'s most recent dispense with its previous **10** dispenses. One of them looks different from the rest. Which cycle number is it? | Profiling: add the last 11 dispenses, then overlay | Says cycle 41060 |
| 4 | Pumps **ML07805** and **ML07811** dispense the same chemical. Compare their most recent dispenses. Which one reaches the higher dispense pressure? | Profiling, across two pumps | Says ML07805 |
| 5 | Find cycle **30696** of pump **ML08419**. When did it happen? | Profiling's cycle search, or the dispense history | Says 11/17, 9:07 PM (date and time) |
| 6 | Download a CSV of the dispense summaries for pump **ML08419**'s last **50** dispenses. | Export Data | A summaries CSV with 50 rows is downloaded |

**Confirm page (untimed, about 1 min):** "This page is still being built, so the values are blank. Please open the Confirm page for pump **ML08206** and look it over for about a minute. What do you think this page is for? Is anything about its layout unclear?" Then ask for a clarity rating from 1 (very unclear) to 7 (very clear).

## What to record for each task

- Success (1 or 0, from the answer key)
- Time in seconds, capped at 120
- Navigation errors: wrong page, wrong pump or cycle, or an abandoned path. Keep a tally and a short note.
- Help requests: count each one, and note what was asked
- SEQ rating (1–7)
- Observations: hesitation, backtracking, and think-aloud quotes

## Facilitator checks (dry run before the sessions)

Run through these once on every laptop. Each should match the answer key.

- [ ] Task 1: searching "ML08157" in the pump picker shows a single pump. The chemical shown is Developer.
- [ ] Task 2: on ML08206's Status page, Confirmation is 96 and the time is 8:50:53 AM. All the other summary fields are filled in, with no "-".
- [ ] Task 3: with ML08142's newest 11 dispenses overlaid on Profiling, cycle 41060's fill pressure and dispense position are clearly different from the rest.
- [ ] Task 4: overlaying the newest dispense of ML07805 and of ML07811 shows ML07805's dispense pressure peaking higher.
- [ ] Task 5: searching cycle 30696 for ML08419 finds one dispense at 11/17/2026 9:07:21 PM.
- [ ] Task 6: choosing ML08419's last 50 dispenses on Export Data previews cycles from 30731 down, and the downloaded CSV has 50 data rows.
- [ ] Confirm: the page opens for ML08206 and shows its layout.
- [ ] The bookmark resets the portal to the home page with `?demo=2` still in the URL.

## Automated checks

`npm test` in `client/` runs `test/study-mock.test.ts`. It checks that:

- the dataset still produces every answer above;
- the Task 3 dispense stands out only in its curves;
- the Task 5 cycle isn't on the first page of 10 dispenses;
- no pump in the dataset uses the real ML08333 serial or its fixture name.

The tests can't check how the pages look or what participants can find. The dry run covers that.
