import results from "../activityResults.json";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "./Table";

const RULES = results.detectors["Rules alone"];
const OLD_MODEL = results.detectors["Old model alone"];
const TOGETHER = results.detectors["Rules and model together"];
const COLUMNS = [
  ["Rules alone", RULES],
  ["First model alone", OLD_MODEL],
  ["Both together", TOGETHER],
] as const;

const NAMES = {
  "password guessing": "Password guessing",
  "mass download": "Mass download from a stolen account",
  "mass sharing": "Mass sharing",
  "odd hours": "Activity at odd hours",
  "slow copying": "Slow copying over many days",
  "mass deletion": "Mass deletion",
  "slow password guessing": "Slow password guessing",
} as const;

type Attack = keyof typeof NAMES;
type Detector = typeof RULES;

const found = (detector: Detector, name: Attack) => {
  const { attacks, found: count, warned_without_the_attack: chance } = detector.attacks[name];
  return `${String(count)} of ${String(attacks)}${chance > 0 ? `, ${String(chance)} by chance` : ""}`;
};

const right = ({ true_warnings, false_warnings }: Detector) =>
  `${String(true_warnings)} of ${String(true_warnings + false_warnings)}`;

const perDay = (detector: Detector) => String(detector.false_warnings_per_100_users_per_day);

/** The numbers come from results/activity-second-test.json. They are never typed in here. */
export function HowWellItWorks() {
  const rows = [
    ...(Object.keys(NAMES) as Attack[]).map((name) => ({
      name: `${NAMES[name]}, found`,
      isNew: results.held_back_attacks.includes(name),
      value: (detector: Detector) => found(detector, name),
    })),
    { name: "Warnings that were right", isNew: false, value: right },
    { name: "False warnings per 100 users per day", isNew: false, value: perDay },
  ];
  const rare = (detector: Detector) =>
    `${(detector.precision_if_attacks_were_ten_times_rarer * 100).toFixed(1)}%`;
  return (
    <section className="panel text-panel" aria-labelledby="how-well">
      <h2 id="how-well">How well it works</h2>
      <p>
        <strong>Tested on simulated activity.</strong> There is no data from real users, so nobody
        knows yet how well it works for them.
      </p>
      <p>
        <strong>The rules and the model together were not better than the rules alone.</strong> What
        counts as better was fixed before the test. Together they found a little more, but only in{" "}
        {results.comparison.seeds_in_which_both_together_found_more} of 10 groups of users, and more of
        their warnings were wrong. So the rules decide here, and the model only gives a second opinion.
        All of them missed almost all activity at odd hours and most of the slow attacks.
      </p>
      <Table className="result-table" aria-label="Test results">
        <TableHeader columns={["Test", ...COLUMNS.map(([name]) => name)]} />
        <TableBody>
          {rows.map(({ name, isNew, value }) => (
            <TableRow key={name}>
              <TableRowHeader>
                {name}
                {isNew && <small className="quiet">Not used before the final test</small>}
              </TableRowHeader>
              {COLUMNS.map(([column, detector]) => (
                <TableCell key={column} label={column}>
                  {value(detector)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="quiet">
        The test had {results.attacked_users} attacks on {results.user_days.toLocaleString("en-GB")} days
        of single users. Real attacks may be much rarer. With ten times fewer attacks, only about{" "}
        {rare(RULES)} of the warnings of the rules would be right. &quot;By chance&quot; means that the same
        user would have got a warning without the attack.
      </p>
      <p className="quiet">
        No warning does not mean that an account is safe. Somebody who copies a few files a day, or
        works at the usual hours, can stay unnoticed.
      </p>
    </section>
  );
}
