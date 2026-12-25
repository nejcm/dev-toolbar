/**
 * `@nejcm/dev-toolbar/testing`: test helpers for extension authors. `renderWithToolbar` needs the
 * optional peer `@testing-library/react`; the rest works without it.
 *
 * Core values come through the package specifier, never `../core/*`: the CJS build doesn't
 * code-split, so a relative import would inline a second core.
 */
export { renderWithToolbar } from "./renderWithToolbar";
export type {
  RenderWithToolbarOptions,
  RenderWithToolbarResult,
  ToolbarHandle,
} from "./renderWithToolbar";

export { cleanupToolbar, mountToolbar } from "./lifecycle";

export { setTestingLibrary, testingLibraryReady } from "./reactTestingLibrary";
export type { ReactTestingLibrary } from "./reactTestingLibrary";

export { makeCommand, makeExtension, resetExtensionIds } from "./makeExtension";
export type { MakeCommandOptions, MakeExtensionOptions } from "./makeExtension";

export { fakeExtensionApi } from "./fakeExtensionApi";
export type { FakeExtensionApi, FakeExtensionApiOptions } from "./fakeExtensionApi";

export { createMockBus } from "./mockBus";
export type {
  CreateMockBusOptions,
  MockBus,
  MockBusEvent,
  MockBusHandler,
  MockBusSubscribeOptions,
  MockClock,
} from "./mockBus";

export { installToolbarLayout } from "./layout";
export type {
  InstallToolbarLayoutOptions,
  ToolbarLayoutHandle,
  ToolbarLayoutObserver,
} from "./layout";

export { installClipboard } from "./clipboard";
export type { ClipboardStub, ClipboardWrite } from "./clipboard";

export { createMemoryStorage, createNullStorage } from "@nejcm/dev-toolbar";
