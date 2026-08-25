interface Props {
  params: Promise<{ id: string }>;
}

export default async function RequestDetailPage({ params }: Props) {
  const { id } = await params;
  return (
    <div className="p-8 max-w-3xl">
      <a href="/admin" className="text-neutral-400 text-sm mb-6 block">← Queue</a>
      <h1 className="text-2xl font-bold mb-1">Request {id}</h1>
      <p className="text-neutral-400 text-sm mb-8">Group · members · extracted summary</p>
      <div className="flex gap-3">
        <a href={`/admin/requests/${id}/quote`}
           className="bg-brand-primary text-white font-semibold px-5 py-2 rounded-lg text-sm">
          Quote
        </a>
        <button className="bg-neutral-800 text-white px-5 py-2 rounded-lg text-sm">Decline</button>
        <button className="bg-neutral-800 text-white px-5 py-2 rounded-lg text-sm">Ask for info</button>
        <button className="bg-neutral-800 text-white px-5 py-2 rounded-lg text-sm">Hold</button>
      </div>
    </div>
  );
}
