interface Props {
  params: Promise<{ id: string }>;
}

export default async function FeedPostPage({ params }: Props) {
  const { id } = await params;
  return (
    <main className="min-h-screen bg-neutral-950 text-white px-6 py-16 max-w-2xl mx-auto">
      <a href="/feed" className="text-neutral-400 text-sm mb-8 block">← Feed</a>
      <h1 className="text-3xl font-bold mb-2">Post {id}</h1>
      <p className="text-neutral-400">Full post content will appear here.</p>
    </main>
  );
}
