/**
 * Answers `GET /__status/<code>` with that status, dev server only. A made-up path is not enough:
 * Vite's SPA fallback serves `index.html` with `200`.
 */
import type { Plugin } from "vite";

const PREFIX = "/__status/";

export function statusRoutes(): Plugin {
  return {
    name: "playground-status-routes",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "/").split("?")[0] ?? "/";
        if (!pathname.startsWith(PREFIX)) {
          next();
          return;
        }
        const code = Number(pathname.slice(PREFIX.length));
        const valid = Number.isInteger(code) && code >= 400 && code <= 599;
        res.statusCode = valid ? code : 400;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.end(valid ? `status ${code}, on purpose\n` : "expected /__status/<400-599>\n");
      });
    },
  };
}
