export interface BackgroundRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function resolveSize(value: string, containerSize: number, imageSize: number): number | undefined {
  const normalized = value.trim().toLowerCase();

  if (!normalized || normalized === "auto") return undefined;
  if (normalized.endsWith("%")) return (containerSize * Number.parseFloat(normalized)) / 100;

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : imageSize;
}

function resolvePosition(value: string, remainingSpace: number): number {
  if (remainingSpace === 0) return 0;

  const normalized = value.trim().toLowerCase();

  if (normalized === "left" || normalized === "top") return 0;
  if (normalized === "center") return remainingSpace / 2;
  if (normalized === "right" || normalized === "bottom") return remainingSpace;

  if (normalized.endsWith("%")) {
    const percentage = Number.parseFloat(normalized);
    return percentage === 0 ? 0 : (remainingSpace * percentage) / 100;
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : remainingSpace / 2;
}

/**
 * Resolves the image rectangle for the common CSS background-size and
 * background-position forms used by hero/background images.
 */
export function calculateBackgroundRect(
  backgroundSize: string,
  backgroundPosition: string,
  containerWidth: number,
  containerHeight: number,
  imageWidth: number,
  imageHeight: number,
): BackgroundRect {
  if (containerWidth <= 0 || containerHeight <= 0 || imageWidth <= 0 || imageHeight <= 0) {
    return { x: 0, y: 0, width: imageWidth, height: imageHeight };
  }

  const size = backgroundSize.trim().toLowerCase();
  let width: number;
  let height: number;

  if (size === "cover" || size === "contain") {
    const scaleX = containerWidth / imageWidth;
    const scaleY = containerHeight / imageHeight;
    const scale = size === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    width = imageWidth * scale;
    height = imageHeight * scale;
  } else {
    const dimensions = size.split(/\s+/);
    const widthValue = resolveSize(dimensions[0] ?? "auto", containerWidth, imageWidth);
    const heightValue = resolveSize(dimensions[1] ?? "auto", containerHeight, imageHeight);

    if (widthValue === undefined && heightValue === undefined) {
      width = imageWidth;
      height = imageHeight;
    } else if (widthValue === undefined) {
      height = heightValue as number;
      width = imageWidth * (height / imageHeight);
    } else if (heightValue === undefined) {
      width = widthValue;
      height = imageHeight * (width / imageWidth);
    } else {
      width = widthValue;
      height = heightValue;
    }
  }

  const positions = backgroundPosition.trim().split(/\s+/).filter(Boolean);
  let horizontal = positions[0] ?? "0%";
  let vertical = positions[1] ?? "50%";

  if (positions.length === 1) {
    if (horizontal === "top" || horizontal === "bottom") {
      vertical = horizontal;
      horizontal = "50%";
    } else {
      vertical = "50%";
    }
  }

  return {
    x: resolvePosition(horizontal, containerWidth - width),
    y: resolvePosition(vertical, containerHeight - height),
    width,
    height,
  };
}
