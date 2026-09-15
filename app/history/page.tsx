import { redirect } from "next/navigation";
import { career } from "../../src/history";
import { LADDER } from "../../src/ladder";
import type { SessionHandRecord } from "../../src/table";
import { currentUserId } from "../auth";
import { dollars } from "../../src/history";
import { getStore } from "../store";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const tableName = (tableId: string) => LADDER.find((t) => t.id === tableId)?.name ?? tableId;

/** The player's whole career: sessions and hands, rolled up by room and listed session by session. Read only. */
export default async function HistoryPage() {
  const userId = await currentUserId();
  if (!userId) redirect("/");
  const store = await getStore();
  const entries = await store.entries(userId);
  const sessionIds = entries.filter((e) => e.key.endsWith(":join")).map((e) => e.key.slice(0, -":join".length));
  const recordsBySession = new Map<string, SessionHandRecord[]>();
  for (const sessionId of sessionIds) recordsBySession.set(sessionId, await store.handsBySession(userId, sessionId));
  const { sessions, rooms } = career(entries, recordsBySession);

  return (
    <main className="screen">
      <header className="bar table-bar">
        <a href="/" className="small">
          Back
        </a>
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
          <a key={session.sessionId} href={`/history/${session.sessionId}`} className="session-row">
            <span>{tableName(session.tableId)}</span>
            <span>{dateFormat.format(session.startedAt)}</span>
            <span>{session.hands === 1 ? "1 hand" : `${session.hands} hands`}</span>
            <span className={session.open || session.net === 0 ? "" : session.net > 0 ? "up" : "down"}>{session.open ? "At the table" : dollars(session.net)}</span>
          </a>
        ))}
      </div>
    </main>
  );
}
