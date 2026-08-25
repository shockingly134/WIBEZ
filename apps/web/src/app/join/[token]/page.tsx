interface Props {
  params: Promise<{ token: string }>;
}

export default async function JoinPage({ params }: Props) {
  const { token } = await params;
  return (
    <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center px-6">
      <div className="max-w-md w-full text-center">
        <h1 className="text-3xl font-bold mb-3">You&apos;re invited</h1>
        <p className="text-neutral-400 mb-8">
          Join the group on WIBEZ and start planning together.
        </p>
        <p className="text-xs text-neutral-600 font-mono mb-6">token: {token}</p>
        <a
          href="#"
          className="block w-full bg-brand-primary text-white font-semibold py-4 rounded-xl text-lg"
        >
          Accept invite
        </a>
        <p className="text-sm text-neutral-500 mt-4">
          You need a verified phone number to join.
        </p>
      </div>
    </main>
  );
}
