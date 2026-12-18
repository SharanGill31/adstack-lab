import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdProvider } from "@/ads/react/AdProvider";
import { AdSlot } from "@/ads/react/AdSlot";
import { ArticleBody } from "@/components/ArticleBody";
import { formatDate } from "@/components/format";
import { getArticle, getArticles, getPublication, getSectionName } from "@/content";

// Opt out of instant-navigation validation: this page reads params directly to
// look up content. Compatible with ensureStatic = "navigation" on the site layout,
// which still requires the output to be fully static.
export const instant = false;

export function generateStaticParams({ params }: { params: { site: string } }) {
  return getArticles(params.site).map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: PageProps<"/[site]/[slug]">): Promise<Metadata> {
  const { site, slug } = await params;
  const article = getArticle(site, slug);
  return article ? { title: article.title, description: article.standfirst } : {};
}

export default async function ArticlePage({ params }: PageProps<"/[site]/[slug]">) {
  const { site, slug } = await params;
  const pub = getPublication(site);
  const article = getArticle(site, slug);
  if (!pub || !article) notFound();

  const related = getArticles(pub.id)
    .filter((a) => a.slug !== article.slug)
    .slice(0, 4);

  const slot = (id: string, className?: string) => (
    <AdSlot siteId={pub.id} pageKey={article.slug} slot={id} className={className} />
  );

  return (
    <AdProvider
      page={{ siteId: pub.id, pageType: "article", section: article.section, tags: article.tags, slug: article.slug }}
    >
      <div className="mx-auto w-full max-w-6xl px-4 pt-6">{slot("top-leaderboard")}</div>
      <main className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <article className="min-w-0">
          <p className={`text-sm font-semibold uppercase tracking-wide ${pub.theme.accentText}`}>
            {getSectionName(pub, article.section)}
          </p>
          <h1 className="mt-2 text-3xl font-bold leading-tight md:text-4xl">{article.title}</h1>
          <p className="mt-3 text-xl text-zinc-600">{article.standfirst}</p>
          <p className="mt-4 border-b border-zinc-200 pb-4 text-sm text-zinc-500">
            By {article.author} · <time dateTime={article.publishedAt}>{formatDate(article.publishedAt)}</time>
          </p>

          <div className="mt-6">
            <ArticleBody paragraphs={article.paragraphs} insert={slot("in-article", "my-2")} />
          </div>

          <ul aria-label="Tags" className="mt-8 flex flex-wrap gap-2">
            {article.tags.map((t) => (
              <li key={t} className="rounded-full bg-zinc-100 px-3 py-1 text-xs text-zinc-600">
                {t}
              </li>
            ))}
          </ul>
        </article>

        <aside aria-label="More stories" className="min-w-0 space-y-8">
          {slot("rail-mpu")}
          <div>
            <h2 className={`border-b-2 pb-1 text-sm font-bold uppercase tracking-wide ${pub.theme.accentBorder}`}>
              More from {pub.name}
            </h2>
            <ul className="mt-3 space-y-3">
              {related.map((a) => (
                <li key={a.slug}>
                  <Link href={`/${pub.id}/${a.slug}`} className="font-medium leading-snug hover:underline">
                    {a.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          {slot("rail-halfpage")}
        </aside>
      </main>
      <div className="mx-auto w-full max-w-6xl px-4">{slot("below-fold")}</div>
    </AdProvider>
  );
}
