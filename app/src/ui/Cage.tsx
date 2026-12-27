// The opening illustration: one beam with invented numbers. It turns from the cage to the cross-section, because that is where bars are
// counted, and the count then gives the weight. Drawn on a canvas; adapted from the kit of P011H2.
import { useEffect, useRef, useState } from 'react'
import { kg } from './bits.tsx'

type Point = [number, number]
type Bars = 'upper' | 'lower'
const INK = '#15242b', MUTED = '#4a5b64', ACT = '#0b5563', MARK = '#ffe45c', PAPER = '#ffffff'
const LENGTH = 522
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => x * x * (3 - 2 * x)
const ROWS: Record<Bars, { xs: number[]; y: number }> = { upper: { xs: [-63, 0, 63], y: -63 }, lower: { xs: [-63, -31.5, 0, 31.5, 63], y: 63 } }

/** t = 0 is the cage, t = 1 the section. */
function paint(c: HTMLCanvasElement, t: number, chosen: Bars) {
  const w = c.clientWidth, h = c.clientHeight, ratio = Math.min(window.devicePixelRatio || 1, 2), g = c.getContext('2d')
  if (!w || !h || !g) return
  if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) { c.width = Math.round(w * ratio); c.height = Math.round(h * ratio) }
  g.setTransform(ratio, 0, 0, ratio, 0, 0); g.clearRect(0, 0, w, h)
  const scale = Math.min(w / 680, h / 480)
  g.translate(w / 2, h / 2 + 6 * scale); g.scale(scale, scale)
  const line = (pts: Point[], colour: string | null, width = 1, fill: string | null = null, dash: number[] = []) => {
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(dash)
    if (fill) { g.closePath(); g.fillStyle = fill; g.fill() }
    if (colour) { g.strokeStyle = colour; g.lineWidth = width; g.stroke() }
    g.setLineDash([])
  }
  const dot = (p: Point, r: number, fill: string, width = 1) => { g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); g.lineWidth = width; g.strokeStyle = INK; g.stroke() }
  const words = (text: string, x: number, y: number, size: number, colour = INK, align: CanvasTextAlign = 'left', weight = 400) => { g.font = `${weight} ${size}px Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif`; g.textAlign = align; g.fillStyle = colour; g.fillText(text, x, y) }
  const yaw = (1 - t) * 0.94, pitch = (1 - t) * 0.58, z = 1 + t * t * 0.7
  const at = (x: number, y: number, along: number): Point => { const v = along - LENGTH / 2; return [z * (x * Math.cos(yaw) + v * Math.sin(yaw)), z * (Math.sin(pitch) * (x * Math.sin(yaw) - v * Math.cos(yaw)) + y * Math.cos(pitch))] }
  const face = (along: number): Point[] => [at(-98, -98, along), at(98, -98, along), at(98, 98, along), at(-98, 98, along)]
  const near = face(0), far = face(LENGTH), depth = clamp((1 - t) * 2.8)
  g.globalAlpha = depth
  for (let i = 0; i < 4; i++) { line([near[i], far[i]], '#83939b', 1.1, null, [5, 5]); line([far[i], far[(i + 1) % 4]], '#83939b', 1.1) }
  g.globalAlpha = 1
  const tie = (along: number, alpha: number) => {
    g.globalAlpha = alpha
    const r = 77, pts: Point[] = []
    for (let k = 0; k < 4; k++) for (let j = 0; j <= 6; j++) { const a = Math.PI + ((k + j / 6) * Math.PI) / 2; pts.push(at([-1, 1, 1, -1][k] * (r - 12) + Math.cos(a) * 12, [-1, -1, 1, 1][k] * (r - 12) + Math.sin(a) * 12, along)) }
    pts.push(pts[0]); line(pts, INK, 4 * z); line(pts, '#9fb0b7', 1.6 * z); g.globalAlpha = 1
  }
  const rod = (x: number, y: number, on: boolean) => {
    const end = at(x, y, LENGTH), start = at(x, y, 0)
    line([end, start], INK, 10 * z); line([end, start], on ? '#e8c640' : '#8fa3ab', 7 * z); line([end, start], on ? MARK : '#dbe4e8', 2.8 * z)
    g.globalAlpha = 0.7 * depth
    for (let i = 4; i < LENGTH; i += 7) { const p = at(x, y, i), v = 2.6 * z; line([[p[0] - v, p[1] - v], [p[0] + v, p[1] + v]], on ? '#6b540c' : INK, z) }
    g.globalAlpha = 1
  }
  for (const x of ROWS.upper.xs) rod(x, ROWS.upper.y, chosen === 'upper')
  for (const x of ROWS.lower.xs) rod(x, ROWS.lower.y, chosen === 'lower')
  for (let along = LENGTH - 14; along > 20; along -= 38) tie(along, depth * 0.88)
  tie(10, 1)
  line([...near, near[0]], INK, 1.6)
  for (const which of ['upper', 'lower'] as const) for (const x of ROWS[which].xs) dot(at(x, ROWS[which].y, 0), 5 * z, which === chosen ? MARK : '#c9d4d9', 1.6 * z)
  // The note stands at the bars that are chosen, as on a drawing.
  const row = ROWS[chosen], side = chosen === 'upper' ? -1 : 1
  const from = at(side * 63, row.y, 0), y = chosen === 'upper' ? -178 : 186
  line([from, [side * 214, y], [side * 316, y]], ACT, 1.5); dot(from, 3, INK)
  const left = side < 0 ? -316 : 214
  line([[left, y - 34], [left + 102, y - 34], [left + 102, y - 4], [left, y - 4]], null, 1, MARK)
  words(`${row.xs.length}-T16`, left + 51, y - 11, 22, INK, 'center', 600)
  g.globalAlpha = depth
  const a = at(-100, -135, 0), b = at(-100, -135, LENGTH)
  line([a, b], MUTED, 1.2); for (const [x, yy] of [a, b]) line([[x - 4, yy - 6], [x + 4, yy + 6]], MUTED, 1.2)
  g.save(); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); g.rotate(Math.atan2(b[1] - a[1], b[0] - a[0])); g.fillStyle = PAPER; g.fillRect(-34, -13, 68, 26); words('5000', 0, 6, 17, INK, 'center'); g.restore()
  g.globalAlpha = 1
}

