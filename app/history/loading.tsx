import Link from "next/link";

/** Shown while /history fetches entries and tallies. Same header as the page, so Back and the title never flash away. */
export default function HistoryLoading() {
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
      <p className="hint">Loading</p>
    </main>
  );
}
