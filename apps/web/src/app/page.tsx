export default function HomePage() {
  return (
    <main className="min-h-screen bg-neutral-950 text-white">
      <section className="flex flex-col items-center justify-center min-h-screen px-6 text-center">
        <h1 className="text-5xl font-bold mb-4">
          Group chat that can actually{" "}
          <span className="text-brand-primary">book things</span>
        </h1>
        <p className="text-xl text-neutral-400 max-w-xl mb-10">
          Plan activities with your crew. An AI host turns the discussion into a
          booking request. A human admin handles the rest.
        </p>
        <a
          href="/feed"
          className="bg-brand-primary hover:bg-brand-primary-dark text-white font-semibold px-8 py-4 rounded-xl text-lg transition-colors"
        >
          See what&apos;s happening
        </a>
      </section>
    </main>
  );
}
