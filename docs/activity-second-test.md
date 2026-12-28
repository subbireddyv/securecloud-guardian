# Plan for the second test of the activity warnings

This was written and committed before anything for the second test was built. The git history
shows the order. There is no third test.

## What will be built

The simple count rules and the model work together. A warning says if it was found by "Rule",
"Model" or "Both". One new measurement is added for slow copying: downloads in the last 7 days,
compared with the earlier 7-day periods of the same user.

## Two new attack types, used only in the final test

Odd hours and slow copying were seen in the first final test, so they are now known attacks.
These two are new. They are not used to train, to choose a level or to compare variants.

- **Mass deletion.** Somebody logs in to a stolen account and removes files. The number is
  log-normal with a median of 40 (sigma 0.6), plus 5, spread over 5 to 60 minutes. This is the same shape as mass
  download and mass sharing.
- **Slow password guessing.** 5 to 20 wrong passwords a day, for 3 to 10 days, spread evenly over
  day and night. Nobody logs in.

## Users and seeds

All seeds are new. No user is in two steps.

| Step | Seeds | Users | Attacks |
|---|---|---|---|
| Train the model | 11 | 1000 | none |
| Choose the levels | 12 | 4000 | none |
| Compare variants | 13 | 1000 | the five known ones, 50 of each |
| Final test, once | 2001 to 2010 | 560 for each seed | all seven, 80 of each |

## Levels

The limit is 1 false warning per 100 users per day on the users of seed 12. It holds for the rules and
the model together, not for each of them. The rules alone and the old model alone get their levels
on the same users with the same limit, so the comparison is fair. The old model is the model of the
first test, not trained again.

## Variants

Only these six are compared, on the users of seed 13:

- The new measurement is part of the model, or it is one more rule.
- The rules may use 25%, 50% or 75% of the limit on false warnings. The model gets the rest.

The one that finds the most known attacks is used, after subtracting the hits that are only chance.

## What counts as better

Both together are better than the rules alone only if all of this is true in the final test:

1. They find more attacks over all seven types, after subtracting the hits that are only chance.
2. They do so in at least 7 of the 10 seeds.
3. The part of their warnings that is right (precision) is not lower.

If one of these is false, the rules become the main warning: only a rule can start a warning, with the
level of the rules alone. The model then only says if it agrees. The app and the documents will say
that both together were not better.

Nothing else changes after the final test.
