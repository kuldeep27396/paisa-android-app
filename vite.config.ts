import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import tsConfigPaths from "vite-tsconfig-paths";

// The website is built with Vite and hosted on Vercel. On `vite build`, Nitro packages the server for Vercel
// (preset "vercel") into .vercel/output, the layout Vercel reads. Dev runs without it.
export default defineConfig(({ command }) => ({
  plugins: [
    tanstackStart({
      importProtection: { behavior: "error", client: { files: ["**/server/**"], specifiers: ["server-only"] } },
      // The bundled server entry is redirected to src/server.ts, our SSR error wrapper.
      server: { entry: "server" },
    }),
    viteReact(),
    tailwindcss(),
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    ...(command === "build" ? [nitro({ preset: "vercel" })] : []),
  ],
}));
