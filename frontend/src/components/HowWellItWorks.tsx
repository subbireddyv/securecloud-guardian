import results from "../activityResults.json";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "./Table";

const MODEL = results.detectors["Isolation Forest"];
const RULES = results.detectors["Fixed rules, counts"];

const NAMES = {
  "password guessing": "Password guessing",
  "mass download": "Mass download from a stolen account",
  "mass sharing": "Mass sharing",
  "odd hours": "Activity at odd hours",
  "slow copying": "Slow copying over many days",
} as const;

type Attack = keyof typeof NAMES;
type Detector = typeof MODEL;

const found = (detector: Detector, name: Attack) => {
  const { attacks, found: count } = detector.attacks[name];
  return `${String(count)} of ${String(attacks)}`;
};

const right = ({ true_warnings, false_warnings }: Detector) =>
  `${String(true_warnings)} of ${String(true_warnings + false_warnings)}`;

const perDay = (detector: Detector) => String(detector.false_warnings_per_100_users_per_day);

/** The numbers come from results/activity-final-test.json. They are never typed in here. */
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
        <strong>Simple fixed rules did better overall.</strong> They found more password guessing and
        mass sharing, and more of their warnings were right. The model found a few more cases of slow
        copying, some of them only by chance. Both missed almost all activity at odd hours and most slow copying.
      </p>
      <Table className="result-table" aria-label="Test results">
        <TableHeader columns={["Test", "This model", "Simple rules"]} />
        <TableBody>
          {rows.map(({ name, isNew, value }) => (
            <TableRow key={name}>
              <TableRowHeader>
                {name}
                {isNew && <small className="quiet">Not used before the final test</small>}
              </TableRowHeader>
              <TableCell label="This model">{value(MODEL)}</TableCell>
              <TableCell label="Simple rules">{value(RULES)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="quiet">
        The test had {results.attacked_users} attacks on {results.user_days.toLocaleString("en-GB")} days
        of single users. Real attacks may be much rarer. With ten times fewer attacks, only about{" "}
        {rare(MODEL)} of the warnings of this model would be right, and {rare(RULES)} with the rules.
      </p>
      <p className="quiet">
        No warning does not mean that an account is safe. Somebody who copies a few files a day, or
        works at the usual hours, can stay unnoticed.
      </p>
    </section>
  );
}
