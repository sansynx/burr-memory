import { describe, expect, it } from "vitest";
import { getHarnessCapabilities } from "../../src/codex/capabilities.js";

describe("host capabilities", () => {
  it.each([
    [" Windsurf ", "Windsurf"],
    [" grok-build ", "Grok Build"],
  ])("reports instruction guidance for %s without automatic tool interception", (key, name) => {
    expect(getHarnessCapabilities(key)).toEqual({
      name,
      beforeToolObservation: false,
      afterToolObservation: false,
      blocking: false,
      contextInjection: true,
    });
  });
});
