import type { Metadata } from "next";
import { publicApi } from "@/lib/api";
import type { InvitePreview } from "@wibez/core";

interface Props {
  params: Promise<{ token: string }>;
}

async function loadPreview(token: string): Promise<InvitePreview | null> {
  try {
    return await publicApi.previewInvite(token);
  } catch {
    return null;
  }
}

/** The link gets pasted into group chats — the preview card is the first impression. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const preview = await loadPreview((await params).token);
  if (!preview?.valid) {
    return { title: "Invite · WIBEZ", description: "This invite link is no longer active." };
  }
  const title = `Join ${preview.group.name} on WIBEZ`;
  const description =
    `${preview.group.member_count} ${preview.group.member_count === 1 ? "person is" : "people are"} ` +
    `already in. WIBEZ turns your group chat into a booked activity.`;
  return { title, description, openGraph: { title, description, type: "website" } };
}

const DEAD_LINK_COPY: Record<string, { heading: string; body: string }> = {
  invite_expired: {
    heading: "This link has expired",
    body: "Invite links last a couple of weeks. Ask whoever sent it for a fresh one — it takes them two taps.",
  },
  invite_revoked: {
    heading: "This link was turned off",
    body: "Someone in the group revoked it. Ask them for a new link if you should be in there.",
  },
  invite_exhausted: {
    heading: "This link is used up",
    body: "It hit its limit on how many people could join with it. A new link will work.",
  },
  group_archived: {
    heading: "That group has wound down",
    body: "The group is no longer active, so there is nothing to join.",
  },
  invite_not_found: {
    heading: "We don't recognise this link",
    body: "Check you copied the whole thing — the last few characters matter.",
  },
};

function Initials({ name }: { name: string }) {
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-brand-primary to-brand-primary-dark
                    flex items-center justify-center text-2xl font-bold tracking-tight">
      {initials}
    </div>
  );
}

export default async function JoinPage({ params }: Props) {
  const { token } = await params;
  const preview = await loadPreview(token);

  if (!preview || !preview.valid) {
    const copy = DEAD_LINK_COPY[preview?.reason ?? "invite_not_found"]
      ?? DEAD_LINK_COPY.invite_not_found!;
    return (
      <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center px-6">
        <div className="max-w-sm w-full text-center">
          <div className="w-14 h-14 rounded-2xl bg-neutral-900 border border-neutral-800
                          flex items-center justify-center mx-auto mb-6 text-2xl">·</div>
          <h1 className="text-2xl font-semibold mb-3">{copy.heading}</h1>
          <p className="text-neutral-400 leading-relaxed">{copy.body}</p>
          <a href="/" className="inline-block mt-8 text-sm text-neutral-500 hover:text-neutral-300">
            What is WIBEZ?
          </a>
        </div>
      </main>
    );
  }

  const { group, uses_left } = preview;

  return (
    <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center px-6 py-16">
      <div className="max-w-sm w-full">
        <div className="flex flex-col items-center text-center">
          <Initials name={group.name} />
          <p className="text-sm text-neutral-500 mt-6 mb-1">You&apos;ve been invited to</p>
          <h1 className="text-3xl font-bold tracking-tight">{group.name}</h1>
          {group.neighbourhood && (
            <p className="text-neutral-400 mt-1">{group.neighbourhood}</p>
          )}
          <p className="text-sm text-neutral-500 mt-4">
            {group.member_count} {group.member_count === 1 ? "person" : "people"} already in
          </p>
        </div>

        <div className="mt-10 rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
          <p className="text-sm font-medium mb-3">What happens in here</p>
          <ul className="space-y-2.5 text-sm text-neutral-400">
            <li className="flex gap-3">
              <span className="text-brand-primary">1</span>
              Your group decides what it wants to do.
            </li>
            <li className="flex gap-3">
              <span className="text-brand-primary">2</span>
              The group&apos;s AI host turns the chat into a booking request.
            </li>
            <li className="flex gap-3">
              <span className="text-brand-primary">3</span>
              A real person books it and sends everyone a receipt.
            </li>
          </ul>
          <p className="text-xs text-neutral-500 mt-4 pt-4 border-t border-neutral-800">
            Planning something that needs no booking? The host helps you sort it and gets
            out of the way. That stays free, always.
          </p>
        </div>

        <a
          href={`wibez://join/${token}`}
          className="mt-8 block w-full bg-brand-primary hover:bg-brand-primary-dark transition
                     text-white font-semibold py-4 rounded-xl text-center text-lg"
        >
          Open in WIBEZ
        </a>
        <p className="text-center text-sm text-neutral-500 mt-4">
          Don&apos;t have the app?{" "}
          <a href="/" className="text-neutral-300 underline underline-offset-4">Get it here</a>
        </p>
        {uses_left <= 3 && (
          <p className="text-center text-xs text-brand-secondary mt-6">
            {uses_left} {uses_left === 1 ? "spot" : "spots"} left on this link
          </p>
        )}
        <p className="text-center text-xs text-neutral-600 mt-8">
          You must be 18 or over to use WIBEZ.
        </p>
      </div>
    </main>
  );
}
