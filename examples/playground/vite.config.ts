import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import { devToolbarAgent } from "./plugins/devToolbarAgent.ts";
import { statusRoutes } from "./plugins/statusRoutes.ts";

export default defineConfig({
  // `devToolbarAgent` lets an agent that never loads the app read the toolbar over HTTP.
  // `statusRoutes` makes failing requests real 4xx.
  plugins: [react(), devToolbarAgent(), statusRoutes()],
  css: {
    postcss: {
      plugins: [tailwindcss({ content: ["./index.html", "./src/**/*.{ts,tsx}"] })],
    },
  },
  resolve: {
    // The package is a `link:../..`, so without this the app would run two copies of React.
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: {
    // The linked package's dist changes whenever the root build runs.
    exclude: ["@nejcm/dev-toolbar"],
  },
  server: {
    port: 5273,
    // Serving files through the `link:../..` symlink means reaching outside root.
    fs: { allow: ["..", "../.."] },
  },
});
