import { BAYER_4X4 } from "./bayer";

// WebKit can paint SVG-filtered HTML completely black. Touch callouts cover
// iOS, while nbsp-mode also covers desktop WebKit and embedded views.
export const rasterDither = typeof CSS !== "undefined" && CSS.supports("(-webkit-touch-callout: none) or (-webkit-nbsp-mode: space)");

function threshold(x: number, y: number) {
  return (BAYER_4X4[(y % 4) * 4 + x % 4] + 0.5) / 16;
}

function tone(value: number, t: number) {
  return 85 * Math.floor(value / 85 + t);
}

/** One Bayer cell wide. Reuse a single canvas for all five gradients. */
export function installTextures(root: HTMLElement) {
  root.classList.add("raster-dither");
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const gradient = (top: number, bottom: number, height = 32, contrast = 1) => {
    canvas.height = height;
    const image = ctx.createImageData(4, height);
    for (let y = 0; y < height; y++) {
      const value = top + (bottom - top) * y / (height - 1);
      for (let x = 0; x < 4; x++) {
        const grey = Math.round(contrast * tone(value, threshold(x, y)));
        image.data.set([grey, grey, grey, 255], (y * 4 + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
    return `url(${canvas.toDataURL()})`;
  };
  root.style.setProperty("--ink-dark", gradient(42, 5));
  root.style.setProperty("--ink-light", gradient(255, 140));
  root.style.setProperty("--ink-panel", gradient(22, 0, 160, 0.47));
  root.style.setProperty("--ink-fine", gradient(16, 0, 64, 0.35));
  root.style.setProperty("--ink-text", gradient(234, 191, 24));
}

/** Keep native text when the heading wraps or canvas pixels are unavailable. */
export function paintHeading(canvas: HTMLCanvasElement, heading: HTMLElement, text: string) {
  const style = getComputedStyle(heading);
  const { clientWidth: width, clientHeight: height } = heading;
  if (!width || !height || height > parseFloat(style.fontSize) * 1.55) return false;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.font = `${style.fontSize} ${style.fontFamily}`;
  if (ctx.measureText(text).width > width) return false;
  const centered = style.textAlign === "center";
  ctx.textAlign = centered ? "center" : "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, centered ? width / 2 : 0, height / 2 + 1);
  const image = ctx.getImageData(0, 0, width, height);
  let visible = false;
  for (let i = 0; i < image.data.length; i += 4) {
    const t = threshold((i / 4) % width, Math.floor(i / 4 / width));
    const alpha = image.data[i + 3] >= t * 256 ? 255 : 0;
    if (alpha) visible = true;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = tone(230, t);
    image.data[i + 3] = alpha;
  }
  ctx.putImageData(image, 0, 0);
  return visible;
}
