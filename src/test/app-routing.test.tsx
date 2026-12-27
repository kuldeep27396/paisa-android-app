import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
      <a href={to} className={className}>
        {children}
      </a>
    ),
  };
});

import { routeTree } from "@/routeTree.gen";
import { HOME_SCREENS, HomePage } from "@/routes/index";

describe("App routing and homepage", () => {
  it("renders a real homepage at / without redirecting", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/");
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);

    const indexRoute = router.routesById["/"];
    expect(indexRoute?.options.beforeLoad).toBeUndefined();
  });

  it("renders core sections, legal/builder links, and respects release switches", () => {
    const pre = renderToStaticMarkup(<HomePage repoPublic={false} playUrl={null} directApkUrl={null} />);
    expect(pre).toContain("Track expenses your way.");
    expect(pre).toContain('id="voice-ai"');
    expect(pre).toContain('id="salary-month"');
    expect(pre).toContain('href="#salary-month"');
    expect(pre).toContain("Your month can start on payday");
    expect(pre).toContain("Does Paisa need my salary amount?");
    expect(pre).toContain("Coming to Google Play.");
    expect(pre).not.toContain("Get it on Google Play");
    expect(pre).not.toContain("Download APK");
    expect(pre).not.toContain("View on GitHub");
    expect(pre).toContain('href="/privacy-policy"');
    expect(pre).toContain('href="/terms"');
    expect(pre).toContain('href="/delete-account"');
    expect(pre).toContain("Receipt of authorship");
    expect(pre).toContain("Kuldeep Pal");
    expect(pre).toContain("www.kuldeep-pal.in");
    expect(pre).toContain('href="https://www.kuldeep-pal.in/"');
    expect(HOME_SCREENS).toHaveLength(8);
    for (const screen of HOME_SCREENS) {
      expect(pre).toContain(screen.src);
    }

    const apkUrl = "https://github.com/kuldeep27396/paisa-android-app/releases/download/v1.0.0-beta.2/paisa-v1.0.0-beta.2.apk";
    const apkReady = renderToStaticMarkup(
      <HomePage repoPublic={true} playUrl={null} directApkUrl={apkUrl} />,
    );
    expect(apkReady).toContain("Download APK");
    expect(apkReady).toContain(apkUrl);
    expect(apkReady).toContain("Salary month · Coming soon");
    expect(apkReady).toContain("The current Android beta uses calendar months.");

    const live = renderToStaticMarkup(
      <HomePage
        repoPublic={true}
        playUrl="https://play.google.com/store/apps/details?id=app.pb4a59ab3ebd447d6b6805a593f9fb4e4"
        directApkUrl={null}
      />,
    );
    expect(live).toContain("Get it on Google Play");
    expect(live).toContain("View on GitHub");
    expect(live).toContain("Contribute on GitHub");
    expect(live).not.toContain("Coming to Google Play.");
  });
});
