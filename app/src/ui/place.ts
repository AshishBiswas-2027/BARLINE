// Where a place on the drawing is on the screen. Boxes are kept in unrotated PDF points; PDF.js supplies the page's own
// transform, which already holds its rotation and crop box. Nothing here knows about either, so there is one conversion only.
import type { Box, PageGeometry } from '../model/project.ts'

export type View = { scale: number; x: number; y: number }
export type Rect = { x: number; y: number; w: number; h: number }
export type Size = { w: number; h: number }
/** The parts of a PDF.js viewport that are needed, made at scale 1. */
export type Viewport = { width: number; height: number; convertToViewportPoint: (x: number, y: number) => number[] }

/** Evidence is enlarged until its text is about this high on screen: easy to read, with its surroundings. */
const TEXT_HEIGHT_PX = 24

/** Box to a rectangle on the upright page, at scale 1. */
export function onPage(base: Viewport, box: Pick<Box, 'rect'>): Rect {
  const [ax, ay] = base.convertToViewportPoint(box.rect[0], box.rect[1])
  const [bx, by] = base.convertToViewportPoint(box.rect[2], box.rect[3])
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }
}

const centred = (size: Size, scale: number, cx: number, cy: number): View => ({ scale, x: size.w / 2 - cx * scale, y: size.h / 2 - cy * scale })
export const wholePage = (base: Viewport, size: Size): View => centred(size, Math.min(size.w / base.width, size.h / base.height) * 0.97, base.width / 2, base.height / 2)

/** The view that shows all given rectangles, large enough to read and with room around them. */
export function closeUp(base: Viewport, size: Size, target: Rect[]): View {
  const whole = wholePage(base, size)
  if (!target.length) return whole
  const x0 = Math.min(...target.map((r) => r.x)), y0 = Math.min(...target.map((r) => r.y))
  const x1 = Math.max(...target.map((r) => r.x + r.w)), y1 = Math.max(...target.map((r) => r.y + r.h))
  const scale = Math.max(whole.scale, Math.min(TEXT_HEIGHT_PX / Math.min(...target.map((r) => Math.min(r.w, r.h))), (size.w * 0.72) / (x1 - x0), (size.h * 0.72) / (y1 - y0)))
  return inside(base, size, centred(size, scale, (x0 + x1) / 2, (y0 + y1) / 2))
}
/** A value near the edge of the sheet must not fill half the window with empty space: at most a tenth of it lies beside the page. */
function inside(base: Viewport, size: Size, v: View): View {
  const keep = (at: number, page: number, frame: number) => (page <= frame ? (frame - page) / 2 : Math.min(frame * 0.1, Math.max(frame * 0.9 - page, at)))
  return { ...v, x: keep(v.x, base.width * v.scale, size.w), y: keep(v.y, base.height * v.scale, size.h) }
}
/** Canvas pixels for each CSS pixel: as sharp as the display, within a limit that keeps the memory of one picture near 32 MB. */
export const sharpness = (display: number, size: Size, budget = 8e6) => Math.max(1, Math.min(display || 1, 3, Math.sqrt(budget / Math.max(1, size.w * size.h))))

/** False when the page is not laid out as it was when the places were recorded: then no mark may be drawn. */
export const sameGeometry = (page: { view: number[]; rotate: number }, recorded: PageGeometry | undefined) =>
  !recorded || (page.rotate === recorded.rotate && recorded.view.every((v, i) => Math.abs(v - page.view[i]) < 0.5))
/** Places outside the visible page cannot be right. */
export const onVisiblePage = (base: Viewport, r: Rect) => r.x >= -1 && r.y >= -1 && r.x + r.w <= base.width + 1 && r.y + r.h <= base.height + 1
