import { describe, expect, it } from "vitest";
import { calculateBackgroundRect } from "../src/background";

describe("calculateBackgroundRect", () => {
  it("uses the full image dimensions for auto background sizing", () => {
    expect(calculateBackgroundRect("auto", "0% 0%", 400, 300, 800, 600)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
  });

  it("covers the container and centers the cropped image", () => {
    expect(calculateBackgroundRect("cover", "50% 50%", 400, 300, 800, 800)).toEqual({
      x: -50,
      y: 0,
      width: 400,
      height: 400,
    });
  });

  it("contains the image and centers the letterboxed image", () => {
    expect(calculateBackgroundRect("contain", "center center", 400, 300, 800, 800)).toEqual({
      x: 50,
      y: 0,
      width: 300,
      height: 300,
    });
  });

  it("resolves percentages and pixel positions", () => {
    expect(calculateBackgroundRect("50% auto", "right 12px", 400, 300, 800, 400)).toEqual({
      x: 200,
      y: 12,
      width: 200,
      height: 100,
    });
  });
});
