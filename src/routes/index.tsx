import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import {
  APP_NAME,
  CONTACT_EMAIL,
  DEVELOPER_NAME,
  DEVELOPER_WEBSITE,
  DEVELOPER_WEBSITE_LABEL,
  RELEASES_URL,
  REPO_PUBLIC,
  REPO_URL,
  WEBSITE_URL,
  activeDirectApkUrl,
  activePlayListingUrl,
} from "@/lib/site";

interface ScreenItem {
  id: string;
  src: string;
  fullSrc: string;
  title: string;
  caption: string;
  alt: string;
}

export const HOME_SCREENS: readonly ScreenItem[] = [
  {
    id: "screen-1",
    src: "/home/screenshot-1.webp",
    fullSrc: "/home/screenshot-1-full.webp",
    title: "Home and balances",
    caption: "See what you are owed and what you owe in rupees at a glance.",
    alt: "Paisa home screen showing net balances and recent expenses",
  },
  {
    id: "screen-2",
    src: "/home/screenshot-2.webp",
    fullSrc: "/home/screenshot-2-full.webp",
    title: "Voice draft",
    caption: "Say an expense out loud and review the draft before anything is saved.",
    alt: "Paisa voice draft screen showing ₹1,200 dinner split between Rohan and Priya",
  },
  {
    id: "screen-3",
    src: "/home/screenshot-3.webp",
    fullSrc: "/home/screenshot-3-full.webp",
    title: "Group splits",
    caption: "Split flat bills, trips and dinners equally, by exact amount, percent, shares or items.",
    alt: "Paisa group balances screen showing who owes whom",
  },
  {
    id: "screen-4",
    src: "/home/screenshot-4.webp",
    fullSrc: "/home/screenshot-4-full.webp",
    title: "UPI requests (demo QR)",
    caption: "Share a request in your UPI app. The QR here is blurred for demo safety; payments require manual confirmation.",
    alt: "Paisa UPI request sheet with blurred demo QR code",
  },
  {
    id: "screen-5",
    src: "/home/screenshot-5.webp",
    fullSrc: "/home/screenshot-5-full.webp",
    title: "Estimated card rewards",
    caption: "Compare estimated rewards on expenses you recorded. No card numbers, expiry dates or CVVs.",
    alt: "Paisa credit card rewards comparison screen using fictional estimates",
  },
  {
    id: "screen-6",
    src: "/home/screenshot-6.webp",
    fullSrc: "/home/screenshot-6-full.webp",
    title: "Spending insights",
    caption: "Track monthly categories and compare your share of spending across months.",
    alt: "Paisa spending insights screen with category totals",
  },
  {
    id: "screen-7",
    src: "/home/screenshot-7.webp",
    fullSrc: "/home/screenshot-7-full.webp",
    title: "Friends",
    caption: "Keep a clear balance with every friend across all your shared groups.",
    alt: "Paisa friends screen listing balances per person",
  },
  {
    id: "screen-8",
    src: "/home/screenshot-8.webp",
    fullSrc: "/home/screenshot-8-full.webp",
    title: "Category budgets",
    caption: "Set monthly limits by category and spot warnings before you go over.",
    alt: "Paisa category budgets screen showing progress bars",
  },
];

const PAGE_TITLE = "Paisa — Android expense tracker and group bill splitter";
const PAGE_DESCRIPTION =
  "Track expenses in rupees by typing, speaking or scanning receipts with OCR. Split bills with groups and compare estimated credit card rewards. Offline-first on Android, with no bank link or SMS access.";
const SHARE_IMAGE = `${WEBSITE_URL}/home/share.png`;

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: PAGE_TITLE },
      { name: "description", content: PAGE_DESCRIPTION },
      { property: "og:title", content: PAGE_TITLE },
      { property: "og:description", content: PAGE_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: `${WEBSITE_URL}/` },
      { property: "og:image", content: SHARE_IMAGE },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: PAGE_TITLE },
      { name: "twitter:description", content: PAGE_DESCRIPTION },
      { name: "twitter:image", content: SHARE_IMAGE },
    ],
    links: [{ rel: "canonical", href: `${WEBSITE_URL}/` }],
  }),
  component: HomePage,
});

