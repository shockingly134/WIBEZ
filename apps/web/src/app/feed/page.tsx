import type { Metadata } from "next";
import { feedApi, sgTime } from "@/lib/api";
import type { FeedPost } from "@wibez/core";
import { CommunityImage } from "@/components/community-image";
import { ApiClientError } from "@wibez/core";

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
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return <CommunityImage src={url} initials={initials} className="w-9 h-9 shrink-0 rounded-full object-cover text-xs font-medium" />;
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
        <CommunityImage src={post.media[0]!.url} alt={`Shared by ${post.author_name}`}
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
  let signInRequired = false;
  try {
    posts = await (await feedApi()).feed({ limit: 30 });
  } catch (e) {
    signInRequired = e instanceof ApiClientError && (e.status === 401 || e.status === 403);
    error = e instanceof Error ? e.message : "Could not load the feed";
  }

  return (
    <main className="wz-community min-h-screen bg-neutral-950 text-white">
      <div className="wz-community-content max-w-lg mx-auto px-4 py-10">
        <header className="mb-8">
          <a href="/" className="wz-community-home">WIBEZ</a>
          <h1 className="text-2xl font-bold tracking-tight">What people are doing</h1>
          <p className="text-neutral-400 text-sm mt-1">
            Recaps from groups that went and did something, and events you can join.
          </p>
        </header>

        {error && (
          <div role={signInRequired ? undefined : "alert"} className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6">
            <h2 className="font-semibold mb-2">{signInRequired ? "Sign in to explore" : "Could not load the feed"}</h2>
            <p className="text-sm text-neutral-400 leading-relaxed">{signInRequired ? "Sign in to see community events and group recaps." : error}</p>
            <a href={signInRequired ? "/login" : "/feed"} className="inline-flex items-center min-h-12 mt-4 text-wz-violet underline">{signInRequired ? "Sign in" : "Try again"}</a>
          </div>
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
