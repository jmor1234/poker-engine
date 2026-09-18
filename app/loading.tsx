/** Shown while `/` resumes the sitting server-side (open() rebuilds the session from stored state). No header: the root page renders either the lobby or the table, and neither's chrome is known yet. */
export default function RootLoading() {
  return (
    <main className="screen narrow">
      <p className="hint">Loading</p>
    </main>
  );
}
