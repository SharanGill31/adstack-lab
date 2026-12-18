import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdProvider } from "@/ads/react/AdProvider";
import { AdSlot } from "@/ads/react/AdSlot";
import { ArticleCard } from "@/components/ArticleCard";
import { getArticles, getPublication } from "@/content";

// Opt out of instant-navigation validation: this page reads params directly to
// look up content. Compatible with ensureStatic = "navigation" on the site layout,
// which still requires the output to be fully static.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[site]">): Promise<Metadata> {
  const { site } = await params;
  const pub = getPublication(site);
  return pub ? { title: pub.name, description: pub.tagline } : {};
}

export default async function FrontPage({ params }: PageProps<"/[site]">) {
  const { site } = await params;
  const pub = getPublication(site);
  if (!pub) notFound();

  const [lead, ...rest] = getArticles(pub.id);

  return (
    <AdProvider page={{ siteId: pub.id, pageType: "front", section: "home", tags: [] }}>
      <main className="mx-auto w-full max-w-6xl px-4 py-8">
        <AdSlot siteId={pub.id} pageKey="front" slot="top-leaderboard" className="mb-8" />
        <h1 className="sr-only">{pub.name}: latest</h1>
        {lead ? <ArticleCard pub={pub} article={lead} lead /> : null}

        {pub.sections.map((section) => {
          const items = rest.filter((a) => a.section === section.id);
          if (items.length === 0) return null;
          return (
            <section key={section.id} aria-labelledby={`section-${section.id}`} className="mt-8">
              <h2
                id={`section-${section.id}`}
                className={`border-b-2 pb-1 text-sm font-bold uppercase tracking-wide ${pub.theme.accentBorder}`}
              >
                {section.name}
              </h2>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                {items.map((a) => (
                  <ArticleCard key={a.slug} pub={pub} article={a} />
                ))}
              </div>
            </section>
          );
        })}

        <AdSlot siteId={pub.id} pageKey="front" slot="below-fold" className="mt-12" />
      </main>
    </AdProvider>
  );
}
