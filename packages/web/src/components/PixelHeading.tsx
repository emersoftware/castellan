import { useLayoutEffect, useRef } from "react";
import { paintHeading, rasterDither } from "../render/interfaceDither";

export function PixelHeading({ as: Tag, children }: { as: "h1" | "h2" | "h3"; children: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const heading = canvas?.parentElement;
    if (!canvas || !heading) return;
    const resize = new ResizeObserver(() => {
      canvas.hidden = !paintHeading(canvas, heading, children);
    });
    resize.observe(heading);
    return () => resize.disconnect();
  }, [children]);
  return <Tag>{children}{rasterDither && <canvas ref={ref} aria-hidden hidden />}</Tag>;
}
