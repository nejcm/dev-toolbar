import { expectTypeOf, it } from "vitest";
import { emptyReport } from "../index";
import type { A11ySnapshot } from "../index";

it("requires every field of the snapshot, the loading flag included", () => {
  const snapshot = {
    revision: 0,
    report: emptyReport("pending"),
    highlight: [],
    axeLoaded: false,
  };
  expectTypeOf(snapshot).toExtend<A11ySnapshot>();
  expectTypeOf<A11ySnapshot["axeLoaded"]>().toEqualTypeOf<boolean>();
  // Leaving it out is a compile error on purpose: only the runtime builds a snapshot.
  expectTypeOf<{
    revision: number;
    report: ReturnType<typeof emptyReport>;
    highlight: [];
  }>().not.toExtend<A11ySnapshot>();
});
