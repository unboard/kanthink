'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, Eye, Rocket, Check, ExternalLink } from 'lucide-react';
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
}

/**
 * Full-viewport owner preview.
 *
 * Deliberately thinner chrome than the public frame: no "Made with Kanthink"
 * footer (you know), just a title, a reload, and a note when the playground isn't
 * published yet. The iframe gets everything else.
 */
export function PreviewPlaygroundFrame({
  srcDoc, title, isPublished, appId, versionLabel, versionIsLive, canEdit, ahead,
}: Props) {
  // Publishing from here: the draft you're looking at is the one you'd ship, so the
  // button sits next to it instead of somewhere else in the app.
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

  return (
    <div className="fixed inset-0 flex flex-col bg-white dark:bg-neutral-950">
      <div className="flex-shrink-0 flex items-center justify-between gap-3 px-3 py-1.5 border-b border-neutral-200 dark:border-neutral-800 bg-white/90 dark:bg-neutral-950/90 backdrop-blur">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-3.5 h-3.5 text-violet-500 flex-shrink-0" />
          <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
            {title}
          </span>
          {/* Which copy this is. An old release running under the app's own title
              is indistinguishable from the draft otherwise, and the whole reason to
              open one is to compare it against what you have now. */}
          {versionLabel ? (
            <span className={`flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium ${
              versionIsLive
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}>
              {versionLabel}{versionIsLive ? ' — live' : ''}
            </span>
          ) : !isPublished ? (
            <span className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400">
              Preview — not published
            </span>
          ) : (
            <span className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-500/15 text-violet-600 dark:text-violet-400">
              {ahead ? 'Newest — not on the public link yet' : 'Newest — same as the public link'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
        {canEdit && appId && !versionLabel && ahead && pub.state !== 'done' && (
          <button
            onClick={publish}
            disabled={pub.state === 'busy'}
            title={pub.error || (isPublished ? 'Put this version on the public link' : 'Publish this app')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-60 transition-colors"
          >
            <Rocket className="w-3.5 h-3.5" />
            {pub.state === 'busy' ? 'Publishing…' : pub.state === 'error' ? 'Try again' : isPublished ? 'Publish this version' : 'Publish'}
          </button>
        )}
        {pub.state === 'done' && (
          pub.url ? (
            <a href={pub.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10">
              <Check className="w-3.5 h-3.5" /> Live <ExternalLink className="w-3 h-3" />
            </a>
          ) : (
            <span className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"><Check className="w-3.5 h-3.5" /> Live</span>
          )
        )}
        {canEdit && appId && !versionLabel && <ChangeAppPanel appId={appId} runtimeError={crash} />}
        <button
          onClick={() => setRunId((n) => n + 1)}
          title="Restart the app"
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Restart
        </button>
        </div>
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
