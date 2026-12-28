# Activity warnings

The app looks for unusual account activity and shows it to the admins. It only warns. It never
blocks or disables anyone.

**Tested on simulated activity.** There is no data from real users. The numbers below say how the
detectors do on made-up users and attacks, not how they would do on real ones.

**Simple fixed rules find the warnings. A machine learning model gives a second opinion.** There were
two tests. In the first, the rules did better overall than the model. In the second, the rules and
the model together were not better than the rules alone.

## How it works

1. A small service wakes up every minute and looks at the 10-minute windows that are finished. It
   reads the user ID, time, action and size from the audit log, and nothing else.
2. **The rules** count failed logins, uploads, downloads, shares and removals in the last 10 minutes
   and the last 24 hours. The limits are the same for everybody, also for new users. For example,
   28 downloads or 15 shares in 10 minutes give a warning.
3. **The model** is an Isolation Forest from scikit-learn. It compares 15 measurements with the
   user's own past, the 27 days before the last 24 hours: the actions in 10 minutes and in 24 hours,
   the bytes in 24 hours, and how rare this time of day is. It learned from simulated users without
   attacks. It needs at least 20 actions on 7 different days. Until then, the page shows "Not enough
   activity yet".
4. Each warning says what found it: "Rule" if only a rule did, and "Both" if the model also finds it
   unusual. "Model" is on older warnings, from the time when the model warned alone.
5. The score goes from 0 to 100, and warnings start at 48. It says how far the activity is over the
   limit of a rule: twice the limit gives 74. **It is not a probability.**
6. The reason has the count, what is usual for the user (the median) and where the rule starts.
7. One event is one warning. If it becomes at least 10 points worse within 24 hours, the open warning
   is raised. If an admin has already closed it, there is a new one. In the tests, a raise counts like
   another warning.

If the service was stopped, it looks at the last 24 hours when it starts again. Older windows are left
out. Everything else in the app works without it.

## Second test: rules and model together

The [plan](activity-second-test.md) was committed before anything was built. It has the two new
attack types, the seeds, the variants and what counts as better. The model and the levels were
committed before the final test, which was run once. Nothing was tuned after it.

**Result: both together were not better than the rules alone.** So the rules start the warnings,
as the plan says for this case.

| What had to be true | Rules alone | Both together | True |
|---|---|---|---|
| More attacks found, without the hits by chance | 191 | 200 | yes |
| In at least 7 of the 10 seeds | | in 5 | **no** |
| Precision is not lower | 25.81% | 23.82% | **no** |

Simulated activity: 5,600 new users, 14 days, 76,194 days of single users, 560 attacks.
That is 0.735 attacks per 100 users per day, about as in the first test. In brackets are the lowest
and highest of the 10 seeds, with only 8 attacks of each type in each seed.

|  | Rules alone | First model alone | Both together |
|---|---|---|---|
| Password guessing, found | 80 of 80, 100% (100% to 100%) | 66 of 80, 82.5% (62.5% to 100%) | 80 of 80, 100% (100% to 100%) |
| Mass download, found | 42 of 80, 52.5% (37.5% to 75%) | 36 of 80, 45% (25% to 75%) | 49 of 80, 61.25% (37.5% to 100%) |
| Mass sharing, found | 48 of 80, 60% (37.5% to 87.5%) | 43 of 80, 53.75% (25% to 75%) | 42 of 80, 52.5% (25% to 87.5%) |
| Odd hours, found | 3 of 80, 3.75% (0% to 25%) | 2 of 80, 2.5% (0% to 12.5%) | 1 of 80, 1.25% (0% to 12.5%) |
| Slow copying, found | 3 of 80, 3.75% (0% to 25%) | 10 of 80, 12.5% (0% to 37.5%) | 23 of 80, 28.75% (12.5% to 37.5%) |
| Mass deletion (held back), found | 18 of 80, 22.5% (0% to 50%) | 22 of 80, 27.5% (0% to 50%) | 14 of 80, 17.5% (0% to 50%) |
| Slow password guessing (held back), found | 12 of 80, 15% (0% to 37.5%) | 21 of 80, 26.25% (0% to 62.5%) | 5 of 80, 6.25% (0% to 25%) |
| Warnings that were right (precision) | 264 of 1023, 25.81% (17.19% to 36.84%) | 222 of 943, 23.54% (17.58% to 28.92%) | 308 of 1293, 23.82% (17.89% to 31.36%) |
| False warnings per 100 users per day | 0.9961 (0.7863 to 1.398) | 0.9463 (0.7782 to 1.0746) | 1.2928 (1.003 to 1.5695) |
| Precision if attacks were ten times rarer | 3.36% | 2.99% | 3.03% |

