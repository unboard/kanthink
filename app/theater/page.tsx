'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession, signIn } from 'next-auth/react'
import { ChevronLeft, Clapperboard, Loader2, Trash2, RotateCcw } from 'lucide-react'

/**
 * The Theater: say what the video is, a model of their choosing writes the shot (or nobody
 * does), and a Gemini Omni model of their choosing films it. Both picks are remembered.
 * The shot is shown before and after filming so it can be changed and filmed again.
 */

interface Choice { id: string; label: string; group?: string; ready: boolean }
interface Video { id: string; idea: string; script: string; writer: string | null; filmer?: string | null; url: string; seconds: number; aspect: string; createdAt: string | number }

const LENGTHS = [5, 10, 15]

export default function TheaterPage() {
  const { status } = useSession()
  const [videos, setVideos] = useState<Video[]>([])
  const [idea, setIdea] = useState('')
  const [seconds, setSeconds] = useState(10)
  const [aspect, setAspect] = useState<'16:9' | '9:16'>('16:9')
  const [script, setScript] = useState('')
  const [busy, setBusy] = useState<'write' | 'film' | null>(null)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(0)
  const [now, setNow] = useState(0)
  const [writers, setWriters] = useState<Choice[]>([])
  const [filmers, setFilmers] = useState<Choice[]>([])
  const [writer, setWriterRaw] = useState('')
  const [filmer, setFilmerRaw] = useState('')
  const setWriter = (v: string) => { setWriterRaw(v); localStorage.setItem('theater.writer', v) }
  const setFilmer = (v: string) => { setFilmerRaw(v); localStorage.setItem('theater.filmer', v) }
  const writerLabel = writer === 'none' ? '' : writers.find((w) => w.id === writer)?.label ?? 'the writer'
  const filmerLabel = filmers.find((f) => f.id === filmer)?.label ?? 'Omni'

  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/theater').then((r) => r.json()).then((d) => {
      setVideos(d.videos ?? [])
      setWriters(d.writers ?? [])
      setFilmers(d.filmers ?? [])
      const w = localStorage.getItem('theater.writer'), f = localStorage.getItem('theater.filmer')
      setWriterRaw(w && (w === 'none' || d.writers?.some((x: Choice) => x.id === w)) ? w : d.defaults?.writer ?? '')
      setFilmerRaw(f && d.filmers?.some((x: Choice) => x.id === f) ? f : d.defaults?.filmer ?? '')
    }).catch(() => {})
  }, [status])

  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [busy])

  async function call(step: 'write' | 'film', extra: Record<string, unknown>) {
    setBusy(step)
    setError('')
    setStarted(Date.now())
    setNow(Date.now())
    try {
      const r = await fetch('/api/theater', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step, idea, seconds, aspect, writer, filmer, ...extra }) })
      const d = await r.json().catch(() => ({ error: 'The Theater didn’t answer. Try again.' }))
      if (!r.ok) throw new Error(d.error ?? 'Something went wrong.')
      return d
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      return null
    } finally {
      setBusy(null)
    }
  }

  async function make() {
    let shot = script || (writer === 'none' ? idea : '')
    if (!shot) {
      const w = await call('write', {})
      if (!w) return
      shot = w.script
      setScript(shot)
    }
    const f = await call('film', { script: shot })
    if (f?.video) {
      setVideos((v) => [f.video, ...v])
      setScript('')
      setIdea('')
    }
  }

  async function rewrite() {
    const w = await call('write', {})
    if (w) setScript(w.script)
  }

  function again(v: Video) {
    setIdea(v.idea)
    setScript(v.script)
    setSeconds(v.seconds)
    setAspect(v.aspect === '9:16' ? '9:16' : '16:9')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function remove(id: string) {
    setVideos((v) => v.filter((x) => x.id !== id))
    await fetch(`/api/theater?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
  }

  const took = Math.max(0, Math.round((now - started) / 1000))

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

  return (
    <main className="min-h-dvh bg-[#140a0c] text-amber-50" style={{ backgroundImage: 'radial-gradient(ellipse at top, rgba(190,30,45,.28), transparent 60%)' }}>
      <div className="mx-auto max-w-2xl px-4 pb-24 pt-4">
        <Link href="/prototypes/kan/city" className="inline-flex items-center gap-1 text-sm text-amber-100/60 hover:text-amber-100"><ChevronLeft className="h-4 w-4" /> Kan City</Link>

        <header className="mt-6 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.35em] text-amber-300/80">Now showing</p>
          <h1 className="mt-1 font-serif text-5xl tracking-tight">The Theater</h1>
          <p className="mt-2 text-sm text-amber-100/60">{writerLabel ? `${writerLabel} writes the shot. ${filmerLabel} films it.` : `${filmerLabel} films your words as they are.`}</p>
        </header>

        <section className="mt-8 rounded-2xl border border-amber-200/15 bg-black/30 p-4">
          <textarea
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            rows={3}
            placeholder="What’s the video? A hype video for Kanthink City at sunrise…"
            className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-amber-50 placeholder:text-amber-100/35 focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {LENGTHS.map((s) => (
              <button key={s} onClick={() => setSeconds(s)} className={`rounded-full px-3 py-1 text-sm ${seconds === s ? 'bg-amber-300 font-semibold text-[#2a0f12]' : 'border border-amber-200/20 text-amber-100/80'}`}>{s}s</button>
            ))}
            <span className="mx-1 h-5 w-px bg-amber-200/15" />
            {(['16:9', '9:16'] as const).map((a) => (
              <button key={a} onClick={() => setAspect(a)} className={`rounded-full px-3 py-1 text-sm ${aspect === a ? 'bg-amber-300 font-semibold text-[#2a0f12]' : 'border border-amber-200/20 text-amber-100/80'}`}>{a === '16:9' ? 'Wide' : 'Tall'}</button>
            ))}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">
              Writes the shot
              <select value={writer} onChange={(e) => setWriter(e.target.value)} className="mt-1 block w-full rounded-lg border border-amber-200/15 bg-black/40 px-2.5 py-2 text-sm normal-case tracking-normal text-amber-50">
                <option value="none">Nobody: film my words</option>
                {[...new Set(writers.map((w) => w.group))].map((g) => (
                  <optgroup key={g} label={g}>
                    {writers.filter((w) => w.group === g).map((w) => <option key={w.id} value={w.id} disabled={!w.ready}>{w.label}{w.ready ? '' : ' (no key)'}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">
              Films it
              <select value={filmer} onChange={(e) => setFilmer(e.target.value)} className="mt-1 block w-full rounded-lg border border-amber-200/15 bg-black/40 px-2.5 py-2 text-sm normal-case tracking-normal text-amber-50">
                {filmers.map((f) => <option key={f.id} value={f.id} disabled={!f.ready}>{f.label}{f.ready ? '' : ' (no key)'}</option>)}
              </select>
            </label>
          </div>
          <p className="mt-1.5 text-[12px] text-amber-100/40">Only Google’s Omni models make video on your keys; any chat model can write the shot.</p>

          {script && (
            <div className="mt-4 border-t border-amber-200/10 pt-3">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">
                <span>The shot{writerLabel ? `, by ${writerLabel}` : ''}</span>
                <button onClick={rewrite} disabled={!!busy || !idea.trim() || writer === 'none'} className="normal-case tracking-normal text-amber-100/60 hover:text-amber-100 disabled:opacity-40">Write it again</button>
              </div>
              <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={6} className="mt-2 w-full resize-y rounded-lg bg-black/30 p-3 text-[14px] leading-relaxed text-amber-50/90 focus:outline-none" />
            </div>
          )}

          <button
            onClick={make}
            disabled={!!busy || (!idea.trim() && !script.trim())}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#be1e2d] py-3 text-[15px] font-semibold text-amber-50 shadow-lg shadow-red-900/40 hover:bg-[#d0283a] disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
            {busy === 'write' ? `${writerLabel} is writing the shot… ${took}s` : busy === 'film' ? `${filmerLabel} is filming… ${took}s (a minute or two)` : script ? 'Film it' : 'Make the video'}
          </button>
          {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        </section>

        <section className="mt-10 space-y-8">
          {videos.map((v) => (
            <article key={v.id}>
              <video src={v.url} controls playsInline preload="metadata" className={`rounded-xl border border-amber-200/10 bg-black ${v.aspect === '9:16' ? 'mx-auto max-h-[80dvh]' : 'w-full'}`} />
              <div className="mt-2 flex items-start gap-3">
                <p className="min-w-0 flex-1 text-sm text-amber-100/80">{v.idea}</p>
                <button onClick={() => again(v)} title="Change the shot and film it again" className="rounded-full p-1.5 text-amber-100/50 hover:text-amber-100"><RotateCcw className="h-4 w-4" /></button>
                <button onClick={() => remove(v.id)} title="Delete" className="rounded-full p-1.5 text-amber-100/50 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
              </div>
              <details className="mt-1 text-[13px] text-amber-100/50">
                <summary className="cursor-pointer">The shot{v.writer ? `, by ${v.writer}` : ''}{v.filmer ? ` · filmed by ${v.filmer}` : ''} · {v.seconds}s</summary>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed">{v.script}</p>
              </details>
            </article>
          ))}
          {status === 'authenticated' && videos.length === 0 && !busy && <p className="text-center text-sm text-amber-100/40">Nothing on the screen yet.</p>}
        </section>
      </div>
    </main>
  )
}
