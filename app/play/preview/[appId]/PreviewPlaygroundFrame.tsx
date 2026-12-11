'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronLeft, ExternalLink, Loader2, MoreHorizontal, RefreshCw, Rocket, Settings2, SquareKanban, History, Trash2 } from 'lucide-react';
import { useAppStorage } from '@/lib/playground/useAppStorage';
import { ChangeAppPanel } from './ChangeAppPanel';

interface Props {
  srcDoc: string;
  /** Scopes this preview's saved data away from the published app's. */
  appId?: string;
  title: string;
  isPublished: boolean;
  /** Set when this is one release rather than the draft. */
  versionLabel?: string | null;
  /** Whether that release is the one customers are currently served. */
  versionIsLive?: boolean;
  /** They can edit it: offer to change it right here. */
  canEdit?: boolean;
  /** The public link serves something older than this draft (or nothing yet). */
  ahead?: boolean;
  /** The public link, when there is one. */
  publicHref?: string | null;
  /** The card the app hangs off, with the app open: pricing, publishing, versions. */
  cardHref?: string | null;
  /**
   * How this page is shown. `embed`: inside a host that already shows the title,
   * so the bar drops it. `back`: full screen inside a host (the Market), so the bar
   * carries the way back, and the host draws no bar of its own.
   */
  host?: 'embed' | 'back' | null;
  /** This page on its own, for "Open in a new tab". */
  selfHref?: string;
  /** Open with the edit drawer already up (arrived from an Edit button elsewhere). */
  startEditing?: boolean;
}

/**
 * Full-viewport owner preview.
 *
 * One quiet bar: the title (with a dot that says whether the public link has
 * this), Edit, and a ⋯ menu for everything else. The iframe gets the rest.
 */
