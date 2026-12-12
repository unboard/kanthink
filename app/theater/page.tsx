'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSession, signIn } from 'next-auth/react'
import { ChevronLeft, Clapperboard, Code2, Loader2, Trash2, RotateCcw, Wand2 } from 'lucide-react'
import { stageDoc, type StageMessage } from './stage'

/**
 * The Theater. Two ways to make a video:
 *   Film it  — a model of their choosing writes the shot (or nobody does) and a Gemini
 *              Omni model films it.
 *   Build it — a model writes the animation as code, and this browser plays and records
 *              it (how GPT-6.3 Astra makes its own videos). Costs only the code's tokens.
 * What a video will cost shows before they make it, what it did cost after, and the
 * month's total at the top.
 */

interface Choice { id: string; label: string; group?: string; ready: boolean; write?: number | null; quick?: number | null; full?: number | null; perSecond?: number }
interface Video { id: string; idea: string; script: string; writer: string | null; filmer?: string | null; kind?: string | null; costUsd?: number | null; hasCode?: boolean; url: string; seconds: number; aspect: string; createdAt: string | number }
type Mode = 'film' | 'build'
type Busy = 'write' | 'film' | 'build' | 'record' | 'upload' | null

const LENGTHS = [5, 10, 15]

/** Money the way people read it: 0.4¢, 7¢, $1.24. */
function usd(n: number | null | undefined) {
  if (n == null) return '—'
  if (n < 0.01) return `${(n * 100).toFixed(1)}¢`
  if (n < 1) return `${Math.round(n * 100)}¢`
  return `$${n.toFixed(2)}`
}

