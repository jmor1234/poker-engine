import Link from "next/link";
import { redirect } from "next/navigation";
import { narrate, seatNames } from "../../../src/history";
import { tableById } from "../../../src/ladder";
import { currentUserId } from "../../auth";
import { getStore } from "../../store";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** Every hand of one session, narrated in full, oldest first. Read only. */
export default async function SessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const userId = await currentUserId();
  if (!userId) redirect("/");
  const { sessionId } = await params;
  const store = await getStore();
  const [records, entries] = await Promise.all([store.handsBySession(userId, sessionId), store.entries(userId)]);
  const join = entries.find((e) => e.key === `${sessionId}:join`);

  if (records.length === 0 || !join) {
    return (
      <main className="screen">
        <header className="bar table-bar">
          <Link href="/history" className="small">
            Back
          </Link>
          <div className="bar-center">
            <span className="table-name">History</span>
          </div>
          <div className="bar-right" />
        </header>
        <p className="hint">No hands in this session.</p>
      </main>
    );
  }

  // a join always names its table; an old entry without one shows its session id rather than crashing the page
  const tableName = join.tableId ? tableById(join.tableId).name : sessionId;

  return (
    <main className="screen">
      <header className="bar table-bar">
        <Link href="/history" className="small">
          Back
        </Link>
        <div className="bar-center">
          <span className="table-name">{tableName}</span>
          <span className="blinds">{dateFormat.format(join.at)}</span>
        </div>
        <div className="bar-right" />
      </header>

      {records.map((record) => (
        <article key={record.handIndex} className="hand">
          <pre>{narrate(record, seatNames(record)).join("\n")}</pre>
        </article>
      ))}
    </main>
  );
}