This many of the attacks count as found although the same user would have got a warning in that time
without the attack:

|  | Rules alone | First model alone | Both together |
|---|---|---|---|
| Password guessing | 1 | 2 | 2 |
| Mass download | 2 | 1 | 0 |
| Mass sharing | 3 | 1 | 3 |
| Odd hours | 2 | 2 | 1 |
| Slow copying | 3 | 3 | 3 |
| Mass deletion (held back) | 2 | 0 | 2 |
| Slow password guessing (held back) | 2 | 3 | 3 |

- Both together found more slow copying, probably because of the new measurement. They still missed
  most of it.
- They found less mass sharing, mass deletion and slow password guessing. The model and the new rule
  use a part of the allowed false warnings, so the other rules had to become less strict.
- The limit of 1 false warning per 100 users per day held on the users that chose the levels. On the
  new users, both together went over it.
- All three missed almost all activity at odd hours and most of the slow password guessing.

### The new measurement

Downloads in the last 7 days are compared with the 7-day periods in the 21 days before them. It
needs at least 14 earlier days, so a new user does not look like a slow copier. The rule warns if the
downloads are more than a high but normal week of the user, plus 20, times the level.

### The variants

These six were compared on the users of seed 13 with the five known attacks. The last one was used.

| The 7-day measurement is | Share of the false warnings for the rules | Level of the rules | Level of the model | Found beyond chance, of 250 |
|---|---|---|---|---|
| in the model | 25% | 2.55 | 38 | 114 |
| in the model | 50% | 2.15 | 40 | 115 |
| in the model | 75% | 1.95 | 45 | 111 |
| one more rule | 25% | 2.7 | 39 | 113 |
| one more rule | 50% | 2.35 | 42 | 115 |
| one more rule | 75% | 2.1 | 48 | 117 |

On the same users, the rules alone found 113 of 250 beyond chance. The rules alone had the level 1.85, and
the first model had 37. Both were chosen with the same limit and the same users (seed 12).

## First test: the model alone

The first version warned only with the model. The code is the Git tag `activity-first-test`, and the
results are in `results/activity-final-test.json`. **The simple rules did better overall than that model.**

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
- Nothing was changed after the final test. The second test came later, with new users.

### Results of the first final test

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

- An attacker who stays below the limits is not noticed. The limits are fixed and are in the code.
- Slow copying over many days, slow password guessing and activity at odd hours are mostly missed.
- A quiet user can do much more than usual before a rule warns. The model alone does not warn.
- A harmless backup, handover or cleaning up can give a warning.
- A warning comes up to about 11 minutes after the end of the activity.
- Hours are in UTC. A download is counted when it starts, and again only after 10 minutes. See the
  [design](design.md).

## Repeat it

Each step takes a few minutes and needs no internet after the build.

```powershell
docker build --target check -t securecloud-guardian/activity-evaluation .\activity
```

Train again, and compare the model and the summary with the saved ones:

```powershell
docker run --rm --network none -e OMP_NUM_THREADS=1 -v "${PWD}\results:/results:ro" securecloud-guardian/activity-evaluation sh -c "mkdir /tmp/new && python -m evaluation.train /tmp/new /tmp/new/summary.json && cmp /tmp/new/activity.joblib model/activity.joblib && diff --strip-trailing-cr /tmp/new/summary.json /results/activity-second-training.json && echo The same model and summary."
```

Run the second final test again and compare it with the saved results. It never overwrites them:

```powershell
docker run --rm --network none -e OMP_NUM_THREADS=1 -v "${PWD}\results:/results:ro" securecloud-guardian/activity-evaluation python -m evaluation.final /results/activity-second-training.json /results/activity-second-test.json
```

For the first test, get its code into another folder and follow `docs\activity-warnings.md` there:

```powershell
git worktree add ..\guardian-first-test activity-first-test
```

The page in the app shows [activity-second-test.json](../results/activity-second-test.json).

The tests and sample warnings use the real app: real accounts, uploads, shares and logins. The
app cannot backdate an entry, so `tests/move_activity.sql` then moves these entries into the past
as the database administrator. It is only for copies of the app that are made for tests. The
warnings themselves always come from the running service.
