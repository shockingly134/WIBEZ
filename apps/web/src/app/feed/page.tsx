import type { Metadata } from "next";
import { feedApi, sgTime } from "@/lib/api";
import type { FeedPost } from "@wibez/core";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "What people are doing · WIBEZ",
  description:
    "Recaps from groups that went and did something, and open events you can join.",
  openGraph: {
    title: "What people are doing on WIBEZ",
    description: "Real activities, real groups, in Singapore.",
    type: "website",
  },
};

function Avatar({ name, url }: { name: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className="w-9 h-9 rounded-full object-cover" />;
  }
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <div className="w-9 h-9 rounded-full bg-neutral-800 flex items-center justify-center
                    text-xs font-medium text-neutral-300">
      {initials}
    </div>
  );
}

function PostCard({ post }: { post: FeedPost }) {
  const isEvent = post.kind === "open_event";
  const spotsLeft = isEvent && post.capacity !== null
    ? Math.max(0, post.capacity - post.interest_count - 1)
    : null;

  return (
    <article className="rounded-2xl border border-neutral-800 bg-neutral-900/40 overflow-hidden">
      <div className="flex items-center gap-3 p-4">
        <Avatar name={post.author_name} url={post.author_avatar} />
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">
            {post.author_name}
            {post.group_name && (
              <span className="text-neutral-500 font-normal"> · {post.group_name}</span>
            )}
          </p>
          <p className="text-xs text-neutral-500">
            {isEvent && post.event_at
              ? `${post.activity_type ?? "Activity"} · ${sgTime(post.event_at, { weekday: "short" })}`
              : `${post.activity_type ?? "Activity"} · ${sgTime(post.created_at)}`}
          </p>
        </div>
        {isEvent && (
          <span className="ml-auto text-xs px-2 py-1 rounded-full bg-brand-secondary/15
                           text-brand-secondary shrink-0">
            {spotsLeft === 0 ? "Full" : `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left`}
          </span>
        )}
      </div>

      {post.media.length > 0 && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={post.media[0]!.url} alt=""
             className="w-full aspect-[4/3] object-cover bg-neutral-900" />
      )}

      {post.caption && (
        <p className="px-4 pt-4 text-sm text-neutral-200 leading-relaxed">{post.caption}</p>
      )}

      <div className="flex items-center gap-4 px-4 py-3 text-xs text-neutral-500">
        <span>{post.like_count} {post.like_count === 1 ? "like" : "likes"}</span>
        <span>{post.comment_count} {post.comment_count === 1 ? "comment" : "comments"}</span>
        {post.neighbourhood && <span className="ml-auto">{post.neighbourhood}</span>}
        <a href={`/feed/${post.id}`}
           className={`text-brand-primary hover:underline ${post.neighbourhood ? "" : "ml-auto"}`}>
          Open
        </a>
      </div>
    </article>
  );
}

export default async function FeedPage() {
  let posts: FeedPost[] = [];
  let error: string | null = null;
  try {
    posts = await feedApi().feed({ limit: 30 });
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load the feed";
  }

  return (
    <main className="min-h-screen bg-neutral-950 text-white">
      <div className="max-w-lg mx-auto px-4 py-10">
        <header className="mb-8">
          <h1 className="text-2xl font-bold tracking-tight">What people are doing</h1>
          <p className="text-neutral-400 text-sm mt-1">
            Recaps from groups that went and did something, and events you can join.
          </p>
        </header>

        {error && (
          <p className="text-sm text-red-300 rounded-lg border border-red-900/50
                        bg-red-950/30 p-4">{error}</p>
        )}

        {!error && posts.length === 0 && (
          <div className="rounded-2xl border border-neutral-800 p-10 text-center">
            <p className="text-neutral-300 font-medium">Nothing here yet.</p>
            <p className="text-neutral-500 text-sm mt-1">
              The first recap posted by a real group lands here.
            </p>
          </div>
        )}

        <div className="space-y-4">
          {posts.map((p) => <PostCard key={p.id} post={p} />)}
        </div>
      </div>
    </main>
  );
}