export default function TheaterPage() {
  const { status } = useSession()
  const [videos, setVideos] = useState<Video[]>([])
  const [idea, setIdea] = useState('')
  const [seconds, setSeconds] = useState(10)
  const [aspect, setAspect] = useState<'16:9' | '9:16'>('16:9')
  const [script, setScript] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(0)
  const [now, setNow] = useState(0)
  const [writers, setWriters] = useState<Choice[]>([])
  const [filmers, setFilmers] = useState<Choice[]>([])
  const [writer, setWriterRaw] = useState('')
  const [filmer, setFilmerRaw] = useState('')
  const [mode, setModeRaw] = useState<Mode>('film')
  const [size, setSize] = useState<'quick' | 'full'>('quick')
  const [spent, setSpent] = useState<{ month: number; all: number } | null>(null)
  const [byo, setByo] = useState<Record<string, string | null>>({})
  // A build in progress: its code on the stage, what it has cost so far, and how far the recording is.
  const [stage, setStage] = useState<{ code: string; cost: number; reviseOf?: string; tries: number } | null>(null)
  const [progress, setProgress] = useState(0)
  const [revising, setRevising] = useState<Video | null>(null)
  const [note, setNote] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)

  const setWriter = (v: string) => { setWriterRaw(v); localStorage.setItem('theater.writer', v) }
  const setFilmer = (v: string) => { setFilmerRaw(v); localStorage.setItem('theater.filmer', v) }
  const setMode = (m: Mode) => {
    setModeRaw(m)
    localStorage.setItem('theater.mode', m)
    if (m === 'build' && writer === 'none') setWriter('openai:gpt-6.3-astra')
  }
  const w = writers.find((x) => x.id === writer)
  const f = filmers.find((x) => x.id === filmer)
  const writerLabel = writer === 'none' ? '' : w?.label ?? 'the writer'
  const filmerLabel = f?.label ?? 'Omni'

  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/theater').then((r) => r.json()).then((d) => {
      setVideos(d.videos ?? [])
      setWriters(d.writers ?? [])
      setFilmers(d.filmers ?? [])
      setSpent(d.spent ?? null)
      setByo(d.byo ?? {})
      const sw = localStorage.getItem('theater.writer'), sf = localStorage.getItem('theater.filmer'), sm = localStorage.getItem('theater.mode')
      setWriterRaw(sw && (sw === 'none' || d.writers?.some((x: Choice) => x.id === sw)) ? sw : d.defaults?.writer ?? '')
      setFilmerRaw(sf && d.filmers?.some((x: Choice) => x.id === sf) ? sf : d.defaults?.filmer ?? '')
      if (sm === 'build') setModeRaw('build')
    }).catch(() => {})
  }, [status])

  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [busy])

  /** Each step's cost goes on the running total as it lands. */
  function addSpend(n: number | null | undefined) {
    if (!n) return
    setSpent((s) => s && { month: s.month + n, all: s.all + n })
  }

  async function call(step: Exclude<Busy, 'record' | 'upload' | null> | 'save' | 'sign', extra: Record<string, unknown>) {
    if (step !== 'save' && step !== 'sign') {
      setBusy(step)
      setStarted(Date.now())
      setNow(Date.now())
    }
    setError('')
    try {
      const r = await fetch('/api/theater', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step, idea, seconds, aspect, writer, filmer, size, ...extra }) })
      const d = await r.json().catch(() => ({ error: 'The Theater didn’t answer. Try again.' }))
      if (!r.ok) throw new Error(d.error ?? 'Something went wrong.')
      return d
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      setBusy(null)
      return null
    }
  }

  function landed(v: Video, alreadyCounted = 0) {
    setVideos((list) => [v, ...list])
    addSpend((v.costUsd ?? 0) - alreadyCounted)
  }

  // ── Film it ──
  async function film() {
    let shot = script || (writer === 'none' ? idea : '')
    let cost = 0
    if (!shot) {
      const r = await call('write', {})
      if (!r) return
      shot = r.script
      cost = r.cost ?? 0
      addSpend(cost)
      setScript(shot)
    }
    const r = await call('film', { script: shot, cost })
    setBusy(null)
    if (r?.video) {
      landed(r.video, cost)
      setScript('')
      setIdea('')
    }
  }

  async function rewrite() {
    const r = await call('write', {})
    setBusy(null)
    if (r) { setScript(r.script); addSpend(r.cost) }
  }

  // ── Build it ──
  async function build(prior?: { code: string; note: string; of: Video }) {
    const r = await call('build', prior ? { code: prior.code, note: prior.note } : {})
    if (!r) return
    addSpend(r.cost)
    if (prior) {
      setSeconds(prior.of.seconds)
      setAspect(prior.of.aspect === '9:16' ? '9:16' : '16:9')
    }
    setProgress(0)
    setStage({ code: r.code, cost: r.cost ?? 0, reviseOf: prior?.of.id, tries: 0 })
    setBusy('record')
    setStarted(Date.now())
  }

  // The stage talks back: ready → roll; done → upload and save; error → one repair by the builder.
  useEffect(() => {
    if (!stage) return
    const onMsg = async (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = e.data as StageMessage
      if (m.type === 'theater:ready') frame.current?.contentWindow?.postMessage('theater:roll', '*')
      else if (m.type === 'theater:progress') setProgress(m.t)
      else if (m.type === 'theater:error') {
        if (stage.tries >= 1) { setError(`The animation broke while playing: ${m.message}`); setBusy(null); return }
        const r = await call('build', { code: stage.code, note: `It throws when it runs: ${m.message}. Fix that, and nothing else.` })
        if (!r) return
        addSpend(r.cost)
        setProgress(0)
        setStage({ ...stage, code: r.code, cost: stage.cost + (r.cost ?? 0), tries: stage.tries + 1 })
        setBusy('record')
      } else if (m.type === 'theater:done') {
        setBusy('upload')
        try {
          const sig = await call('sign', {})
          if (!sig) return
          const form = new FormData()
          form.append('file', m.blob, m.mime.includes('mp4') ? 'video.mp4' : 'video.webm')
          form.append('api_key', sig.apiKey)
          form.append('timestamp', String(sig.timestamp))
          form.append('signature', sig.signature)
          form.append('folder', sig.folder)
          const up = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/video/upload`, { method: 'POST', body: form }).then((x) => x.json())
          if (!up?.secure_url) throw new Error(up?.error?.message ?? 'The upload didn’t finish.')
          const saved = await call('save', { url: up.secure_url, code: stage.code, cost: stage.cost, idea: idea || revising?.idea || 'Untitled' })
          if (saved?.video) {
            landed(saved.video, stage.cost)
            setIdea('')
            setRevising(null)
            setNote('')
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'The upload didn’t finish.')
        } finally {
          setBusy(null)
          setStage(null)
        }
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  async function revise() {
    if (!revising) return
    const { code } = await fetch(`/api/theater?id=${encodeURIComponent(revising.id)}`, { method: 'PUT' }).then((r) => r.json()).catch(() => ({ code: '' }))
    if (!code) { setError('That video’s code wasn’t kept, so it can’t be changed.'); return }
    await build({ code, note: note.trim() || 'Make it better.', of: revising })
  }

  function again(v: Video) {
    if (v.kind === 'build') {
      setRevising(v)
      setNote('')
      setModeRaw('build')
    } else {
      setIdea(v.idea)
      setScript(v.script)
      setSeconds(v.seconds)
      setAspect(v.aspect === '9:16' ? '9:16' : '16:9')
      setModeRaw('film')
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function remove(id: string) {
    setVideos((v) => v.filter((x) => x.id !== id))
    await fetch(`/api/theater?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
  }

  const took = Math.max(0, Math.round((now - started) / 1000))

  // What this video will cost, before they make it.
  const estimate = mode === 'build'
    ? { total: w?.[size] ?? null, parts: [`${w?.label ?? 'The builder'} writes the code ~${usd(w?.[size])}`, 'recording in your browser is free'] }
    : (() => {
        const write = writer === 'none' || script ? 0 : w?.write ?? 0
        const vid = (f?.perSecond ?? 0) * seconds
        return { total: write + vid, parts: [...(write ? [`${w?.label} writes ~${usd(write)}`] : []), `${filmerLabel} films ${seconds}s ~${usd(vid)}`] }
      })()
  const PROVIDER: Record<string, string> = { openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic' }
  const billedTo = (p: string) => `${byo[p] === 'byok' ? 'your' : byo[p] === 'owner' ? 'the owner’s' : 'Kanthink’s'} ${PROVIDER[p] ?? p} key`
  const writerProvider = writer.split(':')[0]

  if (status === 'unauthenticated') {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#140a0c] px-6 text-center text-amber-50">
        <div>
          <h1 className="font-serif text-4xl">The Theater</h1>
          <button onClick={() => signIn()} className="mt-6 rounded-full bg-amber-300 px-6 py-2.5 font-semibold text-[#2a0f12]">Sign in</button>
        </div>
      </main>
    )
  }

  const chip = (on: boolean) => `rounded-full px-3 py-1 text-sm ${on ? 'bg-amber-300 font-semibold text-[#2a0f12]' : 'border border-amber-200/20 text-amber-100/80'}`
  const selectCls = 'mt-1 block w-full rounded-lg border border-amber-200/15 bg-black/40 px-2.5 py-2 text-sm normal-case tracking-normal text-amber-50'
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-wider text-amber-300/70'
  const working = Boolean(busy)

  return (
    <main className="min-h-dvh bg-[#140a0c] text-amber-50" style={{ backgroundImage: 'radial-gradient(ellipse at top, rgba(190,30,45,.28), transparent 60%)' }}>
      <div className="mx-auto max-w-2xl px-4 pb-24 pt-4">
        <div className="flex items-center justify-between">
          <Link href="/prototypes/kan/city" className="inline-flex items-center gap-1 text-sm text-amber-100/60 hover:text-amber-100"><ChevronLeft className="h-4 w-4" /> Kan City</Link>
          {spent && <span title={`All time: ${usd(spent.all)}`} className="rounded-full border border-amber-200/15 px-3 py-1 text-[12px] text-amber-100/70">This month {usd(spent.month)}</span>}
        </div>

        <header className="mt-6 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.35em] text-amber-300/80">Now showing</p>
          <h1 className="mt-1 font-serif text-5xl tracking-tight">The Theater</h1>
          <p className="mt-2 text-sm text-amber-100/60">
            {mode === 'build' ? `${writerLabel} builds it as animation. Your browser records it.` : writerLabel ? `${writerLabel} writes the shot. ${filmerLabel} films it.` : `${filmerLabel} films your words as they are.`}
          </p>
        </header>

        <section className="mt-8 rounded-2xl border border-amber-200/15 bg-black/30 p-4">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1 text-sm">
            <button onClick={() => setMode('film')} className={`rounded-lg py-2 ${mode === 'film' ? 'bg-amber-300 font-semibold text-[#2a0f12]' : 'text-amber-100/70'}`}>Film it <span className="opacity-60">· footage</span></button>
            <button onClick={() => setMode('build')} className={`rounded-lg py-2 ${mode === 'build' ? 'bg-amber-300 font-semibold text-[#2a0f12]' : 'text-amber-100/70'}`}>Build it <span className="opacity-60">· animation</span></button>
          </div>

          {revising ? (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">Changing “{revising.idea.slice(0, 60)}”</p>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="What should change? Slower opening, bigger title, more bass…" className="mt-2 w-full resize-none bg-transparent text-[16px] leading-relaxed text-amber-50 placeholder:text-amber-100/35 focus:outline-none" />
              <button onClick={() => setRevising(null)} className="text-[12px] text-amber-100/50 hover:text-amber-100">Cancel</button>
            </div>
          ) : (
            <>
              <textarea
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                rows={3}
                placeholder="What’s the video? Kan parachutes into Kan City and the mushrooms get to work…"
                className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-amber-50 placeholder:text-amber-100/35 focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {LENGTHS.map((s) => <button key={s} onClick={() => setSeconds(s)} className={chip(seconds === s)}>{s}s</button>)}
                <span className="mx-1 h-5 w-px bg-amber-200/15" />
                {(['16:9', '9:16'] as const).map((a) => <button key={a} onClick={() => setAspect(a)} className={chip(aspect === a)}>{a === '16:9' ? 'Wide' : 'Tall'}</button>)}
                {mode === 'build' && (
                  <>
                    <span className="mx-1 h-5 w-px bg-amber-200/15" />
                    <button onClick={() => setSize('quick')} title="Three or four strong moments, tight code" className={chip(size === 'quick')}>Quick</button>
                    <button onClick={() => setSize('full')} title="More scenes and detail; about three times the code" className={chip(size === 'full')}>Detailed</button>
                  </>
                )}
              </div>
            </>
          )}

          <div className={`mt-3 grid grid-cols-1 gap-2 ${mode === 'film' ? 'sm:grid-cols-2' : ''}`}>
            <label className={labelCls}>
              {mode === 'build' ? 'Builds it' : 'Writes the shot'}
              <select value={writer} onChange={(e) => setWriter(e.target.value)} className={selectCls}>
                {mode === 'film' && <option value="none">Nobody: film my words</option>}
                {[...new Set(writers.map((x) => x.group))].map((g) => (
                  <optgroup key={g} label={g}>
                    {writers.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id} disabled={!x.ready}>{x.label}{x.ready ? ` · ~${usd(mode === 'build' ? x[size] : x.write)}` : ' (no key)'}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            {mode === 'film' && (
              <label className={labelCls}>
                Films it
                <select value={filmer} onChange={(e) => setFilmer(e.target.value)} className={selectCls}>
                  {filmers.map((x) => <option key={x.id} value={x.id} disabled={!x.ready}>{x.label}{x.ready ? ` · ${usd(x.perSecond)}/s` : ' (no key)'}</option>)}
                </select>
              </label>
            )}
          </div>

          {mode === 'film' && script && !revising && (
            <div className="mt-4 border-t border-amber-200/10 pt-3">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">
                <span>The shot{writerLabel ? `, by ${writerLabel}` : ''}</span>
                <button onClick={rewrite} disabled={working || !idea.trim() || writer === 'none'} className="normal-case tracking-normal text-amber-100/60 hover:text-amber-100 disabled:opacity-40">Write it again</button>
              </div>
              <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={6} className="mt-2 w-full resize-y rounded-lg bg-black/30 p-3 text-[14px] leading-relaxed text-amber-50/90 focus:outline-none" />
            </div>
          )}

          {stage && (
            <div className="mt-4">
              <div className={`mx-auto overflow-hidden rounded-xl border border-amber-200/15 bg-black ${aspect === '9:16' ? 'aspect-[9/16] max-h-[70dvh]' : 'aspect-video w-full'}`}>
                <iframe ref={frame} key={stage.code.length + ':' + stage.tries} title="Stage" sandbox="allow-scripts" allow="autoplay" srcDoc={stageDoc(stage.code, seconds, aspect)} className="h-full w-full" />
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-amber-200/10"><div className="h-full bg-amber-300 transition-[width]" style={{ width: `${Math.min(100, (progress / seconds) * 100)}%` }} /></div>
              <p className="mt-1 text-[12px] text-amber-100/50">Keep this tab in front while it records; it plays in real time.</p>
            </div>
          )}

          <button
            onClick={() => (revising ? revise() : mode === 'build' ? build() : film())}
            disabled={working || (revising ? false : !idea.trim() && !script.trim())}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#be1e2d] py-3 text-[15px] font-semibold text-amber-50 shadow-lg shadow-red-900/40 hover:bg-[#d0283a] disabled:opacity-50"
          >
            {working ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === 'build' ? <Wand2 className="h-4 w-4" /> : <Clapperboard className="h-4 w-4" />}
            {busy === 'write' ? `${writerLabel} is writing the shot… ${took}s`
              : busy === 'film' ? `${filmerLabel} is filming… ${took}s (a minute or two)`
              : busy === 'build' ? `${writerLabel} is building it… ${took}s (a minute or few)`
              : busy === 'record' ? `Recording… ${Math.floor(progress)} of ${seconds}s`
              : busy === 'upload' ? 'Saving…'
              : revising ? 'Change it' : mode === 'build' ? 'Build the video' : script ? 'Film it' : 'Make the video'}
          </button>
          {!working && (
            <p className="mt-2 text-center text-[12px] text-amber-100/45">
              About {usd(revising ? w?.[size] : estimate.total)}: {revising ? `${writerLabel} rewrites the code` : estimate.parts.join(' + ')}. Billed to {mode === 'build' || revising ? billedTo(writerProvider) : writer === 'none' || script || writerProvider === 'google' ? billedTo('google') : `${billedTo(writerProvider)} and ${billedTo('google')}`}.
            </p>
          )}
          {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        </section>

        <section className="mt-10 space-y-8">
          {videos.map((v) => (
            <article key={v.id}>
              <video src={v.url} controls playsInline preload="metadata" className={`rounded-xl border border-amber-200/10 bg-black ${v.aspect === '9:16' ? 'mx-auto max-h-[80dvh]' : 'w-full'}`} />
              <div className="mt-2 flex items-start gap-3">
                <p className="min-w-0 flex-1 text-sm text-amber-100/80">{v.idea}</p>
                <span className="mt-0.5 shrink-0 rounded-full bg-amber-200/10 px-2 py-0.5 text-[12px] text-amber-100/70" title="What making it cost">{v.costUsd != null ? usd(v.costUsd) : 'cost not tracked'}</span>
                <button onClick={() => again(v)} title={v.kind === 'build' ? 'Change it' : 'Change the shot and film it again'} className="rounded-full p-1.5 text-amber-100/50 hover:text-amber-100"><RotateCcw className="h-4 w-4" /></button>
                <button onClick={() => remove(v.id)} title="Delete" className="rounded-full p-1.5 text-amber-100/50 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
              </div>
              <details className="mt-1 text-[13px] text-amber-100/50">
                <summary className="cursor-pointer">
                  {v.kind === 'build'
                    ? <><Code2 className="mr-1 inline h-3.5 w-3.5" />Built as animation by {v.writer} · {v.seconds}s</>
                    : <>The shot{v.writer ? `, by ${v.writer}` : ''}{v.filmer ? ` · filmed by ${v.filmer}` : ''} · {v.seconds}s</>}
                </summary>
                {v.kind !== 'build' && <p className="mt-1 whitespace-pre-wrap leading-relaxed">{v.script}</p>}
              </details>
            </article>
          ))}
          {status === 'authenticated' && videos.length === 0 && !busy && <p className="text-center text-sm text-amber-100/40">Nothing on the screen yet.</p>}
        </section>
      </div>
    </main>
  )
}
