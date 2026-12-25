import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * A default config on purpose: no `optimizeDeps.exclude`, no `resolve.dedupe`. This fixture stands
 * where an npm consumer does.
 */
export default defineConfig({
  plugins: [react()],
});
