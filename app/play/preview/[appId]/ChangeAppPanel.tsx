'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ArrowUp, Check, ChevronDown, ImagePlus, Loader2, Pencil, Undo2, Wrench, X } from 'lucide-react';
import { ChatMessage } from '@/components/board/ChatMessage';
import { ModelPicker } from '@/components/playground/ModelPicker';
import { DEFAULT_PLAYGROUND_MODEL_ID, getPlaygroundModel } from '@/lib/playground/models';
import { formatElapsed } from '@/components/kan/KanTrace';
import type { BuildProgress, BuildStep } from '@/lib/playground/buildProgress';
import type { CardMessage, PlaygroundApp } from '@/lib/types';

/**
 * Change the app from the app itself, in a drawer over it.
 *
 * It's the app's own thread, but nothing here is a note to yourself: everything you
 * send is a change for Kan to make. While it works, the trace shows each step with
 * what Kan concluded under it (its read on the ask, then what it actually changed),
 * so you can see it working the problem out rather than a single "Updating…".
 * The model it builds with is one tap away at the top.
 */
export function ChangeAppPanel({ appId, runtimeError, startOpen }: {
  appId: string;
  /** what the running app just crashed with, if it did: one tap sends it to be fixed */
  runtimeError?: { message: string; stack?: string } | null;
  startOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(startOpen));
  const [app, setApp] = useState<PlaygroundApp | null>(null);
  const [text, setText] = useState('');
  const [images, setImages] = useState<{ id: string; preview: string; url?: string; error?: boolean }[]>([]);
  const [working, setWorking] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [trace, setTrace] = useState<BuildProgress | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const watching = useRef(false);
  const [keyboard, setKeyboard] = useState(0);

  // A phone keyboard covers the bottom of the screen without resizing it, so the
  // drawer lifts by its height to keep the composer above it.
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!open || !vv) return;
    const measure = () => {
      const offset = window.innerHeight - vv.height - vv.offsetTop;
      setKeyboard(offset > 50 ? offset : 0);
    };
    measure();
    vv.addEventListener('resize', measure);
    vv.addEventListener('scroll', measure);
    return () => {
      vv.removeEventListener('resize', measure);
      vv.removeEventListener('scroll', measure);
    };
  }, [open]);

  // The model a change will use: the one chosen for this app, else the one that
  // built it last (the server keeps it there), else Auto for an app never built.
  const modelId = app?.modelId || app?.lastModelId || DEFAULT_PLAYGROUND_MODEL_ID;
  const model = getPlaygroundModel(modelId);
  const keptFromLastBuild = Boolean(app && !app.modelId && app.lastModelId);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/playground/apps/${appId}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.app) setApp(data.app);
      return data?.app as (PlaygroundApp & { buildProgress?: BuildProgress | null }) | undefined;
    } catch {
      return undefined;
    }
  }, [appId]);

  // Opening the drawer reads the thread, and picks up a build that's already running
  // (started from the phone, or before a reload) so its trace shows here too.
  useEffect(() => {
    if (!open) return;
    void load().then((a) => {
      const p = a?.buildProgress;
      if (p && !p.finishedAt && Date.now() - p.startedAt < 15 * 60_000 && !watching.current) {
        setTrace(p);
        void follow(a.generationCount ?? 0, p.startedAt, false);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, load]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: 'end' });
  }, [open, app?.messages?.length, trace?.steps.length, pending, working]);

  const attach = (files: FileList | File[] | null) => {
    for (const file of Array.from(files ?? []).filter((f) => f.type.startsWith('image/')).slice(0, 6)) {
      const id = Math.random().toString(36).slice(2);
      setImages((a) => [...a, { id, preview: URL.createObjectURL(file) }].slice(-6));
      const form = new FormData();
      form.append('file', file);
      void fetch('/api/upload-image', { method: 'POST', body: form })
        .then((r) => r.json())
        .then((d: { url?: string }) => setImages((a) => a.map((x) => (x.id === id ? { ...x, url: d.url, error: !d.url } : x))))
        .catch(() => setImages((a) => a.map((x) => (x.id === id ? { ...x, error: true } : x))));
    }
  };

  const uploading = images.some((i) => !i.url && !i.error);

  /** Watch a build to its end, then bring the thread and the running app up to date. */
  const follow = async (since: number, startedAt: number, fix: boolean) => {
    watching.current = true;
    setWorking(true);
    try {
      const outcome = await watchBuild(appId, since, startedAt, setTrace);
      if (outcome.error) throw new Error(outcome.error);
      if (outcome.note) {
        // Kan asked something instead of building. It's in the thread; answer it there.
        setNote({ tone: 'error', text: 'Kan has a question before it changes anything.' });
        return;
      }
      setCanUndo(true);
      setNote({ tone: 'ok', text: fix ? 'Fixed. The app restarted with the fix.' : 'Done. The app restarted with the change.' });
      router.refresh();
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong' });
    } finally {
      watching.current = false;
      setWorking(false);
      setPending(null);
      await load();
    }
  };

  /**
   * Start the change, then watch the app until it ends. The request only starts the
   * build; each poll is a short fresh request, so a locked phone costs a tick, not
   * the build, and how it ended is read from the app itself.
   */
  const submit = async (fix = false) => {
    const prompt = fix ? 'Fix the runtime error the app just crashed with. Change only what that needs; keep everything else as it is.' : text.trim();
    if (!prompt || working || (!fix && uploading)) return;
    const lastError = runtimeError ? `${runtimeError.message}${runtimeError.stack ? `\n${runtimeError.stack.slice(0, 1500)}` : ''}` : undefined;
    setOpen(true);
    setWorking(true);
    setNote(null);
    setTrace(null);
    setPending(fix ? 'Fix the error the app just crashed with.' : prompt);
    const imageUrls = fix ? [] : images.map((i) => i.url).filter((u): u is string => Boolean(u));
    if (!fix) {
      setText('');
      setImages([]);
    }
    try {
      const res = await fetch('/api/playground/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId, prompt, lastError, modelId: app?.modelId || undefined, imageUrls: imageUrls.length ? imageUrls : undefined, background: true }),
      });
      const started = await res.json().catch(() => ({}));
      if (!res.ok || started.error) throw new Error(started.error || `The change didn't start (${res.status}). Try again.`);
      await follow(started.since ?? 0, started.startedAt ?? Date.now(), fix);
    } catch (err) {
      if (!fix && prompt) setText((t) => t || prompt);
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong' });
      setWorking(false);
      setPending(null);
    }
  };

  const undo = async () => {
    setWorking(true);
    try {
      const res = await fetch(`/api/playground/apps/${appId}/undo`, { method: 'POST' });
      if (!res.ok) throw new Error('Couldn’t undo');
      setCanUndo(false);
      setNote({ tone: 'ok', text: 'Put back how it was.' });
      router.refresh();
      await load();
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Couldn’t undo' });
    } finally {
      setWorking(false);
    }
  };

  const setModel = async (id: string) => {
    setShowModels(false);
    if (app) setApp({ ...app, modelId: id });
    try {
      await fetch(`/api/playground/apps/${appId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: id }),
      });
    } catch {
      // It's still sent with the next change, which is what matters.
    }
  };

  const messages: CardMessage[] = app?.messages ?? [];

  return (
    <>
      {runtimeError && !working && (
        <button
          onClick={() => void submit(true)}
          title={runtimeError.message}
          className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-2.5 text-[13px] font-semibold text-white hover:bg-red-500"
        >
          <Wrench className="h-4 w-4" />
          Fix
        </button>
      )}
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-[13px] font-semibold text-white hover:bg-violet-500"
      >
        {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
        {working ? 'Editing…' : 'Edit'}
      </button>

      {/* Portaled to the body: the toolbar this button sits in has a backdrop blur,
          which would make `fixed` resolve against the toolbar and squash the
          drawer into it, over the running app. */}
      {open && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-x-0 top-0 z-[60] flex justify-end" style={{ bottom: keyboard }}>
          <button aria-label="Close" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/25 backdrop-blur-[1px] cursor-default" />
          <aside
            className="relative flex h-full w-full max-w-[440px] flex-col border-l border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl"
            onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
            onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } }}
          >
            {/* Header: what this is, and which model does the work. */}
            <header className="flex-shrink-0 border-b border-neutral-100 dark:border-neutral-800 px-4 pt-3 pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">Edit this app</div>
                  <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">Say what should be different, and Kan changes it.</div>
                </div>
                <button onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <button
                onClick={() => setShowModels((v) => !v)}
                aria-expanded={showModels}
                className="mt-2 flex items-center gap-1.5 rounded-full border border-neutral-200 dark:border-neutral-700 px-2.5 py-1 text-[11px] text-neutral-600 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-neutral-600"
              >
                <span className="text-neutral-400">Model</span>
                <span className="font-medium text-neutral-800 dark:text-neutral-100">{model.label}</span>
                {keptFromLastBuild && <span className="text-neutral-400">· same as last build</span>}
                <ChevronDown className={`h-3 w-3 transition-transform ${showModels ? 'rotate-180' : ''}`} />
              </button>
              {showModels && (
                <div className="mt-2">
                  <ModelPicker modelId={modelId} onSetModel={(id) => void setModel(id)} />
                </div>
              )}
            </header>

            {/* The thread, then the change in flight with Kan's working under it. */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              {!app ? (
                <div className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the thread</div>
              ) : messages.length === 0 && !pending ? (
                <p className="py-10 text-center text-sm text-neutral-400">Nothing asked yet. What should be different?</p>
              ) : null}
              <div className="space-y-3">
                {messages.map((m) => (
                  <ChatMessage key={m.id} message={m} cardId={app?.cardId ?? undefined} />
                ))}
                {pending && (
                  <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-neutral-100 dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-800 dark:text-neutral-100">
                    {pending}
                  </div>
                )}
              </div>

              {(working || trace) && <BuildTrace progress={trace} modelLabel={model.label} working={working} />}

              {note && !working && (
                <p className={`mt-3 text-xs ${note.tone === 'error' ? 'text-rose-500 dark:text-rose-400' : 'text-neutral-500 dark:text-neutral-400'}`}>
                  {note.tone === 'ok' && <Check className="mr-1 inline h-3.5 w-3.5 -mt-0.5" />}
                  {note.text}
                </p>
              )}
              {(canUndo || Boolean(app?.previousBuild)) && !working && (
                <button onClick={() => void undo()} className="mt-2 flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800">
                  <Undo2 className="h-3.5 w-3.5" /> Undo that change
                </button>
              )}
              <div ref={endRef} />
            </div>

            {/* Composer. Everything sent here is a change, never a note. */}
            <div className="flex-shrink-0 border-t border-neutral-100 dark:border-neutral-800 p-3">
              {images.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {images.map((i) => (
                    <div key={i.id} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={i.preview} alt="" className={`h-14 w-14 rounded-lg object-cover ring-1 ${i.error ? 'ring-rose-400' : 'ring-black/10 dark:ring-white/10'} ${i.url ? '' : 'opacity-50'}`} />
                      {!i.url && !i.error && <Loader2 className="absolute inset-0 m-auto h-4 w-4 animate-spin text-white" />}
                      <button onClick={() => setImages((a) => a.filter((x) => x.id !== i.id))} aria-label="Remove image" className="absolute -right-1.5 -top-1.5 rounded-full bg-neutral-800 p-0.5 text-neutral-200"><X className="h-3 w-3" /></button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2 rounded-2xl bg-neutral-100 dark:bg-neutral-800/80 p-1.5 focus-within:ring-2 focus-within:ring-violet-400/40">
                <button onClick={() => fileRef.current?.click()} aria-label="Attach an image" title="Attach an image" className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-200 dark:text-neutral-400 dark:hover:bg-neutral-700"><ImagePlus className="h-[18px] w-[18px]" /></button>
                <textarea
                  autoFocus
                  value={text}
                  disabled={working}
                  onChange={(e) => setText(e.target.value)}
                  onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.some((x) => x.type.startsWith('image/'))) { e.preventDefault(); attach(f); } }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
                  rows={2}
                  placeholder={working ? 'Kan is on it…' : 'What should be different? Paste a screenshot to show it.'}
                  className="max-h-40 min-h-[2.5rem] flex-1 resize-none bg-transparent px-1 py-1.5 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none disabled:opacity-60"
                />
                <button
                  onClick={() => void submit()}
                  disabled={!text.trim() || working || uploading}
                  aria-label="Make the change"
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-30"
                >
                  {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                </button>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
            </div>
          </aside>
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * The build as it happens: each step, and under it what Kan concluded while on it.
 * Calm colors on purpose; nothing here is an alarm except a step that failed.
 */
function BuildTrace({ progress, modelLabel, working }: { progress: BuildProgress | null; modelLabel: string; working: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [working]);

  // Once it's over nothing is still running, whatever the last tick caught.
  const steps: BuildStep[] = progress?.steps?.length
    ? progress.steps.map((s) => (!working && s.status === 'running' ? { ...s, status: progress.error ? 'error' as const : 'done' as const } : s))
    : [{ label: `Starting with ${modelLabel}`, status: 'running', at: now }];

  return (
    <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/30 px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
        <span>{working ? 'Kan is working' : 'How Kan did it'}</span>
        {progress?.startedAt && <span className="tabular-nums normal-case tracking-normal font-normal">{formatElapsed((progress.finishedAt ?? now) - progress.startedAt)}</span>}
      </div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={`${i}-${s.label}`} className="flex gap-2">
            <span className="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center">
              {s.status === 'running' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-500 dark:text-violet-400" />
              ) : s.status === 'error' ? (
                <X className="h-3.5 w-3.5 text-rose-500" />
              ) : (
                <Check className="h-3.5 w-3.5 text-neutral-400" />
              )}
            </span>
            <div className="min-w-0">
              <div className={`text-[13px] ${s.status === 'running' ? 'text-neutral-800 dark:text-neutral-100' : s.status === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-neutral-500 dark:text-neutral-400'}`}>
                {s.label}
              </div>
              {s.detail && (
                <p className="mt-0.5 text-[12px] leading-snug italic text-neutral-500 dark:text-neutral-400">{s.detail}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {progress?.error && <p className="mt-2 text-[12px] text-rose-600 dark:text-rose-400">{progress.error}</p>}
      {progress?.note && <p className="mt-2 text-[12px] text-neutral-600 dark:text-neutral-300">{progress.note}</p>}
    </div>
  );
}

/**
 * Poll the app until the build started at `startedAt` ends, handing each tick's
 * progress to `onProgress`. Never gives up on a network error (that's the phone
 * being a phone); gives up only past the longest a build can run.
 */
async function watchBuild(
  appId: string,
  since: number,
  startedAt: number,
  onProgress: (p: BuildProgress | null) => void,
): Promise<{ error?: string; note?: string }> {
  const giveUpAt = Date.now() + 15 * 60_000;
  while (Date.now() < giveUpAt) {
    await nextTick();
    try {
      const res = await fetch(`/api/playground/status/${appId}?since=${since}`, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      if (data.app && data.generationCount > since) {
        const p = (data.app.buildProgress ?? null) as BuildProgress | null;
        if (p) onProgress(p);
        return {};
      }
      const p = data.progress as BuildProgress | null;
      // Only this build's ending counts; the route marks the start before answering.
      if (p && (p.startedAt ?? 0) >= startedAt - 60_000) {
        onProgress(p);
        if (p.finishedAt) return p.error ? { error: p.error } : p.note ? { note: p.note } : {};
      }
    } catch {
      // Offline for a moment: the build carries on without us. Try again.
    }
  }
  return { error: 'This is taking far longer than a build can run. Reload the page to see where it got to.' };
}

/** Two seconds, or sooner when the page comes back into view. */
function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVis); resolve(); };
    const onVis = () => { if (document.visibilityState === 'visible') done(); };
    const t = setTimeout(done, 2000);
    document.addEventListener('visibilitychange', onVis);
  });
}
