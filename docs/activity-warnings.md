# Activity warnings

A machine learning model looks for account activity that is unusual for a user, and shows
it to the admins. It only warns. It never blocks or disables anyone.

**Tested on simulated activity.** There is no data from real users. The numbers below say
how the detectors do on made-up users and attacks, not how they would do on real ones.

**Simple fixed rules did better overall than the model.** With the same limit on false
warnings, they found more password guessing and mass sharing, and more of their warnings
were right. The model found more slow copying, but still only a few cases, some of them by
chance. No detector found more than a few cases of activity at odd hours.

## How it works

1. A small service wakes up every minute and looks at the 10-minute windows that are
   finished. It reads the user ID, time, action and size from the audit log, and nothing else.
2. For each user who was active, it measures 15 things: six kinds of action in the last 10
   minutes (logins, failed logins, uploads, downloads, shares, removals), the same six in the
   last 24 hours, the uploaded and downloaded bytes in the last 24 hours, and how rare this
   time of day is for the user.
3. Each amount is compared with the user's own past, which is the 27 days before the last 24
   hours. The comparison uses a high but normal value of the user (the 90th percentile).
   Less than usual never counts.
4. An Isolation Forest from scikit-learn turns the 15 numbers into a score from 0 to 100. It
   learned from simulated users without attacks. The score says how unusual the activity is.
   **It is not a probability.**
5. From a score of 38 there is a warning. A user gets one warning in 24 hours, and another only
   if its score is at least 10 points higher.
6. The reason names the measurement that raised the score the most, and a second one if it
   was at least half as important. "Usual" in the reason is the median of the user's past.

A user needs at least 20 actions on at least 7 different days before the last 24 hours.
Until then the page shows "Not enough activity yet", and there are no warnings.

If the service was stopped, it looks at the last 24 hours when it starts again. Older windows
are left out. Everything else in the app works without it.

## The test

The simulator is `activity/evaluation/simulator.py`. All its numbers are guesses about how
people could behave.

- **Users:** office workers (40%), occasional users (30%), team leads, photographers and shift
  workers (10% each). Each user has their own amounts, hours and file sizes. One in ten is new.
- **Harmless surprises:** a backup of many files, a project handed over, a forgotten password,
  cleaning up, and work at another time of day.
- **Attacks:** password guessing, mass download and mass sharing from a stolen account,
  activity at odd hours, and slow copying over 5 to 10 days.

| Step | Seeds | Users | Attacks |
|---|---|---|---|
| Train the model | 1 | 1000 | none |
| Choose the warning levels | 2 | 1000 | none |
| Compare variants of the model | 3 | 1000 | the three known ones, 50 of each |
| Final test, run once | 1001 to 1010 | 400 for each seed | all five, 80 of each |

- No user is in two steps. Odd hours and slow copying were **held back**: they were not used
  in any step before the final test.
- 12 variants of the model were compared on the users of seed 3, and the best was kept. The
  numbers of that step are in `results/activity-training.json`.
- Every detector got the lowest level with at most 1 false warning per 100 users per day on
  the users of seed 2.
- The fixed rules are the same for everybody, for example 15 downloads in 10 minutes. One
  factor makes all of them stricter or looser. The second set also has a rule for the night.
- Nothing was changed after the final test.

## Results of the final test

Simulated activity: 4,000 users, 14 days, 54,338 days of single users, 400 attacks. That is
0.7361 attacks per 100 users per day. The ranges in brackets are the lowest and highest of the
10 seeds. Each seed has only 8 attacks of each type, so the ranges are wide.

| | Isolation Forest | Fixed rules, counts | Fixed rules, counts and night |
|---|---|---|---|
| Password guessing, found | 66 of 80, 82.5% (62.5% to 100%) | 80 of 80, 100% (100% to 100%) | 78 of 80, 97.5% (87.5% to 100%) |
| Mass download, found | 41 of 80, 51.25% (25% to 100%) | 40 of 80, 50% (25% to 62.5%) | 29 of 80, 36.25% (12.5% to 62.5%) |
| Mass sharing, found | 45 of 80, 56.25% (25% to 87.5%) | 51 of 80, 63.75% (37.5% to 87.5%) | 34 of 80, 42.5% (12.5% to 75%) |
| Odd hours (held back), found | 3 of 80, 3.75% (0% to 12.5%) | 2 of 80, 2.5% (0% to 12.5%) | 4 of 80, 5% (0% to 25%) |
| Slow copying (held back), found | 10 of 80, 12.5% (0% to 25%) | 2 of 80, 2.5% (0% to 12.5%) | 7 of 80, 8.75% (0% to 25%) |
| Warnings that were right (precision) | 186 of 644, 28.88% (21.33% to 35.94%) | 237 of 644, 36.8% (25.29% to 42.86%) | 188 of 796, 23.62% (18.28% to 29.85%) |
| False warnings per 100 users per day | 0.8429 (0.6907 to 1.0898) | 0.749 (0.5515 to 1.2006) | 1.1189 (0.8694 to 1.3828) |
| Precision if attacks were ten times rarer | 3.9% | 5.5% | 3% |

**Precision depends on how common attacks are.** Real attacks may be much rarer than in this
test. The last row shows what would happen then: almost all warnings would be false.

Some attacks count as found although the same user would have got a warning in that time
without the attack. This is how many:

| | Isolation Forest | Fixed rules, counts | Fixed rules, counts and night |
|---|---|---|---|
| Password guessing | 2 | 0 | 0 |
| Mass download | 2 | 0 | 1 |
| Mass sharing | 1 | 2 | 2 |
| Odd hours (held back) | 1 | 2 | 2 |
| Slow copying (held back) | 4 | 2 | 7 |

The level was chosen for at most 1 false warning per 100 users per day. In the final test the
rules with the night rule went over it.

## Limits

- An attacker who goes slowly can stay below the level. After some weeks, the slow copying
  even becomes part of what is usual.
- Somebody who works at the usual hours and in the usual amounts is not noticed.
- New users are not checked.
- A harmless backup, handover or journey can give a warning.
- Hours are in UTC. A user who travels looks as if they work at odd hours.
- A warning comes up to about 11 minutes after the end of the activity.
- A download is counted when it starts, and again only after 10 minutes. See the
  [design](design.md).

## Repeat it

This needs about a minute for each step on a normal computer, and no internet after the build.

```powershell
docker build --target check -t securecloud-guardian/activity-evaluation .\activity
```

Train again and compare with the saved model and summary:

```powershell
docker run --rm --network none -e OMP_NUM_THREADS=1 -v "${PWD}\results:/results:ro" securecloud-guardian/activity-evaluation sh -c "mkdir /tmp/new && python -m evaluation.train /tmp/new /tmp/new/summary.json && cmp /tmp/new/activity.joblib model/activity.joblib && diff --strip-trailing-cr /tmp/new/summary.json /results/activity-training.json && echo The same model and summary."
```

Run the final test again and compare with the saved results. It never overwrites them:

```powershell
docker run --rm --network none -e OMP_NUM_THREADS=1 -v "${PWD}\results:/results:ro" securecloud-guardian/activity-evaluation python -m evaluation.final /results/activity-training.json /results/activity-final-test.json
```

The results are in [activity-final-test.json](../results/activity-final-test.json). The page in
the app shows the same file.

The tests and sample warnings use the real app: real accounts, uploads, shares and logins. The
app cannot backdate an entry, so `tests/move_activity.sql` then moves these entries into the past
as the database administrator. It is only for copies of the app that are made for tests. The
warnings themselves always come from the running service.
