import Link from "next/link";
import { redirect } from "next/navigation";
import { career, dollars } from "../../src/history";
import { LADDER } from "../../src/ladder";
import { currentUserId } from "../auth";
import { getStore } from "../store";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const tableName = (tableId: string) => LADDER.find((t) => t.id === tableId)?.name ?? tableId;

/** The player's whole career: sessions and hands, rolled up by room and listed session by session. Read only. */
export default async function HistoryPage() {
  const userId = await currentUserId();
  if (!userId) redirect("/");
  const store = await getStore();
  const [entries, tallies] = await Promise.all([store.entries(userId), store.tallies(userId)]);
  const { sessions, rooms } = career(entries, tallies);

  return (
    <main className="screen">
      <header className="bar table-bar">
        <Link href="/" className="small">
          Back
        </Link>
        <div className="bar-center">
          <span className="table-name">History</span>
        </div>
        <div className="bar-right" />
      </header>

      {rooms.length === 0 ? (
        <p className="hint">No sessions yet.</p>
      ) : (
        <table className="rooms">
          <thead>
            <tr>
              <th>Room</th>
              <th>Sessions</th>
              <th>Hands</th>
              <th>Won</th>
              <th>Lost</th>
              <th>Net</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.tableId}>
                <td>{tableName(room.tableId)}</td>
                <td>{room.sessions}</td>
                <td>{room.hands}</td>
                <td>{room.won}</td>
                <td>{room.lost}</td>
                <td className={room.net > 0 ? "up" : room.net < 0 ? "down" : ""}>{dollars(room.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="sessions">
        {[...sessions].reverse().map((session) => (
          <Link key={session.sessionId} href={`/history/${session.sessionId}`} className="session-row">
            <span>{tableName(session.tableId)}</span>
            <span>{dateFormat.format(session.startedAt)}</span>
            <span>{session.hands === 1 ? "1 hand" : `${session.hands} hands`}</span>
            <span className={session.open || session.net === 0 ? "" : session.net > 0 ? "up" : "down"}>{session.open ? "At the table" : dollars(session.net)}</span>
          </Link>
        ))}
      </div>
    </main>
  );
}
