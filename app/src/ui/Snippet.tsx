// Small crops of the drawing, so readings from different sheets can be compared without switching between them.
import { useEffect, useRef, useState } from 'react'
import type { Box, Source } from '../model/project.ts'
import { loadDrawing } from '../storage.ts'
import { onPage, onVisiblePage, sameGeometry } from './place.ts'

const SIZE = { w: 230, h: 76 }
/** One crop at a time keeps memory low. */
let queue: Promise<unknown> = Promise.resolve()

export default function Snippet({ projectId, source, box }: { projectId: string; source: Source; box: Box }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'wait' | 'shown' | 'none'>('wait')
  useEffect(() => {
    let live = true
    queue = queue.then(async () => {
      if (!live) return
      const pdf = await import('./pdf.ts')
      const page = await pdf.openPage(`${projectId}/${box.source}`, () => loadDrawing(projectId, source), box.page)
      const canvas = ref.current
      if (!live || !canvas) return
      if (!page) return setState('none')
      const base = page.getViewport({ scale: 1 })
      const at = onPage(base, box)
      // The same rule as the large view: on another layout of the page a mark would point at the wrong thing.
      if (!sameGeometry(page, source.sheets.find((s) => s.page === box.page)?.geometry) || !onVisiblePage(base, at)) return setState('none')
      const { x, y, w, h } = at
      const [cx, cy] = [x + w / 2, y + h / 2]
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const scale = Math.min((SIZE.w * 0.8) / w, (SIZE.h * 0.38) / h) * ratio
      canvas.width = SIZE.w * ratio
      canvas.height = SIZE.h * ratio
      await page.render({ canvas, viewport: page.getViewport({ scale, offsetX: canvas.width / 2 - cx * scale, offsetY: canvas.height / 2 - cy * scale }) }).promise
      const c = canvas.getContext('2d')!
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.globalCompositeOperation = 'multiply'
      c.fillStyle = '#ffe45c'
      c.fillRect((canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale)
      if (live) setState('shown')
    }).catch(() => { if (live) setState('none') })
    return () => { live = false }
  }, [projectId, source, box])
  if (state === 'none') return <span className="snippet none">Drawing not available</span>
  return <canvas ref={ref} className="snippet" aria-hidden="true" style={{ width: SIZE.w, height: SIZE.h }} />
}