export function PreviewPlaygroundFrame({
  srcDoc, title, isPublished, appId, versionLabel, versionIsLive, canEdit, ahead, publicHref, cardHref, host, selfHref, startEditing,
}: Props) {
  // Publishing from here: the draft you're looking at is the one you'd ship.
  const [pub, setPub] = useState<{ state: 'idle' | 'busy' | 'done' | 'error'; url?: string; error?: string }>({ state: 'idle' });
  const publish = async () => {
    if (!appId) return;
    setPub({ state: 'busy' });
    try {
      const res = await fetch(`/api/playground/apps/${appId}/release`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setPub({ state: 'error', error: data.error || 'Couldn’t publish' }); return; }
      const token = data.shareToken ?? data.release?.shareToken ?? data.app?.shareToken;
      setPub({ state: 'done', url: token ? `/play/${token}` : undefined });
    } catch {
      setPub({ state: 'error', error: 'Couldn’t publish' });
    }
  };
  // A draft's own bucket, separate from the published app's, so trying a save in
  // preview cannot overwrite what customers have stored.
  const { withSeed, frameRef } = useAppStorage(appId ? 'draft_' + appId : 'draft');
  // Remounting the iframe is the only reliable way to re-run a srcDoc document —
  // the app keeps no state outside it, so a key bump is a clean restart.
  const [runId, setRunId] = useState(0);

  // What the app crashed with, so "Fix the error" can send the real message
  const [crash, setCrash] = useState<{ message: string; stack?: string } | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data as { type?: string; message?: unknown; stack?: unknown } | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'kpg_error') setCrash({ message: String(d.message || 'Unknown error').slice(0, 500), stack: typeof d.stack === 'string' ? d.stack : undefined });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameRef]);
  // a restart or a new version starts clean
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset on a new run or new code
  useEffect(() => { setCrash(null); }, [runId, srcDoc]);

  const editable = Boolean(canEdit && appId && !versionLabel);
  const published = isPublished || pub.state === 'done';
  const current = pub.state === 'done' || !ahead;
  const liveHref = pub.url ?? publicHref ?? null;

  // Where this copy stands, in a few words: the dot by the title, and the top of the menu.
  const status: { dot: string; text: string } = versionLabel
    ? versionIsLive
      ? { dot: 'bg-emerald-500', text: `${versionLabel} · on the public link` }
      : { dot: 'bg-amber-500', text: `${versionLabel} · an older release` }
    : !published
      ? { dot: 'bg-neutral-400', text: 'Not published · only you can see it' }
      : current
        ? { dot: 'bg-emerald-500', text: 'Live · the public link has this' }
        : { dot: 'bg-amber-500', text: 'Changes not on the public link yet' };

  const back = () => window.parent.postMessage({ type: 'kanthink:close-app' }, window.location.origin);

  // Deleting asks twice in place (the row turns red and says so), never through a
  // browser dialog. Gone, it leaves: back to the host, or to the card it hung off.
  const [del, setDel] = useState<'idle' | 'confirm' | 'busy' | 'error'>('idle');
  const remove = async () => {
    if (!appId) return;
    if (del !== 'confirm') { setDel('confirm'); return; }
    setDel('busy');
    try {
      const res = await fetch(`/api/playground/apps/${appId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      if (host) window.parent.postMessage({ type: 'kanthink:close-app', deleted: appId }, window.location.origin);
      else window.location.href = cardHref ? cardHref.replace(/\?.*$/, '') : '/';
    } catch {
      setDel('error');
    }
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-white dark:bg-neutral-950">
      <div className="flex h-11 flex-shrink-0 items-center gap-1 border-b border-neutral-200 bg-white px-1.5 dark:border-neutral-800 dark:bg-neutral-950">
        {host === 'back' && (
          <button onClick={back} aria-label="Back" className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100">
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-1.5" title={status.text}>
          <span className={`h-2 w-2 flex-shrink-0 rounded-full ${status.dot}`} />
          {host !== 'embed' && (
            <span className="truncate text-[14px] font-semibold text-neutral-900 dark:text-neutral-100">{title}</span>
          )}
          {/* An old release under the app's own title would pass for the draft otherwise. */}
          {versionLabel && (
            <span className="flex-shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">{versionLabel}</span>
          )}
          {pub.state === 'done' && (
            <span className="flex flex-shrink-0 items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400"><Check className="h-3.5 w-3.5" /> Published</span>
          )}
        </div>

        {editable && <ChangeAppPanel appId={appId!} runtimeError={crash} startOpen={startEditing} />}

        <MoreMenu status={status.text} onClose={() => setDel((d) => (d === 'busy' ? d : 'idle'))}>
          {editable && !current && (
            <MenuRow
              icon={pub.state === 'busy' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
              onClick={() => void publish()}
              keepOpen={pub.state === 'busy'}
              tone="accent"
            >
              {pub.state === 'busy' ? 'Publishing…' : pub.state === 'error' ? `${pub.error ?? 'Couldn’t publish'}. Try again` : published ? 'Publish these changes' : 'Publish'}
            </MenuRow>
          )}
          {published && liveHref && !versionLabel && (
            <MenuRow icon={<ExternalLink className="h-4 w-4" />} href={liveHref} newTab>Open the public link</MenuRow>
          )}
          <MenuRow icon={<RefreshCw className="h-4 w-4" />} onClick={() => setRunId((n) => n + 1)}>Restart the app</MenuRow>
          {versionLabel && appId && (
            <MenuRow icon={<History className="h-4 w-4" />} href={`/play/preview/${appId}`}>Back to the newest</MenuRow>
          )}
          {cardHref && editable && (
            <MenuRow icon={<Settings2 className="h-4 w-4" />} href={`${cardHref}&pane=settings`} top>App settings</MenuRow>
          )}
          {cardHref && (
            <MenuRow icon={<SquareKanban className="h-4 w-4" />} href={cardHref} top>Open its card</MenuRow>
          )}
          {host && selfHref && (
            <MenuRow icon={<ArrowUpRight className="h-4 w-4" />} href={selfHref} newTab>Open in a new tab</MenuRow>
          )}
          {editable && (
            <>
              <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />
              <MenuRow
                icon={del === 'busy' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                onClick={() => void remove()}
                keepOpen={del !== 'confirm'}
                tone={del === 'confirm' ? 'danger-strong' : 'danger'}
              >
                {del === 'confirm' ? 'Tap again to delete for good' : del === 'busy' ? 'Deleting…' : del === 'error' ? 'Couldn’t delete. Try again' : 'Delete app'}
              </MenuRow>
            </>
          )}
        </MoreMenu>
      </div>
      <iframe
        ref={frameRef}
        key={runId}
        srcDoc={withSeed(srcDoc)}
        sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads"
        allow="autoplay; clipboard-write"
        className="flex-1 w-full border-0"
        title={title}
      />
    </div>
  );
}

/** The ⋯ button and what's behind it. Closes on a pick, a tap away, or Escape. */
function MoreMenu({ status, children, onClose }: { status: string; children: React.ReactNode; onClose?: () => void }) {
  const [open, setOpenRaw] = useState(false);
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => setOpenRaw((o) => {
    const v = typeof next === 'function' ? next(o) : next;
    if (!v) onClose?.();
    return v;
  });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="More"
        aria-expanded={open}
        className={`flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100 ${open ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100' : ''}`}
      >
        <MoreHorizontal className="h-5 w-5" />
      </button>
      {open && (
        <div
          role="menu"
          onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-keep-open]')) setOpen(false); }}
          className="absolute right-0 top-[calc(100%+6px)] z-40 w-64 overflow-hidden rounded-xl border border-neutral-200 bg-white py-1 shadow-xl dark:border-neutral-800 dark:bg-neutral-900"
        >
          <p className="px-3 pb-1.5 pt-2 text-[12px] text-neutral-500 dark:text-neutral-400">{status}</p>
          {children}
        </div>
      )}
    </div>
  );
}

function MenuRow({ icon, children, onClick, href, newTab, top, keepOpen, tone }: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  newTab?: boolean;
  /** Leave any frame this page is shown in (a card is a whole page, not an app). */
  top?: boolean;
  keepOpen?: boolean;
  tone?: 'accent' | 'danger' | 'danger-strong';
}) {
  const cls = `flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[14px] ${
    tone === 'accent' ? 'font-medium text-violet-700 hover:bg-neutral-100 dark:text-violet-300 dark:hover:bg-neutral-800'
      : tone === 'danger' ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
      : tone === 'danger-strong' ? 'bg-red-600 font-semibold text-white hover:bg-red-500'
      : 'text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800'
  }`;
  const iconEl = <span className={tone === 'accent' || tone?.startsWith('danger') ? '' : 'text-neutral-400'}>{icon}</span>;
  if (href) {
    return (
      <a role="menuitem" href={href} target={newTab ? '_blank' : top ? '_top' : undefined} rel={newTab ? 'noreferrer' : undefined} className={cls}>
        {iconEl}{children}
      </a>
    );
  }
  return (
    <button role="menuitem" onClick={onClick} data-keep-open={keepOpen ? '' : undefined} className={cls}>
      {iconEl}{children}
    </button>
  );
}
