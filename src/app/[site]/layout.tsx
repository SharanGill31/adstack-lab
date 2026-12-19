import Link from "next/link";
import { notFound } from "next/navigation";
import { AdDebugPanel } from "@/ads/react/AdDebugPanel";
import { ConsentBanner, ConsentSettingsButton } from "@/ads/react/ConsentBanner";
import { getPublication, getPublications } from "@/content";

// Every site and article is known at build time. Requiring fully static output
// also makes the first request for an unknown slug wait for the full render, so
// notFound() returns a real 404 instead of a streamed 200 App Shell.
export const ensureStatic = "navigation";

export function generateStaticParams() {
  return getPublications().map((p) => ({ site: p.id }));
}

export default async function SiteLayout({ children, params }: LayoutProps<"/[site]">) {
  const { site } = await params;
  const pub = getPublication(site);
  if (!pub) notFound();

  return (
    <>
      <header className={pub.theme.masthead}>
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-baseline justify-between gap-2 px-4 py-4">
          <Link href={`/${pub.id}`} className="text-2xl font-bold tracking-tight">
            {pub.name}
          </Link>
          <nav aria-label="Sections" className="flex gap-4 text-sm opacity-90">
            {pub.sections.map((s) => (
              <span key={s.id}>{s.name}</span>
            ))}
          </nav>
        </div>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="mt-16 border-t border-zinc-200">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 text-sm text-zinc-500">
          {pub.name} is a fictional publication.{" "}
          <Link href="/" className="underline">
            Back to AdStack Lab
          </Link>{" "}
          · <ConsentSettingsButton siteId={pub.id} />
        </div>
      </footer>
      <ConsentBanner siteId={pub.id} />
      <AdDebugPanel siteId={pub.id} />
    </>
  );
}
