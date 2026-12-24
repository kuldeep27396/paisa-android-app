import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** The shared frame of the public pages: the app's mark and name, a title, the page, and the same footer links. */
export function LegalPage({ title, updated, children }: { title: string; updated?: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-5 py-12 sm:py-20">
      <header className="flex items-center gap-4">
        <img src="/favicon.png" alt="" width={48} height={48} className="rounded-xl" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">Paisa for Android</p>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">{title}</h1>
        </div>
      </header>
      {updated ? <p className="mt-3 text-sm text-muted-foreground">Last updated {updated}</p> : null}
      <div className="mt-10">{children}</div>
      <footer className="mt-16 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-6 text-sm">
        <Link to="/privacy-policy" className="text-primary underline-offset-4 hover:underline">Privacy policy</Link>
        <Link to="/terms" className="text-primary underline-offset-4 hover:underline">Terms</Link>
        <Link to="/delete-account" className="text-primary underline-offset-4 hover:underline">Delete your account</Link>
      </footer>
    </main>
  );
}

export function Sections({ sections }: { sections: readonly { title: string; body: readonly string[] }[] }) {
  return (
    <div className="space-y-10">
      {sections.map((section) => (
        <section key={section.title}>
          <h2 className="text-xl font-semibold text-foreground">{section.title}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph} className="mt-3 text-base leading-7 text-foreground/85">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
