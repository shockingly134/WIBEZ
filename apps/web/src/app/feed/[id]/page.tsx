import type { Metadata } from "next";
import { feedApi, sgTime } from "@/lib/api";
import { CommunityImage } from "@/components/community-image";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

async function loadPost(id: string) {
  try {
    return await (await feedApi()).getPost(id);
  } catch {
    return null;
  }
}

/**
 * These pages are the organic reach — a link pasted into someone else's chat
 * has to preview properly for a person who has never signed in.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = await loadPost((await params).id);
  if (!post) return { title: "Post · WIBEZ" };

  const what = post.activity_type ?? "an activity";
  const title = post.kind === "open_event"
    ? `Join ${post.author_name} for ${what}`
    : `${post.group_name ?? post.author_name} went ${what}`;
  const description = post.caption ?? "On WIBEZ — a group chat that can actually book things.";

  return {
    title: `${title} · WIBEZ`,
    description,
    openGraph: {
      title, description, type: "article",
      images: post.media[0] ? [{ url: post.media[0].url }] : undefined,
    },
  };
}

export default async function PostPage({ params }: Props) {
  const { id } = await params;
  const post = await loadPost(id);

  if (!post) {
    return (
      <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center px-6">
        <div className="text-center max-w-sm">
          <h1 className="text-2xl font-semibold mb-2">This post is gone</h1>
          <p className="text-neutral-400">
            It was taken down, or the link is wrong.
          </p>
          <a href="/feed" className="inline-block mt-6 text-sm text-brand-primary hover:underline">
            See what else is happening
          </a>
        </div>
      </main>
    );
  }

  const isEvent = post.kind === "open_event";
  const joined = post.interests.filter((i) => i.status === "joined").length;
  const spotsLeft = post.capacity !== null ? Math.max(0, post.capacity - joined - 1) : null;

  return (
    <main className="min-h-screen bg-neutral-950 text-white">
      <div className="max-w-lg mx-auto px-4 py-10">
        <a href="/feed" className="text-sm text-neutral-500 hover:text-neutral-300">← Feed</a>

        <header className="mt-6 mb-5">
          <p className="text-sm text-neutral-500">
            {post.group_name ?? post.author_name}
            {post.activity_type && ` · ${post.activity_type}`}
          </p>
          <h1 className="text-2xl font-bold tracking-tight mt-1">
            {isEvent ? "Open event" : "Recap"}
          </h1>
          <p className="text-sm text-neutral-500 mt-1">
            {isEvent && post.event_at
              ? sgTime(post.event_at, { weekday: "long" })
              : sgTime(post.created_at)}
            {post.venue_name && ` · ${post.venue_name}`}
          </p>
        </header>

        {post.media.length > 0 && (
          <div className="space-y-2 mb-5">
            {post.media.map((m, i) => (
              <CommunityImage key={i} src={m.url} alt={`Shared by ${post.author_name}`}
                   className="w-full rounded-2xl object-cover bg-neutral-900" />
            ))}
          </div>
        )}

        {post.caption && (
          <p className="text-neutral-200 leading-relaxed">{post.caption}</p>
        )}

        {isEvent && (
          <div className="mt-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
            <p className="text-sm font-medium mb-1">
              {spotsLeft === 0
                ? "This one is full."
                : `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left`}
            </p>
            <p className="text-sm text-neutral-400">
              {joined} {joined === 1 ? "person has" : "people have"} joined so far. Open WIBEZ
              to take a spot — when the event fills, it becomes a group with its own chat.
            </p>
            <a href="/"
               className="mt-4 block w-full bg-brand-primary hover:bg-brand-primary-dark
                          transition text-white font-semibold py-3 rounded-xl text-center">
              Open in WIBEZ
            </a>
          </div>
        )}

        <div className="flex items-center gap-4 mt-6 text-sm text-neutral-500">
          <span>{post.like_count} {post.like_count === 1 ? "like" : "likes"}</span>
          <span>{post.comments.length} {post.comments.length === 1 ? "comment" : "comments"}</span>
        </div>

        {post.comments.length > 0 && (
          <section className="mt-6 space-y-4">
            {post.comments.map((cm) => (
              <div key={cm.id} className="text-sm">
                <p className="text-neutral-400">
                  <span className="text-neutral-200 font-medium">{cm.display_name}</span>{" "}
                  {cm.body}
                </p>
                <p className="text-xs text-neutral-600 mt-0.5">{sgTime(cm.created_at)}</p>
              </div>
            ))}
          </section>
        )}

        <p className="text-xs text-neutral-600 mt-10">
          WIBEZ is a group chat that can actually book things. 18+, Singapore.
        </p>
      </div>
    </main>
  );
}