export interface HomePageProps {
  repoPublic?: boolean;
  playUrl?: string | null;
  directApkUrl?: string | null;
}

export function HomePage({
  repoPublic = REPO_PUBLIC,
  playUrl = activePlayListingUrl(),
  directApkUrl = activeDirectApkUrl(),
}: HomePageProps) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    if (openIndex === null) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenIndex(null);
      } else if (event.key === "ArrowRight") {
        setOpenIndex((prev) => (prev === null ? null : (prev + 1) % HOME_SCREENS.length));
      } else if (event.key === "ArrowLeft") {
        setOpenIndex((prev) => (prev === null ? null : (prev - 1 + HOME_SCREENS.length) % HOME_SCREENS.length));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openIndex]);

  const closeModal = () => {
    setOpenIndex(null);
    triggerRef.current?.focus();
  };

  const scrollRail = (direction: -1 | 1) => {
    railRef.current?.scrollBy({ left: direction * 300, behavior: "smooth" });
  };

  const activeScreen = openIndex === null ? null : HOME_SCREENS[openIndex];

  return (
    <div className="paisa-home min-h-screen">
      {/* Header + Hero */}
      <div className="ph-hero">
        <header className="mx-auto flex max-w-[1160px] items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <a href="/" className="flex min-h-[44px] items-center gap-2.5 text-lg font-bold tracking-tight text-white">
            <img
              src="/home/icon.webp"
              alt=""
              width={36}
              height={36}
              className="h-9 w-9 rounded-[10px]"
            />
            <span>{APP_NAME}</span>
          </a>

          <nav aria-label="Main navigation" className="hidden items-center gap-6 text-sm font-medium text-white/90 md:flex">
            <a href="#how-it-works" className="flex min-h-[44px] items-center hover:text-white">How it works</a>
            <a href="#salary-month" className="flex min-h-[44px] items-center hover:text-white">Salary month</a>
            <a href="#screens" className="flex min-h-[44px] items-center hover:text-white">Screens</a>
            <a href="#your-data" className="flex min-h-[44px] items-center hover:text-white">Privacy</a>
            <a href="#builder" className="flex min-h-[44px] items-center hover:text-white">Builder</a>
            {repoPublic ? (
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[44px] items-center hover:text-white"
              >
                View on GitHub
              </a>
            ) : null}
          </nav>

          <a
            href={playUrl ?? "#screens"}
            target={playUrl ? "_blank" : undefined}
            rel={playUrl ? "noreferrer" : undefined}
            className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--ph-gold)] px-4 text-sm font-semibold text-[var(--ph-ink)] hover:opacity-95 md:hidden"
          >
            {playUrl ? "Get app" : "See app"}
          </a>
        </header>

        <section className="mx-auto grid max-w-[1160px] items-center gap-10 px-5 pb-16 pt-6 sm:px-8 lg:grid-cols-[1.08fr_0.92fr] lg:pb-24 lg:pt-12">
          <div>
            <h1 className="text-[40px] font-extrabold leading-[1.05] tracking-[-0.03em] text-white sm:text-[54px] lg:text-[68px]">
              Track expenses your way.
              <span className="mt-1 block text-[var(--ph-gold)]">Split bills with your group.</span>
            </h1>
            <p className="mt-6 max-w-[540px] text-[17px] leading-[1.6] text-white/90 sm:text-[19px]">
              Type a purchase, say it out loud or scan a receipt. Check the details, split the cost and see who owes what. Start offline on Android without an account.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              {playUrl ? (
                <>
                  <a
                    href={playUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    Get it on Google Play
                  </a>
                  <a
                    href="#screens"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 px-6 text-[16px] font-semibold text-white hover:bg-white/10"
                  >
                    See screenshots
                  </a>
                </>
              ) : directApkUrl ? (
                <>
                  <a
                    href={directApkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    Download APK
                  </a>
                  <a
                    href="#screens"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 px-6 text-[16px] font-semibold text-white hover:bg-white/10"
                  >
                    See screenshots
                  </a>
                </>
              ) : (
                <>
                  <a
                    href="#screens"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    See the app
                  </a>
                  {repoPublic ? (
                    <a
                      href={RELEASES_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 px-6 text-[16px] font-semibold text-white hover:bg-white/10"
                    >
                      APK releases
                    </a>
                  ) : null}
                </>
              )}
            </div>

            <p className="mt-4 text-sm font-medium text-white/80">
              {playUrl
                ? "Free for Android · Available on Google Play"
                : directApkUrl
                  ? "Free for Android · Signed APK (no Play Store needed) · SHA-256 on GitHub Releases"
                  : "Free for Android · Coming to Google Play."}
            </p>

            {/* Pre-release store badges (non-interactive until listings are live) */}
            <div className="mt-5 flex flex-wrap items-center gap-3" aria-label="App store availability">
              {playUrl ? (
                <a
                  href={playUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[52px] items-center gap-3 rounded-xl border border-white/60 bg-white/95 px-4 py-2 text-left text-[var(--ph-ink)] shadow-sm transition-opacity hover:opacity-95"
                >
                  <GooglePlayIcon />
                  <span className="leading-tight">
                    <span className="block text-[11px] font-medium text-[var(--ph-muted)]">Get it on</span>
                    <span className="block text-[16px] font-semibold tracking-[-0.01em]">Google Play</span>
                  </span>
                </a>
              ) : (
                <span
                  role="status"
                  className="inline-flex min-h-[52px] select-none items-center gap-3 rounded-xl border border-white/60 bg-white/95 px-4 py-2 text-left text-[var(--ph-ink)] shadow-sm"
                >
                  <GooglePlayIcon />
                  <span className="leading-tight">
                    <span className="block text-[11px] font-medium text-[var(--ph-muted)]">Coming soon on</span>
                    <span className="block text-[16px] font-semibold tracking-[-0.01em]">Google Play</span>
                  </span>
                </span>
              )}

              <span
                role="status"
                className="inline-flex min-h-[52px] select-none items-center gap-3 rounded-xl border border-white/60 bg-white/95 px-4 py-2 text-left text-[var(--ph-ink)] shadow-sm"
              >
                <AppleIcon />
                <span className="leading-tight">
                  <span className="block text-[11px] font-medium text-[var(--ph-muted)]">Coming soon on</span>
                  <span className="block text-[16px] font-semibold tracking-[-0.01em]">App Store</span>
                </span>
              </span>
            </div>
          </div>

          {/* Editorial dinner-table composition: torn paper receipt + gold line + real voice screenshot */}
          <div className="relative mx-auto flex w-full max-w-[460px] items-end justify-center pt-4 lg:justify-end">
            <div className="ph-receipt relative z-10 mb-6 mr-[-26px] hidden w-[210px] rounded-t-xl p-4 pb-8 sm:block">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ph-muted)]">
                You said
              </p>
              <p className="mt-2 text-[13px] leading-[1.45] text-[var(--ph-ink)]">
                &ldquo;I paid 1200 for dinner yesterday between Rohan and Priya&rdquo;
              </p>
              <div className="mt-4 border-t border-dashed border-[var(--ph-line)] pt-3">
                <p className="ph-mono text-[22px] font-bold text-[var(--ph-ink)]">₹1,200.00</p>
                <p className="mt-1 text-[12px] text-[var(--ph-muted)]">Rohan ₹600 · Priya ₹600</p>
              </div>
              <svg
                aria-hidden="true"
                viewBox="0 0 80 20"
                className="pointer-events-none absolute -right-12 top-1/2 hidden h-5 w-16 lg:block"
              >
                <path d="M2 10 L70 10" stroke="#FFB800" strokeWidth="3.5" strokeLinecap="round" />
                <circle cx="72" cy="10" r="5" fill="#FFB800" />
              </svg>
            </div>

            <div className="ph-phone relative w-[240px] rounded-[34px] p-2.5 sm:w-[258px]">
              <img
                src="/home/screenshot-2.webp"
                alt="Paisa voice draft showing ₹1,200 dinner split between Rohan and Priya"
                width={540}
                height={960}
                fetchPriority="high"
                className="aspect-[9/16] w-full rounded-[24px] object-cover"
              />
            </div>
          </div>
        </section>
      </div>

      <main>
        {/* How it works */}
        <section id="how-it-works" className="bg-[var(--ph-mist)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
            <h2 className="text-[28px] font-bold tracking-[-0.02em] sm:text-[36px]">How it works</h2>
            <p className="mt-3 max-w-[680px] text-[17px] leading-[1.6] text-[var(--ph-muted)]">
              In the example above, you paid{" "}
              <span className="ph-mono font-semibold text-[var(--ph-ink)]">₹1,200</span> for dinner.
              Rohan and Priya owe{" "}
              <span className="ph-mono font-semibold text-[var(--ph-ink)]">₹600</span> each.
            </p>

            <ol className="mt-10 grid gap-8 md:grid-cols-3">
              <li className="border-t-2 border-[var(--ph-cobalt)] pt-5">
                <p className="ph-mono text-sm font-bold text-[var(--ph-cobalt)]">01</p>
                <h3 className="mt-2 text-[20px] font-bold">Type, speak or scan</h3>
                <p className="mt-2 text-[16px] leading-[1.6] text-[var(--ph-muted)]">
                  Enter an expense manually, speak in English or Hinglish, or scan a receipt photo with OCR on supported builds.
                </p>
              </li>
              <li className="border-t-2 border-[var(--ph-cobalt)] pt-5">
                <p className="ph-mono text-sm font-bold text-[var(--ph-cobalt)]">02</p>
                <h3 className="mt-2 text-[20px] font-bold">Check the draft</h3>
                <p className="mt-2 text-[16px] leading-[1.6] text-[var(--ph-muted)]">
                  Review the amount, date, payer and participants before anything enters your book. You stay in control of every figure.
                </p>
              </li>
              <li className="border-t-2 border-[var(--ph-cobalt)] pt-5">
                <p className="ph-mono text-sm font-bold text-[var(--ph-cobalt)]">03</p>
                <h3 className="mt-2 text-[20px] font-bold">Save and split</h3>
                <p className="mt-2 text-[16px] leading-[1.6] text-[var(--ph-muted)]">
                  Balances update automatically. Share a UPI request when it is time to settle up, then confirm once money arrives.
                </p>
              </li>
            </ol>
          </div>
        </section>

        <section id="salary-month" className="py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1160px] gap-8 px-5 sm:px-8 lg:grid-cols-2 lg:gap-16">
            <div>
              <p className="ph-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-[var(--ph-cobalt)]">Salary month · Coming soon</p>
              <h2 className="mt-2 text-[28px] font-bold tracking-[-0.02em] sm:text-[36px]">Your month can start on payday</h2>
              <p className="mt-3 text-[17px] leading-[1.6] text-[var(--ph-muted)]">
                Paid on the 25th? You’ll be able to choose 25 under <strong>Settings → Month starts on</strong>.
                Your spending, income, budgets and card estimates will cover 25 November through 24 December together.
              </p>
              <p className="mt-3 text-[15px] font-medium">The current Android beta uses calendar months.</p>
            </div>
            <dl className="divide-y divide-[var(--ph-line)] border-y border-[var(--ph-line)]">
              <div className="py-5">
                <dt className="text-[16px] font-bold">Does Paisa need my salary amount?</dt>
                <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                  No. You only choose a day. It stays on your phone, out of sync and backups. Paisa doesn’t read SMS or connect to your bank.
                </dd>
              </div>
              <div className="py-5">
                <dt className="text-[16px] font-bold">What about the 31st in February?</dt>
                <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                  The month starts on 28 February, or 29 in a leap year, then on 31 March. Choose day 1 to return to calendar months.
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Voice & on-device AI flow */}
        <section id="voice-ai" className="py-16 sm:py-24">
          <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="ph-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-[var(--ph-cobalt)]">
                  Voice &amp; on-device AI
                </p>
                <h2 className="mt-2 text-[28px] font-bold tracking-[-0.02em] sm:text-[36px]">
                  Smart capture. Deterministic math.
                </h2>
                <p className="mt-3 max-w-[660px] text-[17px] leading-[1.6] text-[var(--ph-muted)]">
                  Paisa runs a local-first assistant pipeline on your phone so recording an expense or asking about spending takes seconds — without uploading your voice audio or letting a model invent a rupee.
                </p>
              </div>
            </div>

            <ol className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <li className="rounded-2xl border border-[var(--ph-line)] bg-[var(--ph-paper)] p-5">
                <p className="ph-mono text-xs font-bold uppercase tracking-[0.14em] text-[var(--ph-cobalt)]">Step 01</p>
                <h3 className="mt-2 text-[18px] font-bold text-[var(--ph-ink)]">Speak, snap or pick PDF</h3>
                <p className="mt-2 text-[15px] leading-[1.55] text-[var(--ph-muted)]">
                  Speak in English or Hinglish using Android speech-to-text (zero audio uploaded), scan receipts with ML Kit OCR, or read statement PDFs offline (built, pending device verification).
                </p>
              </li>
              <li className="rounded-2xl border border-[var(--ph-line)] bg-[var(--ph-paper)] p-5">
                <p className="ph-mono text-xs font-bold uppercase tracking-[0.14em] text-[var(--ph-cobalt)]">Step 02</p>
                <h3 className="mt-2 text-[18px] font-bold text-[var(--ph-ink)]">Rules parse first</h3>
                <p className="mt-2 text-[15px] leading-[1.55] text-[var(--ph-muted)]">
                  Deterministic parsers pull amounts, dates, payers and splits straight on your phone before any AI model ever runs.
                </p>
              </li>
              <li className="rounded-2xl border border-[var(--ph-line)] bg-[var(--ph-paper)] p-5">
                <p className="ph-mono text-xs font-bold uppercase tracking-[0.14em] text-[var(--ph-cobalt)]">Step 03</p>
                <h3 className="mt-2 text-[18px] font-bold text-[var(--ph-ink)]">Optional local AI fills gaps</h3>
                <p className="mt-2 text-[15px] leading-[1.55] text-[var(--ph-muted)]">
                  A downloadable Qwen3 0.6B model (Apache-2.0, ~378 MB, Wi-Fi-only) runs offline via llama.rn to help fill missing fields or rephrase Ask Paisa answers.
                </p>
              </li>
              <li className="rounded-2xl border border-[var(--ph-line)] bg-[var(--ph-paper)] p-5">
                <p className="ph-mono text-xs font-bold uppercase tracking-[0.14em] text-[var(--ph-cobalt)]">Step 04</p>
                <h3 className="mt-2 text-[18px] font-bold text-[var(--ph-ink)]">Guarded math &amp; confirm</h3>
                <p className="mt-2 text-[15px] leading-[1.55] text-[var(--ph-muted)]">
                  Code computes every balance. Numeric, direction and currency checks drop any invented figure, and nothing saves until you confirm.
                </p>
              </li>
            </ol>

            <div className="mt-6 rounded-2xl border border-[var(--ph-line)] bg-[var(--ph-mist)] px-5 py-4 text-[14px] leading-[1.6] text-[var(--ph-muted)]">
              <strong className="font-semibold text-[var(--ph-ink)]">No outside AI APIs:</strong> If a self-hosted server turns on optional bill-photo reading (<code className="ph-mono text-[13px]">AI_PROVIDER=local</code>), Paisa asks permission before sending each photo and runs only on the owner&apos;s own server.
            </div>
          </div>
        </section>

        {/* Inside Paisa gallery */}
        <section id="screens" className="bg-[var(--ph-mist)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-[28px] font-bold tracking-[-0.02em] sm:text-[36px]">Inside Paisa</h2>
                <p className="mt-2 max-w-[620px] text-[16px] leading-[1.6] text-[var(--ph-muted)]">
                  Eight real screens from the app using fictional data. UPI payments require manual confirmation, and card reward figures are estimates from recorded expenses.
                </p>
              </div>
              <div className="flex items-center gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => scrollRail(-1)}
                  aria-label="Previous screenshots"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[var(--ph-line)] text-lg font-semibold hover:bg-[var(--ph-mist)]"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => scrollRail(1)}
                  aria-label="Next screenshots"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[var(--ph-line)] text-lg font-semibold hover:bg-[var(--ph-mist)]"
                >
                  ›
                </button>
              </div>
            </div>

            <div
              ref={railRef}
              className="mt-10 flex snap-x snap-mandatory gap-5 overflow-x-auto pb-4 lg:grid lg:grid-cols-4 lg:overflow-visible"
            >
              {HOME_SCREENS.map((screen, index) => (
                <figure key={screen.id} className="w-[74vw] max-w-[268px] shrink-0 snap-start lg:w-auto lg:max-w-none">
                  <button
                    type="button"
                    aria-label={`Open full view of ${screen.title}`}
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setOpenIndex(index);
                    }}
                    className="group block w-full overflow-hidden rounded-[22px] border border-[var(--ph-line)] bg-[var(--ph-ink)] p-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ph-cobalt)]"
                  >
                    <img
                      src={screen.src}
                      alt={screen.alt}
                      width={540}
                      height={960}
                      loading={index < 2 ? "eager" : "lazy"}
                      className="aspect-[9/16] w-full rounded-[16px] object-cover transition-transform duration-200 group-hover:scale-[1.01]"
                    />
                  </button>
                  <figcaption className="mt-3">
                    <p className="text-[15px] font-bold text-[var(--ph-ink)]">{screen.title}</p>
                    <p className="mt-1 text-[14px] leading-[1.45] text-[var(--ph-muted)]">{screen.caption}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* Your data */}
        <section id="your-data" className="py-16 sm:py-24">
          <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
            <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <h2 className="text-[28px] font-bold tracking-[-0.02em] sm:text-[36px]">
                  Your data stays yours
                </h2>
                <p className="mt-4 text-[17px] leading-[1.6] text-[var(--ph-ink)]">
                  You choose what to record. Paisa doesn&apos;t read SMS messages or connect to your bank.
                </p>
                <p className="mt-4 text-[16px] leading-[1.6] text-[var(--ph-muted)]">
                  There are no ads and no behavioral analytics. Read the full details in our{" "}
                  <Link to="/privacy-policy" className="font-semibold text-[var(--ph-cobalt)] underline underline-offset-4">
                    privacy policy
                  </Link>
                  .
                </p>
              </div>

              <dl className="divide-y divide-[var(--ph-line)] border-y border-[var(--ph-line)]">
                <div className="py-5">
                  <dt className="text-[16px] font-bold">On-phone voice</dt>
                  <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                    Your phone turns speech into text locally. Voice audio is never sent to a server.
                  </dd>
                </div>
                <div className="py-5">
                  <dt className="text-[16px] font-bold">Receipts and consent</dt>
                  <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                    Supported builds run text recognition (OCR) on your phone first. Optional server reading asks permission before sending each photo.
                  </dd>
                </div>
                <div className="py-5">
                  <dt className="text-[16px] font-bold">Offline first, optional sync</dt>
                  <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                    Without an account your book stays on your phone. Sign in only when you want to share groups, friends and confirmed payments.
                  </dd>
                </div>
                <div className="py-5">
                  <dt className="text-[16px] font-bold">Credit card statement review (built, pending device verification)</dt>
                  <dd className="mt-1 text-[15px] leading-[1.6] text-[var(--ph-muted)]">
                    Password-protected statement PDFs are read offline on Android using an on-device reader (manual entry stays available everywhere). PDFs, passwords and raw transactions never leave your phone, and saved summaries keep only totals out of backups.
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        {/* Builder & source — presented as an itemized ledger receipt */}
        <section id="builder" className="bg-[var(--ph-mist)] py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1160px] items-center gap-12 px-5 sm:px-8 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="ph-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-[var(--ph-cobalt)]">
                Built in the open
              </p>
              <h2 className="mt-3 text-[28px] font-bold tracking-[-0.02em] sm:text-[38px]">
                One person&apos;s name is on the receipt.
              </h2>
              <p className="mt-4 max-w-[540px] text-[17px] leading-[1.65] text-[var(--ph-muted)]">
                Paisa isn&apos;t backed by an ad network or a growth team. If something breaks, feels confusing in Hindi, or could split bills better, you can reach the builder directly — or read and improve the code yourself.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                {repoPublic ? (
                  <a
                    href={REPO_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-cobalt)] px-6 text-[16px] font-semibold text-white hover:opacity-95"
                  >
                    Contribute on GitHub
                  </a>
                ) : null}
                <a
                  href={DEVELOPER_WEBSITE}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[var(--ph-line)] bg-[var(--ph-paper)] px-6 text-[16px] font-semibold text-[var(--ph-ink)] hover:bg-[var(--ph-mist)]"
                >
                  {DEVELOPER_WEBSITE_LABEL} ↗
                </a>
              </div>
            </div>

            <div className="ph-receipt-wrap mx-auto w-full max-w-[400px] lg:ml-auto lg:mr-0">
              <div className="ph-receipt rounded-t-2xl border-x border-t border-[var(--ph-line)] px-6 pb-10 pt-6 sm:px-7">
                <div className="flex items-baseline justify-between border-b border-dashed border-[var(--ph-line)] pb-4">
                  <span className="ph-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--ph-ink)]">
                    Receipt of authorship
                  </span>
                  <span className="ph-mono text-[11px] text-[var(--ph-muted)]">ENTRY #001</span>
                </div>

                <dl className="divide-y divide-dashed divide-[var(--ph-line)] text-[14px]">
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                      Builder
                    </dt>
                    <dd className="font-semibold text-[var(--ph-ink)]">{DEVELOPER_NAME}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                      Direct line
                    </dt>
                    <dd>
                      <a
                        href={DEVELOPER_WEBSITE}
                        target="_blank"
                        rel="noreferrer"
                        className="ph-mono font-semibold text-[var(--ph-cobalt)] underline underline-offset-4 hover:opacity-80"
                      >
                        {DEVELOPER_WEBSITE_LABEL}
                      </a>
                    </dd>
                  </div>
                  {repoPublic ? (
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                        Source
                      </dt>
                      <dd>
                        <a
                          href={REPO_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[var(--ph-cobalt)] underline underline-offset-4 hover:opacity-80"
                        >
                          GitHub ↗
                        </a>
                      </dd>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                      Ads
                    </dt>
                    <dd className="ph-mono text-[var(--ph-ink)]">₹0.00</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                      Trackers
                    </dt>
                    <dd className="ph-mono text-[var(--ph-ink)]">₹0.00</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="ph-mono text-[12px] uppercase tracking-[0.08em] text-[var(--ph-muted)]">
                      SMS read
                    </dt>
                    <dd className="ph-mono text-[var(--ph-ink)]">₹0.00</dd>
                  </div>
                </dl>

                <div className="mt-1 flex items-baseline justify-between border-t-2 border-[var(--ph-ink)] pt-4">
                  <span className="ph-mono text-[12px] font-bold uppercase tracking-[0.12em] text-[var(--ph-ink)]">
                    Total hidden
                  </span>
                  <span className="ph-mono text-[22px] font-bold text-[var(--ph-ink)]">₹0.00</span>
                </div>
                <p className="mt-3 text-[12px] leading-[1.5] text-[var(--ph-muted)]">
                  No intermediaries. Feedback, bug reports and pull requests go straight to the author.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Get Paisa */}
        <section className="pb-16 pt-2 sm:pb-24">
          <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
            <div className="rounded-[24px] bg-[var(--ph-cobalt)] px-6 py-12 text-white sm:px-12 sm:py-16">
              <h2 className="max-w-[640px] text-[28px] font-extrabold tracking-[-0.02em] sm:text-[40px]">
                Built for everyday spending in India.
              </h2>
              <p className="mt-4 max-w-[600px] text-[17px] leading-[1.6] text-white/90">
                {repoPublic
                  ? "Paisa is free on Android. Explore the code, run a local preview or suggest improvements on GitHub."
                  : "We're preparing Paisa for open-source contributions and a public Google Play release."}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                {playUrl ? (
                  <a
                    href={playUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    Get it on Google Play
                  </a>
                ) : directApkUrl ? (
                  <a
                    href={directApkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    Download APK
                  </a>
                ) : (
                  <a
                    href="#screens"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--ph-gold)] px-6 text-[16px] font-bold text-[var(--ph-ink)] hover:opacity-95"
                  >
                    See the app
                  </a>
                )}
                {repoPublic ? (
                  <a
                    href={directApkUrl ? RELEASES_URL : REPO_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 px-6 text-[16px] font-semibold text-white hover:bg-white/10"
                  >
                    {directApkUrl ? "Release notes & SHA-256" : "View on GitHub"}
                  </a>
                ) : (
                  <Link
                    to="/privacy-policy"
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 px-6 text-[16px] font-semibold text-white hover:bg-white/10"
                  >
                    Read privacy policy
                  </Link>
                )}
              </div>
              {directApkUrl && !playUrl ? (
                <p className="mt-4 text-sm text-white/80">
                  Direct GitHub APK updates in place across releases; switching later to Google Play requires reinstalling.
                </p>
              ) : !playUrl ? (
                <p className="mt-4 text-sm text-white/80">Coming to Google Play.</p>
              ) : null}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--ph-line)] py-10">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-4 px-5 text-sm text-[var(--ph-muted)] sm:px-8">
          <p className="text-[var(--ph-muted)]">
            <span className="font-semibold text-[var(--ph-ink)]">{APP_NAME}</span>
            {" · Built by "}
            <a
              href={DEVELOPER_WEBSITE}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[var(--ph-ink)] underline underline-offset-4 hover:text-[var(--ph-cobalt)]"
            >
              {DEVELOPER_NAME}
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-5">
            {repoPublic ? (
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[44px] items-center hover:text-[var(--ph-ink)]"
              >
                GitHub
              </a>
            ) : null}
            <Link to="/privacy-policy" className="flex min-h-[44px] items-center hover:text-[var(--ph-ink)]">
              Privacy policy
            </Link>
            <Link to="/terms" className="flex min-h-[44px] items-center hover:text-[var(--ph-ink)]">
              Terms
            </Link>
            <Link to="/delete-account" className="flex min-h-[44px] items-center hover:text-[var(--ph-ink)]">
              Delete account
            </Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className="flex min-h-[44px] items-center hover:text-[var(--ph-ink)]">
              Contact
            </a>
          </div>
        </div>
      </footer>

      {activeScreen && openIndex !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeScreen.title}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4"
          onClick={closeModal}
        >
          <div className="flex w-full max-w-[440px] items-center justify-between pb-3 text-white" onClick={(e) => e.stopPropagation()}>
            <p className="text-base font-bold">{activeScreen.title}</p>
            <button
              ref={closeRef}
              type="button"
              onClick={closeModal}
              aria-label="Close full-size screenshot"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/15 text-xl font-semibold hover:bg-white/25"
            >
              ×
            </button>
          </div>
          <img
            src={activeScreen.fullSrc}
            alt={activeScreen.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[76vh] w-auto rounded-[20px] object-contain"
          />
          <div className="mt-4 flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-label="Previous screenshot"
              onClick={() => setOpenIndex((openIndex - 1 + HOME_SCREENS.length) % HOME_SCREENS.length)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/15 px-4 text-sm font-semibold text-white hover:bg-white/25"
            >
              Previous
            </button>
            <span className="ph-mono text-sm text-white/80">
              {openIndex + 1} / {HOME_SCREENS.length}
            </span>
            <button
              type="button"
              aria-label="Next screenshot"
              onClick={() => setOpenIndex((openIndex + 1) % HOME_SCREENS.length)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/15 px-4 text-sm font-semibold text-white hover:bg-white/25"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function GooglePlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6 shrink-0">
      <path fill="#00D2FF" d="M3.2 2.4C2.9 2.7 2.8 3.2 2.8 3.8v16.4c0 .6.1 1.1.4 1.4l.1.1 9.2-9.2v-.2L3.3 2.3l-.1.1z" />
      <path fill="#00F076" d="M15.6 15.6l-3.1-3.1v-.2l3.1-3.1.1.1 3.7 2.1c1 .6 1 1.5 0 2.1l-3.7 2.1-.1 0z" />
      <path fill="#FF3A44" d="M15.7 15.5L12.5 12.3 3.2 21.6c.3.4.9.4 1.5.1l11-6.2z" />
      <path fill="#FFC900" d="M15.7 9.1L4.7 2.9c-.6-.3-1.2-.3-1.5.1l9.3 9.3 3.2-3.2z" />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6 shrink-0 fill-current">
      <path d="M16.9 12.6c0-2.1 1.7-3.1 1.8-3.2-1-1.5-2.6-1.7-3.1-1.7-1.3-.1-2.6.8-3.2.8-.7 0-1.7-.8-2.8-.7-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.2 1.1 0 1.5-.7 2.8-.7 1.3 0 1.6.7 2.8.7 1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4-.1 0-2.4-.9-2.4-3.5zM14.7 6.3c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 2-.5 2.5-1.2z" />
    </svg>
  );
}
