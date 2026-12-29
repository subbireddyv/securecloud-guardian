import { useAdminData, type AdminPageProps } from "../adminData";
import type { Session } from "../api";
import { Link } from "../components/Link";
import { NodesStat } from "../components/NodesStat";
import { LoadProblem, NodeWarning } from "../components/PageProblems";
import { RecoveryReminder } from "../components/RecoveryReminder";
import { SpaceUsed } from "../components/SpaceUsed";
import { Stat } from "../components/Stat";
import { count, formatSize } from "../format";
import type { HealthState } from "../nodes";

async function load(session: Session) {
  const [overview, account] = await Promise.all([session.admin.overview(), session.account()]);
  return { ...overview, account };
}

export function OverviewPage({ health, ...props }: AdminPageProps & { health: HealthState }) {
  const { data, loadProblem, refresh } = useAdminData(props, load);
  return (
    <main id="main" className="page">
      <h1 tabIndex={-1}>Overview</h1>
      <NodeWarning health={health} files={[]} />
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      <RecoveryReminder session={props.session} account={data?.account} />
      <ul className="stats">
        <Stat name="Active accounts" value={data?.activeUsers}>
          <span className="quiet">
            {data && `${String(data.waitingUsers)} waiting, ${String(data.disabledUsers)} disabled`}
          </span>
        </Stat>
        <Stat name="Space used by everyone" value={data && formatSize(data.usedBytes)}>
          {data && <SpaceUsed used={data.usedBytes} limit={data.totalLimitBytes} />}
        </Stat>
        <NodesStat health={health} />
      </ul>
      <section aria-labelledby="day">
        <h2 id="day">Last 24 hours</h2>
        <ul className="stats is-small">
          <Stat name="Logins" value={data?.logins} />
          <Stat name="Failed logins" value={data?.failedLogins} />
          <Stat name="Uploads" value={data?.uploads} />
          <Stat name="Downloads" value={data?.downloads} />
        </ul>
      </section>
      <section className="panel text-panel" aria-labelledby="warnings">
        <h2 id="warnings">Activity warnings</h2>
        <p>
          {data && (data.openWarnings === 0 ? "No open warnings." : <strong>{count(data.openWarnings, "open warning")}</strong>)}{" "}
          <Link href="/admin/warnings">See the activity warnings</Link>
        </p>
      </section>
      <section className="panel text-panel" aria-labelledby="sign-up">
        <h2 id="sign-up">Sign-up</h2>
        <p>
          {data &&
            (data.openSignUp
              ? "Open. Anyone who can reach this website can create an account."
              : "Invite only. A new person needs a code from an admin.")}{" "}
          <Link href="/admin/settings">Change this in the settings</Link>
        </p>
        <p className="quiet">
          You see counts, sizes and times. The names and the content of files are encrypted for the
          people who own them, and no admin can open them.
        </p>
      </section>
    </main>
  );
}