export function Cage() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [section, setSection] = useState(false)
  const [bars, setBars] = useState<Bars>('lower')
  const place = useRef(0)
  useEffect(() => {
    const c = canvas.current!
    const goal = section ? 1 : 0, from = place.current, still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    const start = performance.now()
    const step = (now: number) => {
      const p = still || from === goal ? 1 : clamp((now - start) / 650)
      place.current = from + (goal - from) * smooth(p)
      paint(c, place.current, bars)
      if (p < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    const watch = new ResizeObserver(() => paint(c, place.current, bars))
    watch.observe(c)
    return () => { cancelAnimationFrame(frame); watch.disconnect() }
  }, [section, bars])
  const n = ROWS[bars].xs.length
  return (
    <figure className="cage">
      <div className="cage-tools">
        <div role="group" aria-label="View of the beam"><button type="button" aria-pressed={!section} onClick={() => setSection(false)}>Cage</button><button type="button" aria-pressed={section} onClick={() => setSection(true)}>Section</button></div>
        <div role="group" aria-label="Bars to follow"><button type="button" aria-pressed={bars === 'upper'} onClick={() => setBars('upper')}>Top bars</button><button type="button" aria-pressed={bars === 'lower'} onClick={() => setBars('lower')}>Bottom bars</button></div>
      </div>
      <canvas ref={canvas} role="img" aria-label={`Illustration of a beam with three top bars and five bottom bars. The ${bars === 'upper' ? 'top' : 'bottom'} bars are highlighted.`} />
      <figcaption>
        <span className="working num"><mark>{n} bars</mark> × 5.000 m × {(16 ** 2 / 162).toFixed(3)} kg/m = <strong>{kg((n * 5 * 16 ** 2) / 162)} kg</strong></span>
        <small>Illustration with invented numbers, not from a project.</small>
      </figcaption>
    </figure>
  )
}
