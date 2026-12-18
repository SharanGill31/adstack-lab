import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="mt-4 text-zinc-600">
        <Link href="/" className="underline">
          Back to AdStack Lab
        </Link>
      </p>
    </main>
  );
}
