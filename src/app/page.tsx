import Link from "next/link";
import { getArticles, getPublications } from "@/content";

export default function Home() {
  const pubs = getPublications();
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight">AdStack Lab</h1>
      <p className="mt-4 text-lg text-zinc-600">
        Two fictional publications on one codebase, used to demonstrate a publisher ad stack: TCF v2.2 consent,
        Prebid.js header bidding and Google Publisher Tag.
      </p>

      <ul className="mt-10 grid gap-6 sm:grid-cols-2">
        {pubs.map((pub) => (
          <li key={pub.id}>
            <Link
              href={`/${pub.id}`}
              className="block h-full overflow-hidden rounded-lg border border-zinc-200 transition hover:shadow-md"
            >
              <div className={`px-5 py-4 ${pub.theme.masthead}`}>
                <span className="text-xl font-bold">{pub.name}</span>
              </div>
              <div className="px-5 py-4">
                <p className="text-zinc-600">{pub.tagline}</p>
                <p className="mt-3 text-sm text-zinc-500">{getArticles(pub.id).length} articles</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-10 text-sm text-zinc-500">
        Add <code className="font-mono">?adsdebug=1</code> to any page for the ad debug panel, and{" "}
        <code className="font-mono">?adsmock=1</code> for mocked Prebid bids.
      </p>
    </main>
  );
}
