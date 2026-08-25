export default function FeedPage() {
  const posts = [
    { id: "1", kind: "recap",      title: "Bouldering at Climb Central", group: "The Crew", date: "23 Aug" },
    { id: "2", kind: "open_event", title: "Board Games Night — 3 spots left", group: null, date: "29 Aug 7pm" },
    { id: "3", kind: "recap",      title: "Kayaking at Punggol",          group: "Weekend Warriors", date: "17 Aug" },
  ] as const;

  return (
    <main className="min-h-screen bg-neutral-950 text-white px-6 py-16">
      <h1 className="text-4xl font-bold mb-2">Feed</h1>
      <p className="text-neutral-400 mb-10">Recaps and open events in Singapore</p>
      <div className="grid gap-4 max-w-2xl">
        {posts.map((post) => (
          <a key={post.id} href={`/feed/${post.id}`}
            className="block bg-neutral-900 border border-neutral-800 rounded-xl p-5 hover:border-neutral-600 transition-colors">
            <div className="flex items-start gap-3">
              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full mt-1 ${
                post.kind === "open_event"
                  ? "bg-brand-primary/20 text-brand-primary"
                  : "bg-neutral-700 text-neutral-300"
              }`}>
                {post.kind === "open_event" ? "Open" : "Recap"}
              </span>
              <div>
                <h2 className="text-lg font-semibold mb-1">{post.title}</h2>
                <p className="text-neutral-400 text-sm">
                  {post.group ? `${post.group} · ` : ""}{post.date}
                </p>
              </div>
            </div>
          </a>
        ))}
      </div>
    </main>
  );
}
