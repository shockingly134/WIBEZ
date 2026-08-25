interface Props {
  params: Promise<{ id: string }>;
}

export default async function QuotePage({ params }: Props) {
  const { id } = await params;
  return (
    <div className="p-8 max-w-3xl">
      <a href={`/admin/requests/${id}`} className="text-neutral-400 text-sm mb-6 block">← Request</a>
      <h1 className="text-2xl font-bold mb-6">Build Quote — {id}</h1>
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6">
        <p className="text-neutral-400 text-sm">Line-item builder · live receipt preview · send</p>
      </div>
    </div>
  );
}
