import { describe, expect, it } from "vitest";
import { type FrameSource, extractFrame, frameLabel, frameTimeText, hasTiming, meanOfFrameRange } from "./frames";

const frames = [Float32Array.from([1, 2, NaN]), Float32Array.from([3, 4, 5]), Float32Array.from([10, 20, 30])];
const timed: FrameSource = { frames, start: [0, 60, 300], duration: [60, 240, 600], timeSource: "dicom" };
const untimed: FrameSource = { frames, start: [0, 0, 0], duration: [0, 0, 0], timeSource: "nifti" };
// NIfTI without pixdim[4]: the loader fills in 1 min per frame as placeholder.
const placeholder: FrameSource = { frames, start: [0, 60, 120], duration: [60, 60, 60], timeSource: "nifti", timesAssumed: true };

describe("IMCALC frames", () => {
  it("extracts a copy of one frame, scaled", () => {
    const f = extractFrame(timed, 1, 2);
    expect(Array.from(f)).toEqual([6, 8, 10]);
    f[0] = 99;
    expect(frames[1][0]).toBe(3);
    expect(Number.isNaN(extractFrame(timed, 0)[2])).toBe(true);
  });

  it("rejects frames outside the series", () => {
    expect(() => extractFrame(timed, 3)).toThrow();
    expect(() => extractFrame(timed, -1)).toThrow();
    expect(() => meanOfFrameRange(timed, 0, 5)).toThrow();
  });

  it("averages a range weighted by duration, equally without timing", () => {
    expect(hasTiming(timed)).toBe(true);
    expect(hasTiming(untimed)).toBe(false);
    // (3·240 + 10·600) / 840
    expect(meanOfFrameRange(timed, 1, 2)[0]).toBeCloseTo((3 * 240 + 10 * 600) / 840, 5);
    expect(meanOfFrameRange(untimed, 1, 2)[0]).toBeCloseTo(6.5, 5);
    expect(meanOfFrameRange(untimed, 2, 1, 2)[1]).toBeCloseTo(24, 5);
    expect(Number.isNaN(meanOfFrameRange(timed, 0, 1)[2])).toBe(true);
    expect(Array.from(meanOfFrameRange(timed, 2, 2))).toEqual([10, 20, 30]);
  });

  it("labels frames with their time if known", () => {
    expect(frameLabel(untimed, 1)).toBe("Frame 2");
    expect(frameLabel(timed, 1)).toBe("Frame 2 (1–5 min)");
    expect(frameTimeText(timed, 0, 2)).toBe("0–15 min");
    expect(frameTimeText(untimed, 0, 2)).toBe("");
    expect(frameLabel(placeholder, 0)).toBe("Frame 1");
    expect(hasTiming({ ...placeholder, timeSource: "manuell" })).toBe(true);
  });
});
