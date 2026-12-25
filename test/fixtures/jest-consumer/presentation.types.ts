/**
 * Type-level check of `presentation` through the `require` condition, so `dist/*.d.cts`. Compiled
 * with `--noEmit`; nothing here runs.
 *
 * The `@ts-expect-error` lines are the test: if the shared dts chunk goes missing, `skipLibCheck`
 * hides the broken import, the types become `any`, and the expected errors stop. A bad
 * `require.types` path still compiles here, and `attw` catches that.
 */
import React = require("react");
import kit = require("@nejcm/dev-toolbar/kit");
import env = require("@nejcm/dev-toolbar/ext/environment");
import metrics = require("@nejcm/dev-toolbar/ext/metrics");
import flags = require("@nejcm/dev-toolbar/ext/flags");

const icon: React.ReactNode = React.createElement("svg", { viewBox: "0 0 16 16" });

env.environment({ context: () => ({ environment: "test" }), presentation: "icon" });

// @ts-expect-error - "glyph" is not a CompactPreset; if the types hadn't
// crossed the boundary, `presentation` would be `any` and this wouldn't error.
env.environment({ context: () => ({ environment: "test" }), presentation: "glyph" });

// `MetricView` reaches this file only through the shared dts chunk.
const presentation: kit.CompactPresentation<metrics.MetricView> = {
  preset: "icon-value",
  icon: (view) => (view.severity === "bad" ? icon : null),
  render: (view, ctx) => (view.id === "network" ? ctx.fallback : undefined),
  name: (view) => `${view.label}: ${view.value}`,
};
metrics.metrics({ presentation });

// @ts-expect-error - `MetricView` has no `missing`, so the callback parameter
// is genuinely typed rather than `any`.
metrics.metrics({ presentation: { render: (view) => view.missing } });

flags.flags({
  flags: () => [{ key: "new-header", label: "New header", type: "boolean", value: true }],
  promoted: [{ flagKey: "new-header", presentation: { preset: "icon", icon } }],
});

const parts: kit.CompactParts | null = kit.resolveCompactParts("icon", {
  hasIcon: false,
  isOverflowed: false,
});
// Guarantee 1, asserted at the type level only: the return is nullable.
export const text: kit.CompactText = parts === null ? "full" : parts.text;
