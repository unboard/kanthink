/**
 * Where the cursor belongs in words that are already laid out. Fitting trims lines,
 * drops blank ones and may wrap, so the text being typed and the lines on the canvas
 * are matched here, one place per character plus one for the end.
 */
export interface Spot {
  line: number
  /** Letters of that line before the cursor. */
  col: number
  /** Spaces typed past the end of the line, which the layout doesn't draw. */
  over: number
  /** Blank lines below it, which the layout doesn't draw either. */
  down: number
}

export function spots(value: string, lines: string[]): Spot[] {
  const out: Spot[] = []
  let next = 0
  let down = 0
  for (const raw of value.split('\n')) {
    const text = raw.trim()
    if (!text) {
      // Nothing is drawn for it yet, so it hangs below the last line that is.
      for (let i = 0; i <= raw.length; i++) out.push({ line: Math.max(0, next - 1), col: 0, over: i, down: next ? down + 1 : 0 })
      down++
      continue
    }
    down = 0
    const lead = raw.length - raw.trimStart().length
    let line = next
    let col = 0
    for (let i = 0; i <= raw.length; i++) {
      if (i < lead) {
        out.push({ line: next, col: 0, over: 0, down: 0 })
        continue
      }
      out.push({ line, col, over: Math.max(0, i - lead - text.length), down: 0 })
      if (i >= lead + text.length) continue
      const at = lines[line] ?? ''
      if (/\s/.test(raw[i])) {
        // Either a space in the line, where the line broke, or one of several run together.
        if (/\s/.test(at[col] ?? '')) col++
        else if (col >= at.length) {
          line++
          col = 0
        }
      } else col++
    }
    next = line + 1
  }
  return out
}
