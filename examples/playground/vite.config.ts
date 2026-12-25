import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { devToolbarAgent } from "./plugins/devToolbarAgent.ts";
import { statusRoutes } from "./plugins/statusRoutes.ts";

export default defineConfig({
  // `devToolbarAgent` lets an agent that never loads the app read the toolbar over HTTP.
  // `statusRoutes` makes failing requests real 4xx.
  plugins: [react(), devToolbarAgent(), statusRoutes()],
  resolve: {
    // The package is a `link:../..`, so without this the app would run two copies of React.
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: {
    // The linked package's dist changes whenever the root build runs.
    exclude: ["@nejcm/dev-toolbar"],
    // Loaded on demand from the excluded package, so Vite's scan misses it. Found late, it
    // triggers a re-bundle that breaks pages still loading (`504 Outdated Optimize Dep`).
    include: ["axe-core"],
  },
  server: {
    port: 5273,
    // Serving files through the `link:../..` symlink means reaching outside root.
    fs: { allow: ["..", "../.."] },
  },
});
