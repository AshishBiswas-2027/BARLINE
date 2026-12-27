// Settles how the ties inside a column run: a shape the calculator can measure, and the bars on each face.
import { useState, type ReactNode } from 'react'
import type { Question } from '../model/project.ts'
import { SHAPES, type Arrangement, type Choice, type Shape } from '../review/arrangement.ts'
import { chooseArrangement, previewArrangement, type ArrangementPreview } from '../review/questions.ts'
import { kg, Problem } from './bits.tsx'
import { ImpactTable } from './Impact.tsx'
import { AnswerForm, type Advance } from './Task.tsx'
import { useDraft, useSession } from './session.tsx'

/** A sketch of the shape as the calculator measures it. It is not taken from the drawing and has no scale. */
export function Sketch({ inner, long, short }: Choice) {
  const w = 132, h = 78, m = 12
  const x = (i: number) => m + (i * (w - 2 * m)) / (long - 1), y = (i: number) => m + (i * (h - 2 * m)) / (short - 1)
  const bars = Array.from({ length: long }, (_, i) => [[x(i), y(0)], [x(i), y(short - 1)]]).flat().concat(Array.from({ length: short - 2 }, (_, i) => [[x(0), y(i + 1)], [x(long - 1), y(i + 1)]]).flat())
  const ring = (x0: number, y0: number, x1: number, y1: number) => <rect x={x0 - 4} y={y0 - 4} width={x1 - x0 + 8} height={y1 - y0 + 8} rx="4" className="inner" />
  const middle = Math.floor((long - 1) / 2), across = <line x1={x(middle)} y1={y(0) - 5} x2={x(middle)} y2={y(short - 1) + 5} className="inner" />
  return (
    <svg className="sketch" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Sketch: ${SHAPES[inner].text}. ${long} bars on the long face, ${short} on the short face`}>
      <rect x={x(0) - 6} y={y(0) - 6} width={x(long - 1) - x(0) + 12} height={y(short - 1) - y(0) + 12} rx="5" className="outer" />
      {inner === 'end-rings' && <>{ring(x(0), y(0), x(1), y(short - 1))}{ring(x(long - 2), y(0), x(long - 1), y(short - 1))}{across}</>}
      {inner === 'rings' && <>{ring(x(1), y(0), x(long - 2), y(short - 1))}{ring(x(0), y(1), x(long - 1), y(short - 2))}{across}</>}
      {inner === 'links' && <>{across}<line x1={x(0) - 5} y1={y(Math.floor((short - 1) / 2))} x2={x(long - 1) + 5} y2={y(Math.floor((short - 1) / 2))} className="inner" /></>}
      {bars.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r="2.8" />)}
    </svg>
  )
}

export function ArrangementForm({ q, a, advance, none, cannot }: { q: Question; a: Arrangement & { ok: true }; advance: Advance; none: () => void; cannot?: ReactNode }) {
  const { state } = useSession()
  const [shape, setShape] = useDraft(`${q.id}:shape`)
  const [long, setLong] = useDraft(`${q.id}:long`)
  const [preview, setPreview] = useState<ArrangementPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const offer = a.offers.find((o) => o.inner === shape && !o.blocked)
  const face = offer?.faces.find((f) => String(f.long) === long)
  const name = a.typeId.replace(/^type:/, '')
  if (preview) return (
    <>
      <h2>Preview: {SHAPES[preview.choice.inner].name}, {preview.choice.long} × {preview.choice.short} bars</h2>
      <ImpactTable impact={preview} />
      <AnswerForm q={q} action="Use this arrangement" cancel={() => setPreview(null)} note="Choose “An accepted assumption” if the cross-section does not show it clearly. The steel is then marked as estimated. You can undo this from the history."
        submit={(answer) => advance((s, who) => chooseArrangement(s, preview, { ...who, ...answer }), `Arrangement used. New total ${kg(preview.totalAfter.knownKg)} kg.`)} />
    </>
  )
  const look = () => {
    if (!offer) return setError('Choose the shape you see, or “None of these shapes”.')
    if (!face) return setError('Choose the number of bars on the long face.')
    try { setPreview(previewArrangement(state, q.id, { inner: offer.inner, long: face.long, short: face.short })); setError(null) } catch (e) { setError((e as Error).message) }
  }
  return (
    <section className="arrangement answer">
      <fieldset className="options">
        <legend>Which ties do you see in the cross-section of {name}?</legend>
        {a.offers.map((o) => (
          <label key={o.inner} className={o.blocked ? 'off' : undefined}>
            <input type="radio" name="shape" value={o.inner} disabled={!!o.blocked} checked={shape === o.inner} onChange={() => { setShape(o.inner); setLong(o.faces.length === 1 ? String(o.faces[0].long) : ''); setError(null) }} />
            <span>{SHAPES[o.inner].name}<small>{SHAPES[o.inner].text}.{o.blocked && ` Not possible here: ${o.blocked}.`}</small></span>
            <Sketch inner={o.inner as Shape} long={face && shape === o.inner ? face.long : 5} short={face && shape === o.inner ? face.short : 3} />
          </label>
        ))}
        <p className="hint">The sketches show how the calculator measures each shape. They are not taken from this drawing and have no scale. Every shape has the outer tie, which is already counted.</p>
      </fieldset>
      {offer && (
        <div className="field">
          <label htmlFor="long-face">Bars on the long face, both corners included</label>
          <select id="long-face" value={long} onChange={(e) => { setLong(e.target.value); setError(null) }}><option value="">Choose…</option>{offer.faces.map((f) => <option key={f.long} value={f.long}>{f.long} on the long face, {f.short} on the short face</option>)}</select>
          <p className="hint">Only combinations that add up to the {a.bars} main bars of the schedule are listed. The calculation spaces the bars of a face equally.</p>
        </div>
      )}
      <Problem>{error}</Problem>
      <div className="actions main"><button type="button" className="primary" onClick={look}>Preview the quantity</button><button type="button" onClick={none}>None of these shapes</button>{cannot}</div>
    </section>
  )
}
