# User evaluation answer key

For the facilitator and note-taker only. Do not show it to participants.

All values come from the `?demo=2` dataset in `client/src/studyMockProfiles.ts`, and `client/test/study-mock.test.ts` checks them. **Times are US Central** (the portal shows each laptop's local time), so every team laptop must be set to Central time.

## Scoring

| Task | Pump | Correct answer (score 1) |
|---|---|---|
| 1. Find a pump | ML08157 (TRK31 1-3 DEV) | **Developer** |
| 2. Read the last dispense | ML08206 (TRK32 2-1 R1.PI) | **96 %** confirmation, at **8:50:53 AM** on 11/18/2026 (cycle 9386). Accept the time to the minute. |
| 3. Find an abnormal dispense | ML08142 (TRK31 1-1 BARC) | Cycle **41060**. The 11 dispenses shown run from 41055 to 41065. |
| 4. Compare two pumps | ML07805 vs ML07811 (both Negative Resist) | **ML07805** (TRK30 2-1 R2.NEG). Its dispense pressure peaks around 18 psi, against around 14 psi. |
| 5. Find an older dispense | ML08419 (TRK32 1-2 TARC) | Cycle **30696** was at **9:07:21 PM on 11/17/2026**. Accept the time to the minute; the date must be included. |
| 6. Export data | ML08419 (TRK32 1-2 TARC) | A **dispense summaries** CSV with **50 rows**, cycles 30682 to 30731 (4:27:33 PM 11/17 to 8:47:12 AM 11/18) |
| Confirm page | ML08206 (TRK32 2-1 R1.PI) | Not scored (open feedback and a 1–7 clarity rating) |

## Wrong answers worth logging as navigation errors

- **Task 1:** "Thinner" means they picked **ML08175**, which has a serial a lot like ML08157.
- **Task 2:** Any confirmation other than 96 means they read the wrong pump or an older dispense. All the others are 97–100.
- **Task 3:** The odd cycle's summary numbers (confirmation, volumes, average pressure) are normal **on purpose**, so the only way to find it is through the curves. Its fill pressure is about 40 % higher and its dispense stroke is about 40 % shorter. Note it if a participant looks only at the table.
- **Task 4:** "ML07850" means they picked the third Negative Resist pump (TRK30 1-1 R4.NEG). Its peak falls between the other two.
- **Task 5:** Cycle 30696 isn't on the first page of 10 dispenses, so participants have to search or page through. Note which they did.
- **Task 6:**
  - A trace-data export, or a file without 50 rows, is a failure.
  - "Last 7 days" or "Last 2 weeks" gives all **60** dispenses, which is also a failure.
  - "Today" gives about 27.

## Dataset at a glance

8 pumps, each with 60 dispenses 20 minutes apart. The newest data is from the morning of 11/18/2026.

| Serial | Name | Chemical | Cycles | Latest dispense (Central) | Role |
|---|---|---|---|---|---|
| ML07805 | TRK30 2-1 R2.NEG | Negative Resist | 73112–73171 | 9:10:20 AM | Task 4: higher pressure |
| ML07811 | TRK30 2-2 R2.NEG | Negative Resist | 72958–73017 | 9:07:19 AM | Task 4: lower pressure |
| ML07850 | TRK30 1-1 R4.NEG | Negative Resist | 70431–70490 | 9:03:38 AM | Distractor |
| ML08142 | TRK31 1-1 BARC | BARC | 41006–41065 | 9:00:37 AM | Task 3 |
| ML08157 | TRK31 1-3 DEV | Developer | 18790–18849 | 8:56:55 AM | Task 1 |
| ML08175 | TRK31 2-3 THN | Thinner | 22514–22573 | 8:53:54 AM | Distractor for Task 1 |
| ML08206 | TRK32 2-1 R1.PI | Polyimide | 9327–9386 | 8:50:53 AM | Task 2, Confirm page |
| ML08419 | TRK32 1-2 TARC | Topcoat | 30672–30731 | 8:47:12 AM | Tasks 5 and 6 |

## Changing the data

If the sessions move to another day, change `NEWEST` in `studyMockProfiles.ts`, run `npm test` in `client/`, and update the times above. The cycle numbers don't change.
