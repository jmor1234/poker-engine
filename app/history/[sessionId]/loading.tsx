import Link from "next/link";

/** Shown while a session's hands are fetched. Same header as the page; the room name isn't known yet, so the title stays "History". */
export default function SessionLoading() {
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
      <p className="hint">Loading</p>
    </main>
  );
}
