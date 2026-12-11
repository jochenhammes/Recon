import { describe, expect, it } from "vitest";
import { DEFAULT_SURFACE_SETTINGS, effectiveMode, regionName, sanitizeSurfaceSettings } from "./settings";

describe("surface settings", () => {
  it("falls back to the defaults for missing or invalid project values", () => {
    expect(sanitizeSurfaceSettings(undefined)).toEqual(DEFAULT_SURFACE_SETTINGS);
    expect(sanitizeSurfaceSettings({ on: "yes", surface: "sphere", hemispheres: [], mode: "median", threshold: -3, extendMm: 99, preset: "top" })).toEqual({
      ...DEFAULT_SURFACE_SETTINGS,
      extendMm: 10,
    });
  });

  it("keeps valid values", () => {
    const s = { on: true, surface: "inflated", hemispheres: ["right", "right"], mode: "absmax", threshold: 2, extendMm: 1.5, preset: "dorsal" };
    expect(sanitizeSurfaceSettings(s)).toEqual({ ...s, hemispheres: ["right"] });
  });

  it("uses the majority label for label images", () => {
    expect(effectiveMode(DEFAULT_SURFACE_SETTINGS, "labels")).toBe("label");
    expect(effectiveMode({ ...DEFAULT_SURFACE_SETTINGS, mode: "max" }, "hot")).toBe("max");
  });

  it("names DKT cortex regions with the hemisphere", () => {
    const names = new Map([
      [1024, "ctx-lh-precentral"],
      [2024, "ctx-rh-precentral"],
      [17, "Left-Hippocampus"],
    ]);
    expect(regionName(names, 1024, "links", "rechts")).toBe("precentral, links");
    expect(regionName(names, 2024, "left", "right")).toBe("precentral, right");
    expect(regionName(names, 17, "l", "r")).toBe("Left-Hippocampus");
    expect(regionName(names, 0, "l", "r")).toBeNull();
    expect(regionName(names, 5, "l", "r")).toBe("5");
  });
});
