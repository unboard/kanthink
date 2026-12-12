'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight, BookOpen, Car, ChevronRight, Power, Tv, ChevronDown, CircleDollarSign, Footprints, Gamepad2, LogOut, MessageCircle, Move as MoveIcon, Paintbrush, Sparkles, UserPlus, ChevronLeft, DoorOpen, Inbox, LayoutGrid, Loader2, Map as MapIcon, Maximize2, Menu, Moon, Package, Pencil, Plane, Play, Plus, Scooter,
  RotateCcw, RotateCw, Sun, Sunrise, Sunset, Users, X, ZoomIn, ZoomOut, Droplets, Sprout as SproutIcon, Shovel, Building2, Gift,
} from 'lucide-react';
import { KanthinkIcon } from '@/components/icons/KanthinkIcon';
import { Stick } from '@/components/kan/city/Stick';
import { tsParticles } from '@tsparticles/engine';
import { FreewayView } from '@/components/kan/freeway/FreewayView';
import { ZooView } from '@/components/kan/zoo/ZooView';
import { CityEngine, SKY_CSS, skyFor, type Near, type Sky, type ViewMode } from '@/components/kan/city/engine';
import { GAMES } from '@/components/kan/city/games';
import { CityChat, type ChatStep, type CityChatHandle } from '@/components/kan/city/CityChat';
import type { EmailDraft } from '@/lib/kan/agent/events';
import { ChannelSheet } from '@/components/kan/city/ChannelSheet';
import { Census } from '@/components/kan/city/Census';
import { PlayerSheet, Portrait, usePlayers } from '@/components/kan/city/PlayerSheet';
import { onPlayers, playing as whoIsPlaying } from '@/lib/kan/players';
import { ShroomBot } from '@/components/kan/city/ShroomBot';
import { BotChat, type BotWork, type OpenApp } from '@/components/kan/city/BotChat';
import { MadePanel, useMade } from '@/components/kan/city/MadePanel';
import { Redecorate } from '@/components/kan/city/Redecorate';
import type { InsideNear, InsidePet, InsidePick } from '@/components/kan/city/inside';
import { PET_CSS, PetSheet } from '@/components/kan/city/PetSheet';
import type { ChannelBoard } from '@/lib/kan/city/channel';
import type { InteriorStyle } from '@/lib/kan/city/interior';
import { hash } from '@/lib/kan/city/layout';
import type { CityData, CityPlot, Pick } from '@/components/kan/city/types';

/**
 * Kan City: the way in. Your channels are buildings, folders are neighborhoods,
 * each channel's bot is a little mushroom who lives there, and Town Hall is where
 * anything that needs you waits. You run it by talking: the box at the bottom is
 * Kan, with the city's tools, and whatever Kan does lights up where it happened.
 *
 * There's no navigation on purpose. Tap a building to see its board right here,
 * tap Town Hall to answer what's waiting, or just ask. The city grows as you add
 * things: new context piles up as parcels at Town Hall, Kan proposes buildings on
 * free lots, and a channel you make rises out of the ground.
 *
 * Neighborhoods are fences as well as folders: bots help each other inside one,
 * and never reach into another.
 */

interface Approval {
  id: string;
  channelId: string;
  channelName: string;
  status: 'pending' | 'approved' | 'rejected' | 'done' | 'failed';
  /** build_app costs money; use_app runs an app it already has, on something new. */
  kind: 'build_app' | 'use_app';
  input: string | null;
  app: { id: string; title: string; href: string } | null;
  /** Proposed after you asked for a tool: it already is one. */
  isTool?: boolean;
  title: string;
  purpose: string | null;
  modelId: string | null;
  likelyMillicents: number | null;
  maxMillicents: number | null;
  models: { id: string; label: string; when: string; likelyUsd: number; maxUsd: number }[];
}

type Side = 'citizens' | 'feed' | null;

const SKIES: { sky: Sky; label: string; Icon: typeof Sun }[] = [
  { sky: 'dawn', label: 'Dawn', Icon: Sunrise },
  { sky: 'day', label: 'Day', Icon: Sun },
  { sky: 'dusk', label: 'Dusk', Icon: Sunset },
  { sky: 'night', label: 'Night', Icon: Moon },
];

const STATUS: Record<CityPlot['bot']['status'], { label: string; pill: string }> = {
  working: { label: 'Working', pill: 'text-emerald-300 bg-emerald-500/10' },
  needs: { label: 'Needs you', pill: 'text-amber-200 bg-amber-500/15 ring-1 ring-amber-400/50' },
  idle: { label: 'Idle', pill: 'text-neutral-300 bg-white/5' },
  paused: { label: 'Out of budget', pill: 'text-rose-200 bg-rose-500/10' },
  off: { label: 'Off duty', pill: 'text-neutral-500 bg-white/5' },
};

const FEED_DOT: Record<string, string> = {
  bot: 'bg-emerald-400', shroom: 'bg-pink-400', app: 'bg-sky-400', you: 'bg-violet-400', kan: 'bg-violet-300', ask: 'bg-amber-400', in: 'bg-orange-300',
};

const ARRIVAL_KIND: Record<string, string> = { share: 'Shared', chat: 'Asked Kan', voice: 'Told Kan', note: 'Noted', browsing: 'Browsing', read: 'Read' };

/**
 * ?preview: pretend some bots are on, so you can see the city busy before you've
 * switched any on. Only the picture changes; nothing is sent anywhere.
 */
function withPretendBots(d: CityData, tick: number): CityData {
  const doing = ['Reading the newest cards', 'Checking what changed overnight', 'Drafting a card', 'Researching prices', 'Tidying the board', 'Writing up what it found'];
  const live = [...d.plots].filter((p) => p.attention !== 'muted').sort((a, b) => b.cards - a.cards).slice(0, 8);
  const plots = d.plots.map((p) => {
    const i = live.findIndex((x) => x.channelId === p.channelId);
    if (i < 0) return p;
    const phase = (i + tick) % 8;
    const status = i === 1 ? 'needs' as const : phase < 3 ? 'working' as const : 'idle' as const;
    return {
      ...p,
      bot: { ...p.bot, on: true, status, doing: status === 'working' ? doing[(i + tick) % doing.length] : null, lastSummary: status === 'idle' ? 'Checked in. Nothing new needed doing.' : p.bot.lastSummary },
      waiting: status === 'needs' ? [{ id: 'preview', title: `${p.name.split(' ')[0]} practice app`, kind: 'build_app' as const }] : [],
    };
  });
  return { ...d, plots, townHall: { ...d.townHall, approvals: [] } };
}

function ago(ms: number | null | undefined) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** When a bot runs next: a time today, else a weekday. */
function nextAt(ms: number) { const now = Date.now(); return ms - now < 86_400_000 ? clock(Math.max(ms, now)) : day(ms); }
const day = (ms: number) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short' });
const usd = (millicents: number | null | undefined) => `$${((millicents ?? 0) / 100_000).toFixed(2)}`;
const channelOfHref = (href?: string) => href?.match(/^\/channel\/([^/?#]+)/)?.[1] ?? null;

function minutes(m: number) {
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : `${m}m`;
}

/** A touch device, where drive and fly get a joystick. */
function useCoarse() {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(pointer: coarse)');
    const on = () => setCoarse(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return coarse;
}

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export default function CityPage() {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const engine = useRef<CityEngine | null>(null);
  const chat = useRef<CityChatHandle>(null);
  const wide = useWide();
  const [data, setData] = useState<CityData | null>(null);
  const [state, setState] = useState<'loading' | 'signedOut' | 'empty' | 'ready' | 'error'>('loading');
  const [pick, setPick] = useState<Pick | null>(null);
  const made = useMade();
  /** On the Kanwatch Freeway: its own scene, while the city waits. */
  const [freeway, setFreeway] = useState(false);
  /** At the zoo: its own scene too. */
  const [zoo, setZoo] = useState(false);
  const [board, setBoard] = useState<string | null>(null);
  const [side, setSide] = useState<Side>(null);
  const [menu, setMenu] = useState(false);
  const [census, setCensus] = useState(false);
  // Who's playing: Kan the mushroom, or one of the girls as herself.
  const [who, setWho] = useState(false);
  const me = whoIsPlaying(usePlayers());
  useEffect(() => onPlayers(() => engine.current?.restyleYou()), []);
  const [sky, setSky] = useState<Sky>(() => skyFor(new Date().getHours()));
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [tick, setTick] = useState(0);
  const [chatH, setChatH] = useState(72);
  /** Gathering plots into a new neighborhood. */
  const [gather, setGather] = useState<{ name: string; ids: string[] } | null>(null);
  /** Map from above, or first person: driving the streets or flying over them. */
  const [mode, setMode] = useState<ViewMode>('map');
  const [near, setNear] = useState<Near | null>(null);
  /** An app opened full screen, right in the city. */
  const [viewing, setViewing] = useState<{ title: string; href: string; id?: string } | null>(null);
  /** A plot you're moving: the next lot you tap is where it goes. */
  const [moving, setMoving] = useState<string | null>(null);
  /** An app playing in the drawer, with the city still beside it. */
  const [playing, setPlaying] = useState<string | null>(null);
  /** When the app was opened on a subject, the link that carries it. */
  const [playHref, setPlayHref] = useState<string | null>(null);
  /** A bot you sent to work from its chat, working where you can watch. */
  const [watch, setWatch] = useState<(BotWork & { channelId: string; runId: string }) | null>(null);
  /** Bumped when the bot you're talking to has something new to say in its chat. */
  const [chatBump, setChatBump] = useState(0);
  /** A build you approved from a bot's chat, building while you watch. */
  const [building, setBuilding] = useState<{ channelId: string; id: string } | null>(null);
  /** The Today pill, open under where it was tapped. */
  const [today, setToday] = useState<{ x: number; y: number } | null>(null);
  /** The building you're inside, with its board. */
  const [inside, setInside] = useState<{ id: string; board: ChannelBoard } | null>(null);
  const [entering, setEntering] = useState<string | null>(null);
  const [inNear, setInNear] = useState<InsideNear | null>(null);
  const [inRoom, setInRoom] = useState<{ name: string; count: number | null; kind: string } | null>(null);
  const [inPanel, setInPanel] = useState<'redecorate' | 'invite' | null>(null);
  const [insidePets, setInsidePets] = useState<InsidePet[]>([]);
  const [petOpen, setPetOpen] = useState<number | null>(null);
  const [decorating, setDecorating] = useState(false);
  /** A card to open the board at, when you tapped it on a wall inside. */
  const [boardCard, setBoardCard] = useState<string | null>(null);
  // A card's thread is open in the sheet: it gets more room and its own composer.
  const [threadOpen, setThreadOpen] = useState(false);
  /** The TV inside: which shared video is on, and whether it's playing. */
  const [tv, setTv] = useState<{ i: number; on: boolean }>({ i: 0, on: false });
  /** The resident watching along, per video. */
  const [watching, setWatching] = useState<Record<string, 'watching' | 'done' | 'error'>>({});
  const coarse = useCoarse();

  useEffect(() => { setPreview(new URLSearchParams(window.location.search).has('preview')); }, []);
  // The site's floating spores are hidden behind the city but keep drawing every
  // frame; on a laptop's integrated graphics that halves the city's frame rate.
  useEffect(() => {
    let paused: { pause(): void; play(): void }[] = [];
    const t = setTimeout(() => {
      paused = tsParticles.dom().filter((c) => !c.destroyed);
      for (const c of paused) c.pause();
    }, 400);
    return () => { clearTimeout(t); for (const c of paused) c.play(); };
  }, []);
  useEffect(() => {
    if (!preview) return;
    const t = setInterval(() => setTick((n) => n + 1), 12000);
    return () => clearInterval(t);
  }, [preview]);
  // On a wide screen the citizens list is out by default.
  useEffect(() => { if (wide) setSide((s) => s ?? 'citizens'); }, [wide]);

  const load = useCallback(async () => {
    const r = await fetch('/api/prototypes/kan/city').catch(() => null);
    if (!r) return;
    if (r.status === 401) { setState('signedOut'); return; }
    if (!r.ok) { setState((s) => (s === 'ready' ? s : 'error')); return; }
    const d = await r.json();
    if (d.empty) { setState('empty'); return; }
    setData(d);
    setState('ready');
  }, []);
  const loadApprovals = useCallback(async () => {
    const r = await fetch('/api/prototypes/kan/bots/approvals').catch(() => null);
    if (r?.ok) setApprovals(((await r.json()).approvals ?? []).filter((a: Approval) => a.status === 'pending'));
  }, []);
  useEffect(() => { void load(); void loadApprovals(); }, [load, loadApprovals]);

  const lively = Boolean(data?.plots.some((p) => p.bot.status === 'working' || p.building) || data?.townHall.passRunning);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void load(); }, lively ? 3000 : 8000);
    return () => clearInterval(t);
  }, [lively, load]);
  // Soon after Kan changes something, look again, so the city shows it.
  const refreshSoon = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadSoon = useCallback(() => {
    if (refreshSoon.current) clearTimeout(refreshSoon.current);
    refreshSoon.current = setTimeout(() => { void load(); void loadApprovals(); }, 600);
  }, [load, loadApprovals]);
  // A draft carries its own bar, with the way back (and Delete) on it: it says so from inside.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as { type?: string; deleted?: string } | null;
      if (d?.type !== 'kanthink:close-app') return;
      setViewing(null);
      if (d.deleted) { setPlaying(null); setPlayHref(null); setPick(null); reloadSoon(); }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [reloadSoon]);

  // A lot tapped while moving a plot.
  const onCellRef = useRef<(c: { cx: number; cz: number }) => void>(() => {});
  onCellRef.current = (c) => {
    const id = moving;
    if (!id) return;
    setMoving(null);
    void (async () => {
      const res = await fetch('/api/prototypes/kan/city/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channelId: id, to: c }) });
      const j = await res.json().catch(() => ({}));
      const name = plotOf.get(id)?.name ?? 'It';
      if (!res.ok) { engine.current?.kanSay(j.error ?? 'Couldn’t move it there.', 'Kan', 5000); return; }
      engine.current?.kanSay(j.swappedWith ? `${name} and ${j.swappedWith} swapped lots.` : `${name} moved.`, 'Kan', 4000);
      reloadSoon();
    })();
  };
  useEffect(() => { engine.current?.setPlacing(moving); }, [moving, state]);
  useEffect(() => {
    if (!moving) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoving(null); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [moving]);

  // ---------- Inside a building ----------

  const appsOf = useCallback((id: string) => (data?.apps ?? []).filter((a) => a.channelId === id).map((a) => ({ id: a.id, title: a.title, thumbnail: a.thumbnail })), [data]);
  const fetchBoard = async (id: string): Promise<ChannelBoard | null> => {
    const r = await fetch(`/api/prototypes/kan/city/channel/${id}`).catch(() => null);
    return r?.ok ? r.json() : null;
  };
  const enterBuilding = async (id: string) => {
    const p = plotOf.get(id);
    if (!p || !data || entering) return;
    setEntering(id);
    setPick(null); setBoard(null); setPlaying(null); setMoving(null);
    const b = await fetchBoard(id);
    if (!b) { setEntering(null); setNote('The door’s stuck. Try again in a moment.'); return; }
    try {
      engine.current?.enter({ channelId: id, name: p.name, resident: p.resident.name, theme: p.style.theme ?? null, walls: p.style.walls ?? null, style: p.interior, onDuty: p.bot.status !== 'off' }, b, appsOf(id), data.boss);
    } catch (err) {
      console.error('[city] enter', err);
      engine.current?.leave();
      setEntering(null);
      setNote('Couldn’t get inside that one. Try again in a moment.');
      return;
    }
    setInside({ id, board: b });
    setInRoom(null);
    setInPanel(null);
    setTv({ i: 0, on: false });
    // A moment for the first frame to draw before the door swings open.
    setTimeout(() => setEntering(null), 250);
  };
  const leaveBuilding = useCallback(() => {
    engine.current?.leave();
    setInside(null); setInNear(null); setInRoom(null); setInPanel(null);
    setPick(null); setBoard(null); setBoardCard(null); setPlaying(null);
    setTv({ i: 0, on: false });
    setPetOpen(null);
  }, []);
  const refreshInside = useCallback(async () => {
    const id = inside?.id;
    if (!id) return;
    const b = await fetchBoard(id);
    if (b) setInside((s) => (s && s.id === id ? { ...s, board: b } : s));
  }, [inside?.id]);
  const insidePlot = inside ? data?.plots.find((x) => x.channelId === inside.id) ?? null : null;
  // New cards, apps or a new layout: the rooms catch up.
  useEffect(() => {
    if (!inside || !insidePlot) return;
    engine.current?.updateInside(inside.board, appsOf(inside.id), insidePlot.interior, insidePlot.style.theme ?? null, insidePlot.style.walls ?? null);
  }, [inside, insidePlot, appsOf]);
  // The board changed elsewhere (a bot, Kan, another tab): fetch it again.
  const insideStamp = insidePlot ? `${insidePlot.cards}|${insidePlot.lastActivityAt}|${insidePlot.apps}` : '';
  useEffect(() => { if (insideStamp) void refreshInside(); }, [insideStamp, refreshInside]);
  useEffect(() => { if (inside && data && !insidePlot) leaveBuilding(); }, [inside, data, insidePlot, leaveBuilding]);

  // The TV: the channel's shared videos, one at a time.
  const videos = useMemo(() => inside?.board.videos ?? [], [inside]);
  const onTv = videos.length ? videos[Math.min(tv.i, videos.length - 1)] : null;
  useEffect(() => {
    engine.current?.setTv(onTv ? { videoId: onTv.videoId, title: onTv.cardTitle, index: Math.min(tv.i, videos.length - 1), count: videos.length, on: tv.on } : null);
  }, [onTv, tv, videos.length, inside]);
  const flip = (by: number) => setTv((t) => ({ i: (t.i + by + videos.length) % videos.length, on: true }));
  const watchAlong = useCallback(async (v: { videoId: string; cardId: string }) => {
    if (!inside || preview) return;
    const resident = insidePlot?.resident.name ?? 'Your bot';
    setWatching((w) => ({ ...w, [v.videoId]: 'watching' }));
    engine.current?.botSay(inside.id, 'Ooh, I’m watching this with you. Taking notes!');
    const r = await fetch('/api/prototypes/kan/city/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channelId: inside.id, cardId: v.cardId, videoId: v.videoId }) }).catch(() => null);
    const j = await r?.json().catch(() => ({})) ?? {};
    setWatching((w) => ({ ...w, [v.videoId]: r?.ok ? 'done' : 'error' }));
    engine.current?.botSay(inside.id, r?.ok ? j.said : (j.error ?? `${resident} couldn’t watch that one.`));
    if (r?.ok) void refreshInside();
  }, [inside, insidePlot, preview, refreshInside]);
  // Once a video has been on for a bit, the resident has watched enough to take it in.
  useEffect(() => {
    if (!tv.on || !onTv || onTv.watched || watching[onTv.videoId]) return;
    const t = setTimeout(() => void watchAlong(onTv), 25_000);
    return () => clearTimeout(t);
  }, [tv.on, onTv, watching, watchAlong]);

  const onInsidePickRef = useRef<(p: InsidePick) => void>(() => {});
  onInsidePickRef.current = (p) => {
    if (!inside) return;
    setInPanel(null);
    if (p.kind === 'exit') { leaveBuilding(); return; }
    if (p.kind === 'tv') { if (videos.length) { setTv((t) => ({ ...t, on: true })); engine.current?.watchTv(); } return; }
    if (p.kind === 'card') { setPick(null); setBoardCard(p.id); setBoard(inside.id); return; }
    if (p.kind === 'app') { setBoard(null); setPick({ kind: 'app', id: p.id }); setPlaying(p.id); return; }
    if (p.kind === 'pet') { setPick(null); setBoard(null); setPetOpen(Number(p.id)); return; }
    onPickRef.current({ kind: 'bot', id: p.id });
  };
  const onLeaveRef = useRef<() => void>(() => {});
  // Escape closes whatever's open first; with nothing open, it's the way out.
  onLeaveRef.current = () => { if (!pick && !board && !inPanel) leaveBuilding(); };

  const redecorate = async (body: { style?: InteriorStyle; ask?: string }) => {
    if (!inside) return;
    if (preview) { setNote('This is a preview with pretend bots, so buttons don’t do anything here.'); return; }
    const e = engine.current;
    setDecorating(true);
    e?.kanInside(body.ask ? 'Let me see what I can do…' : 'Moving things around…', 30_000);
    const r = await fetch('/api/prototypes/kan/city/interior', {
      method: body.ask ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channelId: inside.id, ...body }),
    }).catch(() => null);
    const j = await r?.json().catch(() => ({})) ?? {};
    await load();
    setDecorating(false);
    e?.kanInside(r?.ok ? (j.said ?? 'There you go!') : (j.error ?? 'That didn’t work.'), 5000);
  };

  // Picks go through a ref so the engine's callback always sees the current mode.
  const onPickRef = useRef<(p: Pick | null) => void>(() => {});
  onPickRef.current = (p) => {
    setMenu(false);
    if (gather) {
      if (p?.kind === 'plot') setGather((g) => g && ({ ...g, ids: g.ids.includes(p.id) ? g.ids.filter((x) => x !== p.id) : [...g.ids, p.id] }));
      return;
    }
    setBoard(null);
    if (p?.kind === 'portal') { setPick(null); setFreeway(true); return; }
    if (p?.kind === 'zoo') { setPick(null); setZoo(true); return; }
    if (p?.kind === 'theater') { setPick(null); window.location.assign('/theater'); return; }
    // A lot in the Game Park: off to play it.
    if (p?.kind === 'game') { setPick(null); window.location.assign(GAMES[p.id].path); return; }
    // Kan is a conversation, not a panel: tapping it opens its thread.
    if (p?.kind === 'kan') { setPick(null); setSide((s) => (wide ? s : null)); chat.current?.open(); return; }
    setPick(p);
  };

  useEffect(() => {
    if (state !== 'ready' || engine.current || !host.current || !labels.current) return;
    engine.current = new CityEngine(host.current, labels.current, {
      onPick: (p) => onPickRef.current(p),
      onNear: setNear,
      onExitMode: () => setMode('map'),
      onModeChange: setMode,
      onCell: (c) => onCellRef.current(c),
      onInsidePick: (p) => onInsidePickRef.current(p),
      onInsideNear: setInNear,
      onInsideRoom: setInRoom,
      onInsidePets: setInsidePets,
      onLeave: () => onLeaveRef.current(),
    });
    engine.current.setSky(sky);
    // For poking at the city from the console while developing.
    if (process.env.NODE_ENV === 'development') (window as unknown as { __kanCity?: CityEngine }).__kanCity = engine.current;
    return undefined;
  }, [state, sky]);
  useEffect(() => () => { engine.current?.dispose(); engine.current = null; }, []);
  const shown = useMemo(() => (data && preview ? withPretendBots(data, tick) : data), [data, preview, tick]);
  useEffect(() => { if (shown) engine.current?.setData(shown); }, [shown, state]);
  useEffect(() => { engine.current?.setSky(sky); }, [sky]);
  useEffect(() => { engine.current?.mark(gather?.ids ?? []); }, [gather]);
  useEffect(() => {
    engine.current?.setMode(mode);
    if (mode !== 'map') { setMenu(false); if (!wide) setSide(null); }
  }, [mode, state, wide]);

  // What covers the city, so the camera keeps what you picked in the open part.
  const panelOpen = Boolean(pick || board);
  const leftW = wide && side === 'citizens' ? 312 : 0;
  const rightW = wide ? (panelOpen ? (board && threadOpen ? 584 : 444) : side === 'feed' ? 352 : 0) : 0;
  useEffect(() => {
    const bottom = wide ? chatH : panelOpen ? window.innerHeight * (watch || building ? 0.4 : 0.78) : chatH;
    engine.current?.setInsets(rightW - leftW, bottom);
  }, [wide, rightW, leftW, panelOpen, chatH, watch, building]);
  useEffect(() => { engine.current?.select(pick ?? (board ? { kind: 'plot', id: board } : null), true); }, [pick, board, rightW, leftW]);

  const plots = useMemo(() => shown?.plots ?? [], [shown]);
  const voicePlots = useMemo(() => plots.map((p) => ({ name: p.name, cards: p.cards, bot: p.bot.status })), [plots]);
  const plotOf = useMemo(() => new Map(plots.map((p) => [p.channelId, p])), [plots]);
  // A link from outside (the morning email) can open a card: ?channel=…&card=…
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !data) return;
    linked.current = true;
    const q = new URLSearchParams(window.location.search);
    const ch = q.get('channel'), card = q.get('card');
    if (!ch) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (!plotOf.has(ch)) { window.location.href = card ? `/channel/${ch}/card/${card}` : `/channel/${ch}`; return; }
    setPick(null);
    setBoardCard(card);
    setBoard(ch);
    engine.current?.focusBot(ch);
  }, [data, plotOf]);
  const counts = useMemo(() => ({
    working: plots.filter((p) => p.bot.status === 'working').length,
    needs: (data?.townHall.approvals.length ?? 0) + (data?.townHall.asks.length ?? 0) + (data?.townHall.pass ? 1 : 0),
    bots: plots.filter((p) => p.bot.status !== 'off').length,
    building: plots.filter((p) => p.building).length,
  }), [plots, data]);
  const hires = useMemo(() => plots
    .filter((p) => p.bot.status === 'off' && p.attention !== 'muted' && !p.fixed)
    .sort((a, b) => (b.recentActivity * 3 + b.apps + Math.log2(1 + b.cards)) - (a.recentActivity * 3 + a.apps + Math.log2(1 + a.cards)))
    .slice(0, 3), [plots]);

  const selectedPlot = pick?.kind === 'plot' ? plotOf.get(pick.id) ?? null : null;
  const selectedApp = pick?.kind === 'app' ? data?.apps.find((a) => a.id === pick.id) ?? null : null;
  const selectedBot = pick?.kind === 'bot' ? plotOf.get(pick.id) ?? null : null;
  const botNeighbors = useMemo(() => (selectedBot?.folderId ? plots.filter((x) => x.folderId === selectedBot.folderId && x.channelId !== selectedBot.channelId) : []), [selectedBot, plots]);
  const talkingTo = selectedBot?.channelId ?? null;
  useEffect(() => { engine.current?.talkTo(talkingTo); }, [talkingTo, state]);
  const playingApp = selectedApp && playing === selectedApp.id ? selectedApp : null;
  const strip = useMemo(() => {
    const apps = data?.apps ?? [];
    return { n: apps.length, earned: apps.reduce((n, a) => n + a.earnedCents, 0), selling: apps.filter((a) => a.tier !== 'free').length };
  }, [data]);
  const focus = insidePlot && !selectedBot ? { channelId: insidePlot.channelId, name: insidePlot.name, kind: 'inside' }
    : selectedPlot ? { channelId: selectedPlot.channelId, name: selectedPlot.name }
    : selectedBot ? { channelId: selectedBot.channelId, name: selectedBot.name }
    : selectedApp ? { channelId: selectedApp.channelId, name: `the app ${selectedApp.title}`, kind: 'app' }
    : board && plotOf.get(board) ? { channelId: board, name: plotOf.get(board)!.name }
    : pick?.kind === 'townhall' ? { kind: 'townhall', name: 'Town Hall' }
    : near?.kind === 'plot' ? { channelId: near.id, name: near.name } : null;

  // Starters that fit what's on screen.
  const starters = useMemo(() => {
    if (insidePlot) {
      return [
        { label: 'Rearrange it', prompt: `Rearrange the inside of ${insidePlot.name}: ` },
        { label: 'What’s in here?', prompt: `Walk me through what’s in ${insidePlot.name} right now. What matters most?` },
        { label: 'Add a card', prompt: `Add a card to ${insidePlot.name}: ` },
      ];
    }
    if (selectedPlot) {
      const p = selectedPlot;
      return [
        { label: 'What’s going on here?', prompt: `What’s going on in ${p.name} lately? What should happen next?` },
        p.bot.on ? { label: 'Send its bot to work', prompt: `Send the ${p.name} bot to work now.` } : { label: 'Move a bot in', prompt: `Switch on a bot for ${p.name}. What would it do there?` },
        { label: 'Add a card', prompt: `Add a card to ${p.name}: ` },
      ];
    }
    const s: { label: string; prompt: string }[] = [];
    if (counts.needs) s.push({ label: `${counts.needs} waiting on me`, prompt: 'What’s waiting on me? Go through it one at a time.' });
    if (data?.arrivals.count) s.push({ label: `Sort ${data.arrivals.count} new things`, prompt: 'Sort what came in since you last looked.' });
    s.push({ label: 'What’s happening?', prompt: 'What’s happening around the city today?' });
    if (!counts.bots) s.push({ label: 'Which bots should I hire?', prompt: 'Which channels would a bot help most, and what would each one do?' });
    s.push({ label: 'Make a neighborhood', prompt: 'Help me group my channels into neighborhoods. Suggest a few, and wait for me to say yes.' });
    return s.slice(0, 4);
  }, [selectedPlot, insidePlot, counts, data]);

  // ---------- Actions ----------

  const act = async (key: string, fn: () => Promise<Response>, done?: string, where?: string) => {
    if (preview) { setNote('This is a preview with pretend bots, so buttons don’t do anything here.'); return false; }
    setBusy(key);
    setNote(null);
    try {
      const r = await fn();
      if (!r.ok) { setNote((await r.json().catch(() => ({}))).error ?? 'That didn’t work.'); return false; }
      if (done) { setNote(done); engine.current?.kanSay(done, 'Kan', 5000); }
      if (where) engine.current?.pulse(where, { kanGoes: true });
      return true;
    } finally {
      await Promise.all([load(), loadApprovals()]);
      setBusy(null);
    }
  };
  const json = (method: string, body?: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const turnOn = (id: string) => act(`on:${id}`, () => fetch(`/api/prototypes/kan/bots/${id}`, json('PATCH', { enabled: true })), 'A bot is on its way. It’ll get to work within the hour.', id);
  const turnOff = (id: string) => act(`off:${id}`, () => fetch(`/api/prototypes/kan/bots/${id}`, json('PATCH', { enabled: false })), undefined, id);
  const runNow = (id: string) => act(`run:${id}`, () => fetch(`/api/prototypes/kan/bots/${id}/run`, json('POST', {})), 'Off to work.', id);
  const decide = (id: string, approve: boolean, extra: { reason?: string; modelId?: string } = {}) => {
    const a = approvals.find((x) => x.id === id);
    const offer = a?.kind === 'use_app';
    // Saying yes to an offer is opening it.
    if (offer && approve && a?.app) openApp({ id: a.app.id, title: a.title, href: a.app.href });
    // Saying yes to a build from its chat: stay, and watch it get made.
    if (!offer && approve && a && pick?.kind === 'bot' && pick.id === a.channelId) setBuilding({ channelId: a.channelId, id });
    return act(`ap:${id}`, () => fetch(`/api/prototypes/kan/bots/approvals/${id}`, json('POST', { approve, ...extra })), offer ? (approve ? undefined : 'Got it. It’ll offer less of that.') : approve ? 'Approved. The crane’s going up.' : 'Passed. The bot will read why.', a?.channelId);
  };
  // Talking to a bot that's at work: it stays out at its easel and you follow its run.
  const workingBot = selectedBot?.bot.status === 'working' ? selectedBot.channelId : null;
  useEffect(() => {
    if (!workingBot) return;
    let stop = false;
    void fetch(`/api/prototypes/kan/bots/${workingBot}/run`).then((r) => (r.ok ? r.json() : null)).then((j: { runId?: string } | null) => {
      if (!stop && j?.runId) setWatch((w) => (w?.runId === j.runId ? w : { channelId: workingBot, runId: j.runId!, steps: [], done: false }));
    }).catch(() => {});
    return () => { stop = true; };
  }, [workingBot]);
  // Follow the run: each finished step throws sparkles; when it's done the bot packs up and pitches.
  useEffect(() => {
    if (!watch || watch.done) return;
    const { channelId, runId } = watch;
    let stop = false;
    let seen = 0;
    const poll = async () => {
      const r = await fetch(`/api/prototypes/kan/bots/${channelId}/run?runId=${runId}`).catch(() => null);
      const j: { status: string; steps: BotWork['steps'] } | null = r?.ok ? await r.json() : null;
      if (stop || !j) return;
      const done = j.steps.filter((s) => s.status === 'done').length;
      if (done > seen) { engine.current?.workBeat(); seen = done; }
      const now = j.steps.filter((s) => s.status === 'running' && !/^Thought for/.test(s.label)).at(-1);
      if (now) engine.current?.botSay(channelId, now.label, 'Working on it');
      const finished = j.status !== 'running' && j.status !== 'starting';
      setWatch((w) => (w && w.runId === runId ? { ...w, steps: j.steps, done: finished } : w));
      if (finished) {
        engine.current?.workBeat();
        await Promise.all([load(), loadApprovals()]);
        if (stop) return;
        setChatBump((n) => n + 1);
        setTimeout(() => setWatch((w) => (w?.runId === runId ? null : w)), 2500);
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 2000);
    return () => { stop = true; clearInterval(t); };
  }, [watch?.runId, watch?.done]); // eslint-disable-line react-hooks/exhaustive-deps
  // A build you approved from the chat: the bot works at its easel, its chat shows the app building, then ready.
  useEffect(() => {
    if (!building) return;
    const { channelId, id } = building;
    engine.current?.botSay(channelId, 'Building it! Watch this.');
    let stop = false;
    const bump = setTimeout(() => setChatBump((n) => n + 1), 2500);
    const poll = async () => {
      const r = await fetch('/api/prototypes/kan/bots/approvals').catch(() => null);
      const j: { approvals?: { id: string; status: string }[] } | null = r?.ok ? await r.json() : null;
      const st = j?.approvals?.find((x) => x.id === id)?.status;
      if (stop || !st || st === 'approved' || st === 'pending') return;
      stop = true;
      engine.current?.workBeat();
      setChatBump((n) => n + 1);
      void load();
      setTimeout(() => setBuilding((b) => (b?.id === id ? null : b)), 2500);
    };
    const t = setInterval(() => void poll(), 4000);
    return () => { stop = true; clearInterval(t); clearTimeout(bump); };
  }, [building?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (building && !(pick?.kind === 'bot' && pick.id === building.channelId)) setBuilding(null);
  }, [pick, building]);
  // Set up the easel once the sheet has dropped, so the camera frames the bot in what you can see.
  const atEasel = watch?.channelId ?? building?.channelId ?? null;
  useEffect(() => { engine.current?.workOn(atEasel); }, [atEasel]);
  // Walking away packs up the easel; the run carries on and its pitch waits in the chat.
  useEffect(() => {
    if (watch && pick?.kind !== 'bot') setWatch(null);
  }, [pick, watch]);
  function openApp(a: OpenApp) {
    // In the drawer when the city knows the app (it’s in the Market); otherwise, or when asked, full screen.
    const known = data?.apps.some((x) => x.id === a.id);
    if (a.full || !known) { setViewing({ title: a.title, href: a.href, id: a.id }); if (!known) reloadSoon(); return; }
    setPick({ kind: 'app', id: a.id });
    setPlaying(a.id);
    setPlayHref(a.href.includes('topic=') ? a.href : null);
  }
  // The Sprout Field.
  const water = (id: string, text: string) => act(`sp:${id}`, () => fetch('/api/prototypes/kan/sprouts', json('POST', { action: 'water', id, text })), 'Watered. It grew a little.');
  const pull = async (id: string, why: string) => {
    if (await act(`sp:${id}`, () => fetch('/api/prototypes/kan/sprouts', json('POST', { action: 'pull', id, text: why })), 'Pulled. I won’t grow that kind of thing again.')) setPick({ kind: 'field' });
  };
  const bloom = async (id: string, name: string) => {
    if (await act(`sp:${id}`, () => fetch('/api/prototypes/kan/sprouts', json('POST', { action: 'bloom', id })), `${name} is off to the big city. Watch for the cab.`)) setPick(null);
  };
  const walkField = () => act('walk', () => fetch('/api/prototypes/kan/sprouts', json('POST', { action: 'walk' })), 'Walked the field.');
  const look = () => act('look', () => fetch('/api/prototypes/kan/attention', { method: 'POST' }), 'Reading everything you’ve given me. A minute or two.', 'townhall');
  const buildOne = (passId: string, name: string) =>
    act('apply', () => fetch('/api/prototypes/kan/city/build', json('POST', { passId, name })), `Putting up ${name}. Watch it rise.`, 'townhall');
  const remember = (name: string, role: TopicRole, note: string) =>
    act(`topic:${name}`, () => fetch('/api/prototypes/kan/city/topic', json('POST', { name, role, note })), role === 'help' ? `Got it. I’ll help with ${name}.` : role === 'aware' ? `Got it. I’ll keep ${name} in mind and leave the building to you.` : `Got it. I’ll leave ${name} alone.`, 'townhall');
  const stepPass = (id: string, kind: 'area' | 'filing', key: string, ok: boolean) =>
    act('step', () => fetch(`/api/prototypes/kan/attention/${id}/step`, json('POST', { kind, key, ok })), ok ? 'Done.' : undefined, ok ? 'townhall' : undefined);
  const dismissPass = (id: string) => act('dismiss', () => fetch(`/api/prototypes/kan/attention/${id}/dismiss`, { method: 'POST' }), 'Okay, I’ll leave things as they are.', 'townhall');
  const moveTo = (channelId: string, folderId: string | null) =>
    act(`mv:${channelId}`, () => fetch('/api/prototypes/kan/city/neighborhoods', json('POST', { action: 'move', channelId, folderId })), folderId ? 'Moved. Its bot has new neighbors.' : 'Moved Downtown. Its bot keeps to itself now.');
  const makeNeighborhood = async (name: string, ids: string[]) => {
    const ok = await act('hood', () => fetch('/api/prototypes/kan/city/neighborhoods', json('POST', { action: 'create', name, channelIds: ids })), `${name} is a neighborhood now. Its bots can help each other.`);
    if (ok !== false) setGather(null);
  };

  // Whatever Kan does in the chat shows up in the city: a card it makes flies into its
  // building, a channel it sets up rises as a new building and lights up once it's there.
  const arriving = useRef(new Map<string, string>());
  const plotsRef = useRef(plots);
  plotsRef.current = plots;
  const onStep = useCallback((s: ChatStep) => {
    const e = engine.current;
    if (!e) return;
    const where = channelOfHref(s.href);
    if (s.status === 'running' && s.write) { e.kanSay(s.label, 'Kan is on it', 20_000); e.kanInside(s.label, 20_000); }
    if (s.status === 'done') {
      if (s.write) e.kanInside(s.label, 5000);
      const known = where ? plotsRef.current.some((p) => p.channelId === where) : false;
      if (where && !known && s.write) arriving.current.set(where, s.label);
      else if (where && s.write && /\/card\//.test(s.href ?? '')) e.courier(where, 'card');
      else if (where) e.pulse(where, { tone: s.write ? 'write' : 'read', kanGoes: s.write });
      else if (s.write) e.pulse('townhall', { kanGoes: true });
      if (s.write) { e.kanSay(s.label, 'Kan', 6000); reloadSoon(); }
    }
  }, [reloadSoon]);
  // A building Kan just made: once the city has it, it rises, then lights up.
  useEffect(() => {
    if (!arriving.current.size) return;
    for (const [id, label] of [...arriving.current]) {
      const plot = plots.find((p) => p.channelId === id);
      if (!plot) continue;
      arriving.current.delete(id);
      setTimeout(() => { engine.current?.pulse(id, { kanGoes: true }); engine.current?.kanSay(`New in town: ${plot.name}`, label, 7000); }, 900);
    }
  }, [plots]);
  const onEmailDrafted = useCallback((d: EmailDraft) => {
    engine.current?.kanSay(`A letter for ${d.recipientName || d.to} is ready. Send it when it looks right.`, 'Kan wrote', 9000);
  }, []);
  const onEmailSent = useCallback((d: EmailDraft) => {
    engine.current?.courier(null, 'mail');
    engine.current?.kanSay(`Sent to ${d.recipientName || d.to}`, 'Off it goes', 5000);
  }, []);
  // Voice mode: clear the way so the whole city is in view while you talk.
  const onVoice = useCallback((on: boolean) => {
    if (!on) return;
    setPick(null); setBoard(null); setSide(null);
    engine.current?.kanSay('I’m listening', 'Kan', 4000);
  }, []);

  const ask = (prompt: string, prefill = false) => {
    if (!wide) { setPick(null); setBoard(null); }
    if (prefill) chat.current?.prefill(prompt);
    else chat.current?.ask(prompt);
  };

  const freewayChannels = useMemo(() => {
    const hood = new Map((data?.neighborhoods ?? []).map((n) => [n.id, n.name]));
    return plots.map((p) => ({ id: p.channelId, name: p.name, folder: p.folderId ? hood.get(p.folderId) ?? null : null }));
  }, [plots, data?.neighborhoods]);
  const playerKit = useMemo(() => (freeway || zoo ? engine.current?.playerKit() ?? null : null), [freeway, zoo]);
  const leaveFreeway = useCallback(() => setFreeway(false), []);
  const leaveZoo = useCallback(() => setZoo(false), []);
  useEffect(() => { engine.current?.setPaused(freeway || zoo); }, [freeway, zoo]);

  // ---------- Render ----------

  if (state === 'signedOut' || state === 'empty' || state === 'error') {
    return (
      <div className="fixed inset-0 z-[5] flex items-center justify-center bg-[#0b0b0b] px-6 text-center text-sm text-neutral-400">
        {state === 'signedOut' ? <p>Sign in on the <Link href="/prototypes/kan" className="text-violet-400">Kan page</Link> first.</p>
          : state === 'empty' ? <p>You don’t have any channels yet, so there’s no city. Make one and it’ll get a building.</p>
          : <p className="text-red-400">The city didn’t load. <button onClick={() => void load()} className="text-violet-400">Try again</button></p>}
      </div>
    );
  }

  const latest = data?.feed[0];

  return (
    <div className="fixed inset-0 z-[5] overflow-hidden text-neutral-100" style={{ background: SKY_CSS[sky], ['--chat-h' as string]: `${selectedBot ? 8 : chatH}px` }}>
      <style dangerouslySetInnerHTML={{ __html: LABEL_CSS + PET_CSS }} />
      {freeway && playerKit && data && (
        <FreewayView kit={playerKit} channels={freewayChannels} boss={data.boss} coarse={coarse} onExit={leaveFreeway} />
      )}
      {zoo && playerKit && <ZooView kit={playerKit} coarse={coarse} onExit={leaveZoo} />}
      <div ref={host} className="absolute inset-0" />
      <div ref={labels} className="kc-labels pointer-events-none absolute inset-0 overflow-hidden" />
      {state === 'loading' && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-white/70" /></div>}

      {/* Top: who you are, what's happening, in one row of glass. */}
      {/* While the menu is open the row rises above the side panels, or its dropdown opens behind them. */}
      <div className={`pointer-events-none absolute inset-x-0 top-0 ${menu ? 'z-[45]' : 'z-20'} flex items-start gap-2 px-3 pt-[max(10px,env(safe-area-inset-top))]`}>
        <div className="pointer-events-auto relative flex-shrink-0">
          <button onClick={() => setMenu((m) => !m)} className="flex items-center gap-1.5 rounded-full border border-white/10 bg-neutral-950/75 py-1.5 pl-2 pr-3 shadow-lg backdrop-blur-xl hover:bg-neutral-900/90">
            <KanthinkIcon size={18} className="text-violet-300" />
            <span className="text-[13px] font-semibold">Kan City</span>
            <Menu className="h-3.5 w-3.5 text-neutral-500" />
          </button>
          {menu && (
            <div className="absolute left-0 top-11 w-60 rounded-2xl border border-white/10 bg-neutral-950/95 p-2 shadow-2xl backdrop-blur-xl">
              <div className="flex gap-1 p-1">
                {SKIES.map(({ sky: s, label, Icon }) => (
                  <button key={s} onClick={() => setSky(s)} title={label} className={`flex-1 rounded-lg py-1.5 ${sky === s ? 'bg-white/15 text-white' : 'text-white/50 hover:text-white'}`}><Icon className="mx-auto h-4 w-4" /></button>
                ))}
              </div>
              <MenuItem onClick={() => { setMenu(false); setPick(null); setBoard(null); engine.current?.frameAll(); }}><Maximize2 className="h-4 w-4" /> See the whole city</MenuItem>
              <MenuItem onClick={() => { setMenu(false); setWho(true); }}><span className="flex h-4 w-4 items-center justify-center"><Portrait kid={me} size={18} /></span> Who’s playing: {me?.name ?? 'Kan'}</MenuItem>
              <MenuItem onClick={() => { setMenu(false); setCensus(true); }}><Users className="h-4 w-4" /> Census: everyone who works for you</MenuItem>
              <MenuItem onClick={() => { setMenu(false); setGather({ name: '', ids: [] }); setPick(null); setBoard(null); }}><Plus className="h-4 w-4" /> New neighborhood</MenuItem>
              <MenuItem href={preview ? '/prototypes/kan/city' : '/prototypes/kan/city?preview'}><Play className="h-4 w-4" /> {preview ? 'Show the real city' : 'Preview with pretend bots'}</MenuItem>
              <div className="my-1 border-t border-white/5" />
              <MenuItem href="/?home"><LayoutGrid className="h-4 w-4" /> The board</MenuItem>
              <MenuItem onClick={() => { void made.reload(); onPickRef.current({ kind: 'made' }); }}><Gift className="h-4 w-4" /> Made for you</MenuItem>
              <MenuItem href="/prototypes/kan/bots"><Users className="h-4 w-4" /> Bot logs and spend</MenuItem>
            </div>
          )}
        </div>
        <div className="no-scrollbar pointer-events-auto flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1">
          {/* Up here only what wants you; the rest of the day folds into one pill. */}
          {counts.needs > 0 && <Chip tone="amber" n={counts.needs} label="need you" onClick={() => onPickRef.current({ kind: 'townhall' })} />}
          {made.fresh > 0 && <Chip tone="gold" n={made.fresh} label="made for you" onClick={() => onPickRef.current({ kind: 'made' })} />}
          {data && data.arrivals.count > 0 && <Chip tone="orange" n={data.arrivals.count} label="new for Kan" onClick={() => onPickRef.current({ kind: 'arrivals' })} />}
          {counts.building > 0 && <Chip tone="sky" n={counts.building} label="being built" />}
          {data && data.field.some((f) => f.ready) && <Chip tone="gold" n={data.field.filter((f) => f.ready).length} label="ready to move to town" onClick={() => { onPickRef.current({ kind: 'field' }); engine.current?.focusField(); }} />}
          {data && (
            <button
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setToday((t) => (t ? null : { x: r.left, y: r.bottom + 6 })); }}
              className={`flex flex-shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] shadow-lg backdrop-blur-xl hover:border-white/30 ${today ? 'border-white/30 bg-neutral-900/90' : 'border-white/10 bg-neutral-950/70'}`}
            >
              {counts.working > 0 && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
              <span className="font-medium text-white">Today</span>
              <span className="text-neutral-400">
                {counts.working > 0 ? `${counts.working} working` : `${data.done.bots + data.done.shrooms + data.done.you} done`}
                {strip.earned > 0 && <span className="text-yellow-300"> · ${Math.round(strip.earned / 100).toLocaleString()}</span>}
              </span>
              <ChevronDown className={`h-3.5 w-3.5 text-neutral-500 transition-transform ${today ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
        {today && data && (
          <>
            <button aria-label="Close" className="pointer-events-auto fixed inset-0 z-30 cursor-default" onClick={() => setToday(null)} />
            <div className="pointer-events-auto fixed z-40 w-64 rounded-2xl border border-white/10 bg-neutral-950/95 p-1.5 shadow-2xl backdrop-blur-xl" style={{ left: Math.min(today.x, window.innerWidth - 268), top: today.y }}>
              <TodayRow icon={<span className={`h-2 w-2 rounded-full ${counts.working ? 'animate-pulse bg-emerald-400' : 'bg-neutral-600'}`} />} label="Bots working" value={counts.bots ? `${counts.working} of ${counts.bots}` : "None yet"} onClick={() => { setToday(null); setSide('citizens'); }} />
              <TodayRow icon={<Sparkles className="h-3.5 w-3.5 text-violet-300" />} label="Done today" value={String(data.done.bots + data.done.shrooms + data.done.you)} onClick={() => { setToday(null); setSide('feed'); }} />
              {data.yourDay.minutes > 0 && <TodayRow icon={<Footprints className="h-3.5 w-3.5 text-amber-300" />} label="Your time" value={minutes(data.yourDay.minutes)} onClick={() => { setToday(null); setSide('feed'); }} />}
              {strip.n > 0 && (
                <TodayRow
                  icon={<CircleDollarSign className="h-3.5 w-3.5 text-yellow-300" />}
                  label={`${strip.n} apps in the Market`}
                  value={strip.earned ? `$${Math.round(strip.earned / 100).toLocaleString()} earned` : 'Free'}
                  onClick={() => { setToday(null); setMode('map'); setPick(null); setBoard(null); setTimeout(() => engine.current?.focusStrip(), 0); }}
                />
              )}
              <TodayRow icon={<CircleDollarSign className="h-3.5 w-3.5 text-neutral-400" />} label="AI spend today" value={`$${(data.spend.todayCents / 100).toFixed(2)}`} href="/prototypes/kan/bots?spend" />
            </div>
          </>
        )}
        {/* On a phone it sits under the chips, on the right, so the chips get the row. */}
        <div className={`pointer-events-auto absolute right-3 top-[calc(max(10px,env(safe-area-inset-top))+40px)] flex-shrink-0 flex-col items-center gap-0.5 rounded-full border border-white/10 bg-neutral-950/75 p-0.5 shadow-lg backdrop-blur-xl sm:static sm:flex-row ${inside ? 'hidden' : 'flex'}`}>
          {([['map', MapIcon, 'Map'], ['walk', Footprints, 'Walk'], ['drive', Car, 'Drive'], ['ride', Scooter, 'Moped'], ['fly', Plane, 'Fly']] as const).map(([m, Icon, label]) => (
            <button
              key={m}
              onClick={() => { setMode(m); if (m !== 'map') { setPick(null); setBoard(null); } }}
              title={label}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] ${mode === m ? 'bg-violet-500 text-white' : 'text-neutral-400 hover:text-white'}`}
            >
              <Icon className="h-3.5 w-3.5" /><span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* The latest thing that happened, as a ticker. Tap for the whole feed. */}
      {latest && side !== 'feed' && !panelOpen && !gather && mode === 'map' && !inside && (
        <button
          onClick={() => setSide('feed')}
          className="absolute left-1/2 top-[calc(max(10px,env(safe-area-inset-top))+44px)] z-10 flex max-w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 rounded-full bg-neutral-950/55 px-3 py-1 text-[12px] text-neutral-200 backdrop-blur-xl hover:bg-neutral-950/75"
        >
          <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${FEED_DOT[latest.kind] ?? 'bg-neutral-400'}`} />
          <span className="truncate">{latest.channelId && latest.kind !== 'you' && latest.kind !== 'in' ? <b className="font-medium text-white">{data!.names[latest.channelId]} </b> : null}{latest.text}</span>
          <span className="flex-shrink-0 text-neutral-500">{ago(latest.at)}</span>
        </button>
      )}

      {preview && mode === 'map' && <div className="absolute left-3 z-10 rounded-full bg-amber-400 px-3 py-1 text-[12px] font-semibold text-neutral-950 shadow" style={{ bottom: chatH + 12, left: leftW + 12 }}>Preview: pretend bots</div>}

      {note && (
        <div className="absolute left-1/2 top-[calc(max(10px,env(safe-area-inset-top))+76px)] z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-full bg-neutral-950/90 px-4 py-2 text-[13px] text-neutral-100 shadow-lg backdrop-blur">
          <KanthinkIcon size={16} className="flex-shrink-0 text-violet-400" />
          <span>{note}</span>
          <button onClick={() => setNote(null)} className="text-neutral-500 hover:text-neutral-200"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* Gathering plots into a neighborhood. */}
      {gather && (
        <div className="absolute left-1/2 top-[calc(max(10px,env(safe-area-inset-top))+48px)] z-30 w-[min(520px,calc(100%-24px))] -translate-x-1/2 rounded-2xl border border-violet-400/40 bg-neutral-950/90 p-3 shadow-2xl backdrop-blur-xl">
          <p className="text-[13px] text-neutral-300">Tap the buildings that belong together. Their bots will help each other, and no other neighborhood’s bots can come in.</p>
          <div className="mt-2 flex items-center gap-2">
            <input
              autoFocus
              value={gather.name}
              onChange={(e) => setGather({ ...gather, name: e.target.value })}
              placeholder="Name it (Scarlett, Home, Shop…)"
              className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[14px] placeholder:text-neutral-500 focus:border-violet-400/60 focus:outline-none"
            />
            <button
              disabled={!gather.name.trim() || !gather.ids.length || busy === 'hood'}
              onClick={() => void makeNeighborhood(gather.name.trim(), gather.ids)}
              className="flex-shrink-0 rounded-full bg-violet-600 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-violet-500 disabled:opacity-40"
            >
              {busy === 'hood' ? 'Building…' : `Make it${gather.ids.length ? ` · ${gather.ids.length}` : ''}`}
            </button>
            <button onClick={() => setGather(null)} className="flex-shrink-0 rounded-full p-1.5 text-neutral-500 hover:text-neutral-200"><X className="h-4 w-4" /></button>
          </div>
          {gather.ids.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {gather.ids.map((id) => (
                <button key={id} onClick={() => setGather({ ...gather, ids: gather.ids.filter((x) => x !== id) })} className="flex items-center gap-1 rounded-full bg-violet-500/15 py-0.5 pl-2 pr-1 text-[12px] text-violet-100">
                  {plotOf.get(id)?.name} <X className="h-3 w-3" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {moving && (
        <div className="absolute left-1/2 top-[64px] z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-violet-600 py-1.5 pl-4 pr-1.5 text-[13px] font-medium text-white shadow-2xl">
          <MoveIcon className="h-4 w-4" /> Tap a lot to move {plotOf.get(moving)?.name ?? 'it'} there
          <button onClick={() => setMoving(null)} className="rounded-full bg-white/15 px-2.5 py-1 text-[12px] hover:bg-white/25">Cancel</button>
        </div>
      )}

      {/* Behind the wheel or the wings. */}
      {mode !== 'map' && !inside && (
        <>
          {near && !panelOpen && (
            <button
              onClick={() => (near.kind === 'car' ? engine.current?.getIn() : near.kind === 'plot' ? void enterBuilding(near.id) : onPickRef.current({ kind: near.kind, id: near.id } as Pick))}
              className="absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white px-4 py-2 text-[14px] font-semibold text-neutral-900 shadow-2xl hover:bg-violet-50"
              style={{ bottom: chatH + (coarse || !wide ? 150 : 20) }}
            >
              {near.kind === 'bot' ? <MessageCircle className="h-4 w-4 text-violet-600" /> : near.kind === 'game' ? <Gamepad2 className="h-4 w-4 text-violet-600" /> : <DoorOpen className="h-4 w-4 text-violet-600" />} {near.kind === 'bot' ? 'Talk to' : near.kind === 'game' ? 'Play' : near.kind === 'car' ? (near.name === 'your moped' ? 'Hop on' : 'Get in') : 'Go into'} {near.kind === 'car' ? '' : near.name}{!coarse && <span className="ml-1 rounded bg-neutral-200 px-1.5 text-[11px] text-neutral-600">E</span>}
            </button>
          )}
          {(mode === 'drive' || mode === 'ride') && (
            <button
              onClick={() => engine.current?.getOut()}
              className="absolute z-20 flex items-center gap-1.5 rounded-full bg-white/90 px-4 py-2.5 text-[14px] font-semibold text-neutral-900 shadow-2xl hover:bg-white active:scale-95"
              style={{ right: (coarse || !wide) ? 16 : rightW + 16, bottom: chatH + ((coarse || !wide) ? 40 : 20) }}
            >
              <LogOut className="h-4 w-4" /> {mode === 'ride' ? 'Hop off' : 'Get out'}{!coarse && <span className="ml-1 rounded bg-neutral-200 px-1.5 text-[11px] text-neutral-600">F</span>}
            </button>
          )}
          {mode === 'fly' && (
            <button
              onClick={() => engine.current?.jump()}
              className="absolute z-20 flex items-center gap-1.5 rounded-full bg-pink-500 px-4 py-2.5 text-[14px] font-semibold text-white shadow-2xl hover:bg-pink-400 active:scale-95"
              style={{ right: (coarse || !wide) ? 16 : rightW + 16, bottom: chatH + ((coarse || !wide) ? 40 : 20) }}
            >
              🪂 Jump{!coarse && <span className="ml-1 rounded bg-white/25 px-1.5 text-[11px]">Space</span>}
            </button>
          )}
          {(coarse || !wide) ? (
            <Stick onMove={(x, y) => engine.current?.setStick(x, y)} bottom={chatH + 14} hint={mode === 'drive' ? 'Drive' : mode === 'ride' ? 'Ride' : mode === 'walk' ? 'Walk' : 'Steer · climb'} />
          ) : (
            <p className="absolute left-1/2 top-[60px] z-10 -translate-x-1/2 rounded-full bg-neutral-950/60 px-3 py-1 text-[12px] text-neutral-200 backdrop-blur">
              {mode === 'fly' ? 'A D to turn · W S to climb and dive · Shift for speed · Space to parachute out' : `W A S D or arrows to ${mode} · Shift to ${mode === 'walk' ? 'run' : 'speed up'}${mode === 'drive' ? ' · F to get out' : mode === 'ride' ? ' · Sidewalks are fair game · F to hop off' : ''}`} · E to go in · Esc for the map
            </p>
          )}
        </>
      )}

      {/* Inside a building. */}
      {inside && insidePlot && (
        <>
          <div className="absolute left-1/2 top-[calc(max(10px,env(safe-area-inset-top))+46px)] z-20 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-neutral-950/80 p-1 shadow-2xl backdrop-blur-xl">
            <button onClick={leaveBuilding} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-white/20"><DoorOpen className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Leave</span></button>
            <span className="min-w-0 truncate px-2 text-[13px] text-neutral-200">
              <b className="font-semibold text-white">{inRoom && inRoom.kind !== 'lobby' ? inRoom.name : insidePlot.name}</b>
              {inRoom?.count != null && <span className="text-neutral-400"> · {inRoom.count} {inRoom.kind === 'arcade' ? (inRoom.count === 1 ? 'app' : 'apps') : inRoom.count === 1 ? 'card' : 'cards'}</span>}
            </span>
            <IconBtn title="The board" onClick={() => { setInPanel(null); setBoardCard(null); setBoard(inside.id); }}><BookOpen className="h-4 w-4" /></IconBtn>
            <IconBtn title="Invite someone over" onClick={() => { setPick(null); setBoard(null); setInPanel((x) => (x === 'invite' ? null : 'invite')); }}><UserPlus className="h-4 w-4" /></IconBtn>
            <IconBtn title="Redecorate" onClick={() => { setPick(null); setBoard(null); setInPanel((x) => (x === 'redecorate' ? null : 'redecorate')); }}><Paintbrush className="h-4 w-4" /></IconBtn>
            <IconBtn title="Turn left" onClick={() => engine.current?.turnInside(Math.PI / 4)}><RotateCcw className="h-4 w-4" /></IconBtn>
            <IconBtn title="Turn right" onClick={() => engine.current?.turnInside(-Math.PI / 4)}><RotateCw className="h-4 w-4" /></IconBtn>
          </div>
          {tv.on && onTv && !panelOpen && !inPanel && (
            <div className="absolute left-1/2 z-20 flex w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-white/10 bg-neutral-950/90 p-1.5 shadow-2xl backdrop-blur-xl" style={{ bottom: chatH + (coarse || !wide ? 150 : 20) }}>
              <IconBtn title="Previous video" onClick={() => flip(-1)}><ChevronLeft className="h-4 w-4" /></IconBtn>
              <div className="min-w-0 flex-1 px-1">
                <p className="flex items-center gap-1.5 truncate text-[13px] font-medium text-white"><Tv className="h-3.5 w-3.5 flex-shrink-0 text-red-400" /> <span className="truncate">{onTv.cardTitle}</span></p>
                <p className="truncate text-[11px] text-neutral-400">
                  Channel {Math.min(tv.i, videos.length - 1) + 1} of {videos.length} · {onTv.watched || watching[onTv.videoId] === 'done'
                    ? `✓ ${insidePlot?.resident.name ?? 'Your bot'} watched this`
                    : watching[onTv.videoId] === 'watching' ? `${insidePlot?.resident.name ?? 'Your bot'} is watching along…`
                    : watching[onTv.videoId] === 'error' ? 'Couldn’t watch along'
                    : <button onClick={() => void watchAlong(onTv)} className="text-violet-300 hover:text-violet-200">Have {insidePlot?.resident.name ?? 'your bot'} watch along</button>}
                </p>
              </div>
              <IconBtn title="Next video" onClick={() => flip(1)}><ChevronRight className="h-4 w-4" /></IconBtn>
              <IconBtn title="Turn it off" onClick={() => setTv((t) => ({ ...t, on: false }))}><Power className="h-4 w-4" /></IconBtn>
            </div>
          )}
          {insidePets.length > 0 && !panelOpen && !inPanel && !tv.on && (
            <button
              onClick={() => engine.current?.throwBall()}
              title="Throw a ball for the animals (T)"
              className="absolute right-3 z-20 flex items-center gap-1.5 rounded-full bg-lime-400 px-4 py-2.5 text-[14px] font-semibold text-neutral-900 shadow-2xl hover:bg-lime-300 active:scale-95"
              style={{ bottom: chatH + (coarse || !wide ? 150 : 20) + (inNear ? 52 : 0) }}
            >
              🎾 Throw<span className="hidden sm:inline"> a ball</span>{!coarse && <span className="ml-1 rounded bg-neutral-900/15 px-1.5 text-[11px]">T</span>}
            </button>
          )}
          {petOpen !== null && insidePets[petOpen] && (
            <PetSheet
              pet={insidePets[petOpen]}
              mood={() => engine.current?.petMood(petOpen) ?? ''}
              onPat={() => engine.current?.petPet(petOpen)}
              onThrow={() => { engine.current?.throwBall(); setPetOpen(null); }}
              onClose={() => setPetOpen(null)}
            />
          )}
          {inNear && !panelOpen && !inPanel && !tv.on && (
            <button
              onClick={() => onInsidePickRef.current(inNear.kind === 'exit' ? { kind: 'exit' } : { kind: inNear.kind, id: inNear.id })}
              className="absolute left-1/2 z-20 flex max-w-[min(420px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 rounded-full bg-white px-4 py-2 text-[14px] font-semibold text-neutral-900 shadow-2xl hover:bg-violet-50"
              style={{ bottom: chatH + (coarse || !wide ? 150 : 20) }}
            >
              {inNear.kind === 'tv' ? <Tv className="h-4 w-4 flex-shrink-0 text-red-600" /> : inNear.kind === 'bot' ? <MessageCircle className="h-4 w-4 flex-shrink-0 text-violet-600" /> : inNear.kind === 'app' ? <Gamepad2 className="h-4 w-4 flex-shrink-0 text-pink-600" /> : inNear.kind === 'exit' ? <DoorOpen className="h-4 w-4 flex-shrink-0 text-emerald-600" /> : <BookOpen className="h-4 w-4 flex-shrink-0 text-violet-600" />}
              <span className="truncate">{inNear.kind === 'tv' ? (videos.length ? `Watch TV · ${videos.length} video${videos.length === 1 ? '' : 's'}` : 'Nothing on TV yet') : inNear.kind === 'bot' ? `Talk to ${inNear.name}` : inNear.kind === 'app' ? `Play ${inNear.name}` : inNear.kind === 'exit' ? 'Head outside' : `Read “${inNear.name}”`}</span>
              {!coarse && <span className="ml-1 rounded bg-neutral-200 px-1.5 text-[11px] text-neutral-600">E</span>}
            </button>
          )}
          {(coarse || !wide) ? (
            <Stick onMove={(x, y) => engine.current?.setStick(x, y)} bottom={chatH + 14} hint="Walk" />
          ) : (
            <p className="absolute left-1/2 z-10 -translate-x-1/2 rounded-full bg-neutral-950/60 px-3 py-1 text-[12px] text-neutral-200 backdrop-blur" style={{ bottom: chatH + 8 }}>
              W A S D to walk · tap the floor to go there · drag to look around · E to use · T to throw a ball · tap an animal to meet it · Esc to leave
            </p>
          )}
        </>
      )}
      {entering && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-neutral-950/85 backdrop-blur-sm">
          <p className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-[13px] text-white"><DoorOpen className="h-4 w-4 animate-pulse" /> Going into {plotOf.get(entering)?.name}…</p>
        </div>
      )}

      {/* Camera controls, out of the way. */}
      <div className={`absolute z-10 hidden flex-col gap-1 rounded-full bg-black/35 p-1 backdrop-blur ${mode === 'map' && !inside ? 'lg:flex' : ''}`} style={{ right: rightW + 12, bottom: chatH + 12 }}>
        <IconBtn title="Zoom in" onClick={() => engine.current?.zoomBy(1.3)}><ZoomIn className="h-4 w-4" /></IconBtn>
        <IconBtn title="Zoom out" onClick={() => engine.current?.zoomBy(1 / 1.3)}><ZoomOut className="h-4 w-4" /></IconBtn>
        <IconBtn title="Turn left" onClick={() => engine.current?.rotate(-1)}><RotateCcw className="h-4 w-4" /></IconBtn>
        <IconBtn title="Turn right" onClick={() => engine.current?.rotate(1)}><RotateCw className="h-4 w-4" /></IconBtn>
      </div>

      {/* Left: the neighborhoods and who lives in them. */}
      {who && <PlayerSheet onClose={() => setWho(false)} />}
      {census && (
        <Census
          onClose={() => setCensus(false)}
          onVisit={(id) => { setCensus(false); onPickRef.current({ kind: 'plot', id }); engine.current?.focusBot(id); }}
          onTalk={(id) => { setCensus(false); onPickRef.current({ kind: 'bot', id }); }}
          onDuty={(id, on) => (on ? turnOn(id) : turnOff(id))}
        />
      )}

      {side === 'citizens' && data && (
        <SidePanel side="left" onClose={() => setSide(null)} wide={wide}>
          <Citizens
            data={data}
            plots={plots}
            hires={hires}
            busy={busy}
            onGo={(id) => { onPickRef.current({ kind: 'plot', id }); engine.current?.focusBot(id); if (!wide) setSide(null); }}
            onKan={() => { onPickRef.current({ kind: 'townhall' }); if (!wide) setSide(null); }}
            onHire={(id) => void turnOn(id)}
            onNewHood={() => { setGather({ name: '', ids: [] }); setPick(null); setBoard(null); if (!wide) setSide(null); }}
            onCensus={() => { setCensus(true); if (!wide) setSide(null); }}
          />
        </SidePanel>
      )}

      {/* Right: the city feed when nothing is picked. */}
      {side === 'feed' && !panelOpen && data && (
        <SidePanel side="right" onClose={() => setSide(wide ? 'citizens' : null)} wide={wide}>
          <Feed data={data} onGo={(id) => { onPickRef.current({ kind: 'plot', id }); if (!wide) setSide(null); }} />
        </SidePanel>
      )}

      {/* What you picked. A building's board opens right here. */}
      {board && plotOf.get(board) && (
        <ChannelSheet
          key={board}
          channelId={board}
          name={plotOf.get(board)!.name}
          accent={STATUS_ACCENT}
          preview={preview}
          openCard={boardCard}
          onThread={setThreadOpen}
          onClose={() => { setBoard(null); setBoardCard(null); if (inside) void refreshInside(); else setPick({ kind: 'plot', id: board }); }}
          onChanged={() => { engine.current?.pulse(board); reloadSoon(); if (inside) void refreshInside(); }}
          onAsk={(prompt) => ask(prompt, true)}
        />
      )}
      {pick && !board && data && (
        <PickSheet onClose={() => { setPick(null); setPlaying(null); setPlayHref(null); }} fill={Boolean(selectedBot || playingApp)} low={Boolean((watch || building) && selectedBot)} wide={Boolean(playingApp)}>
          {selectedBot ? (
            <BotChat
              key={selectedBot.channelId}
              plot={selectedBot}
              neighbors={botNeighbors}
              onSaid={(text) => engine.current?.botSay(selectedBot.channelId, text)}
              onVisits={(vs) => { for (const v of vs) engine.current?.visit(v.from, v.to); reloadSoon(); }}
              onBoard={() => setBoard(selectedBot.channelId)}
              onOpenApp={openApp}
              requests={approvals.filter((a) => a.channelId === selectedBot.channelId).map((a) => a.id)}
              renderRequest={(id) => {
                const a = approvals.find((x) => x.id === id);
                return a ? <ApprovalRow a={a} busy={busy} onDecide={(i, ok, extra) => void decide(i, ok, extra)} compact /> : null;
              }}
              work={watch?.channelId === selectedBot.channelId ? watch : null}
              refreshKey={chatBump}
            />
          ) : playingApp ? (
            <AppPlayer
              app={playHref ? { ...playingApp, href: playHref } : playingApp}
              onBack={() => { setPlaying(null); setPlayHref(null); }}
              onEdit={() => setPlayHref(`/play/preview/${playingApp.id}?edit=1`)}
              onFull={() => { setViewing({ title: playingApp.title, href: playHref ?? playingApp.href, id: playingApp.id }); setPlaying(null); setPlayHref(null); }}
            />
          ) : selectedPlot ? (
            <PlotPanel
              p={selectedPlot}
              data={data}
              approvals={approvals.filter((a) => a.channelId === selectedPlot.channelId)}
              busy={busy}
              onOn={() => void turnOn(selectedPlot.channelId)}
              onOff={() => void turnOff(selectedPlot.channelId)}
              onRun={() => void runNow(selectedPlot.channelId)}
              onDecide={(id, ok, extra) => void decide(id, ok, extra)}
              onBoard={() => setBoard(selectedPlot.channelId)}
              onMove={(folderId) => void moveTo(selectedPlot.channelId, folderId)}
              onNewHood={() => { setGather({ name: '', ids: [selectedPlot.channelId] }); setPick(null); }}
              onGo={(id) => onPickRef.current({ kind: 'plot', id })}
              onTalk={() => onPickRef.current({ kind: 'bot', id: selectedPlot.channelId })}
              onRelocate={() => { setMoving(selectedPlot.channelId); setPick(null); if (mode !== 'map') setMode('map'); }}
              onEnter={() => void enterBuilding(selectedPlot.channelId)}
            />
          ) : pick.kind === 'townhall' ? (
            <TownHallPanel data={data} approvals={approvals} busy={busy} onDecide={(id, ok, extra) => void decide(id, ok, extra)} onLook={() => void look()} onStep={(id, kind, key, ok) => void stepPass(id, kind, key, ok)} onDismiss={(id) => void dismissPass(id)} onRemember={(n, role, note) => void remember(n, role, note)} onGo={(id) => onPickRef.current({ kind: 'plot', id })} onAsk={ask} />
          ) : pick.kind === 'park' ? (
            <ParkPanel plots={plots} onGo={(id) => onPickRef.current({ kind: 'plot', id })} />
          ) : pick.kind === 'sprout' ? (
            <SproutPanel
              key={pick.id}
              s={data.field.find((f) => f.id === pick.id) ?? null}
              busy={busy === `sp:${pick.id}`}
              onWater={(text) => void water(pick.id, text)}
              onPull={(why) => void pull(pick.id, why)}
              onBloom={(name) => void bloom(pick.id, name)}
              onAsk={ask}
              onField={() => onPickRef.current({ kind: 'field' })}
            />
          ) : pick.kind === 'made' ? (
            <MadePanel data={made.data} onChanged={() => void made.reload()} onOpen={(a) => openApp({ ...a, full: true })} />
          ) : pick.kind === 'field' ? (
            <FieldPanel field={data.field} walking={busy === 'walk'} onPick={(id) => onPickRef.current({ kind: 'sprout', id })} onWalk={() => void walkField()} />
          ) : pick.kind === 'proposal' ? (
            <ProposalPanel data={data} name={pick.name} busy={busy} onBuild={(id, name) => { setPick(null); void buildOne(id, name); }} onAsk={ask} />
          ) : pick.kind === 'app' ? (
            selectedApp ? <AppPanel app={selectedApp} channel={data.names[selectedApp.channelId] ?? ''} onOpen={() => setPlaying(selectedApp.id)} onFull={() => setViewing({ title: selectedApp.title, href: selectedApp.href, id: selectedApp.id })} onEdit={() => setViewing({ title: selectedApp.title, href: `/play/preview/${selectedApp.id}?edit=1`, id: selectedApp.id })} onAsk={ask} /> : <p className="text-[13px] text-neutral-400">That app has moved on.</p>
          ) : pick.kind === 'arrivals' ? (
            <ArrivalsPanel data={data} running={data.townHall.passRunning} onSort={() => ask('Sort what came in since you last looked.')} />
          ) : (
            <FreePanel running={data.townHall.passRunning} onAsk={ask} />
          )}
        </PickSheet>
      )}

      {inPanel && inside && insidePlot && !pick && !board && data && (
        <PickSheet onClose={() => setInPanel(null)}>
          {inPanel === 'redecorate' ? (
            <Redecorate
              channelId={inside.id}
              name={insidePlot.name}
              columns={inside.board.columns.map((c) => ({ id: c.id, name: c.name, cards: c.total }))}
              apps={appsOf(inside.id).length}
              style={insidePlot.interior}
              theme={insidePlot.style.theme ?? null}
              canEdit={inside.board.channel.canEdit}
              busy={decorating}
              onSave={(style) => void redecorate({ style })}
              onAsk={(ask) => void redecorate({ ask })}
            />
          ) : (
            <InvitePanel
              host={insidePlot}
              plots={plots}
              here={engine.current?.guests() ?? []}
              onInvite={(id) => { engine.current?.invite(id); setInPanel(null); }}
            />
          )}
        </PickSheet>
      )}

      {viewing && (
        <div className="fixed inset-0 z-50 flex flex-col bg-neutral-950 pt-[env(safe-area-inset-top)]">
          {/* A draft brings its own bar (back, Edit, ⋯), so it gets no second one here. */}
          {!isDraft(viewing.href) && (
            <div className="flex h-11 flex-shrink-0 items-center gap-1 border-b border-white/10 px-1.5">
              <button onClick={() => setViewing(null)} aria-label="Back to the Market" className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-white/10 hover:text-white"><ChevronLeft className="h-5 w-5" /></button>
              <span className="min-w-0 flex-1 truncate pl-1 text-[14px] font-semibold">{viewing.title}</span>
              {viewing.id && (
                <button onClick={() => setViewing({ ...viewing, href: `/play/preview/${viewing.id}?edit=1` })} className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-[13px] font-semibold text-white hover:bg-violet-500"><Pencil className="h-4 w-4" /> Edit</button>
              )}
              <a href={viewing.href} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab" className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-white/10 hover:text-white"><ArrowUpRight className="h-4 w-4" /></a>
            </div>
          )}
          <iframe src={isDraft(viewing.href) ? withParam(viewing.href, 'back') : viewing.href} title={viewing.title} className="min-h-0 flex-1 bg-white" allow="clipboard-write; microphone; camera" />
        </div>
      )}

      {/* Talking with a bot, its own composer is the only one: Kan's steps aside (kept, not closed). */}
      {/* On a phone, an open card thread brings its own composer, so Kan's steps aside too. */}
      <div className={selectedBot ? 'hidden' : board && threadOpen ? 'max-lg:hidden' : undefined}>
      <CityChat
        ref={chat}
        focus={focus}
        onClearFocus={() => { setPick(null); setBoard(null); }}
        onStep={onStep}
        onTurnStart={() => {
          engine.current?.kanSay('Listening…', 'Kan', 4000);
          // On a phone the sheet steps aside so you can see Kan answer; the chat keeps what you were looking at.
          if (!wide) { setPick(null); setBoard(null); setSide(null); }
        }}
        onTurnEnd={reloadSoon}
        onEmailDrafted={onEmailDrafted}
        onEmailSent={onEmailSent}
        onVoice={onVoice}
        voicePlots={voicePlots}
        stamp={data?.kanThread.latestAt}
        unseen={data?.kanThread.unseen ?? 0}
        onSeen={reloadSoon}
        renderPlan={(passId) => {
          const pass = data?.townHall.pass;
          if (!pass || pass.id !== passId) return <p className="text-[12px] text-neutral-500">Answered.</p>;
          return <PlanCard pass={pass} busy={busy} onStep={(id, kind, key, ok) => void stepPass(id, kind, key, ok)} onDismiss={(id) => void dismissPass(id)} onRemember={(n, role, note) => void remember(n, role, note)} onAsk={ask} />;
        }}
        starters={starters}
        leftInset={leftW}
        rightInset={rightW}
        compact={!wide && panelOpen}
        onHeight={setChatH}
      />
      </div>
    </div>
  );
}

const STATUS_ACCENT = '#a78bfa';

// ---------- Pieces ----------

function MenuItem({ children, onClick, href }: { children: React.ReactNode; onClick?: () => void; href?: string }) {
  const cls = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-neutral-200 hover:bg-white/5';
  return href ? <Link href={href} className={cls}>{children}</Link> : <button onClick={onClick} className={cls}>{children}</button>;
}

/** One line of the Today pill: what, how much, and where it takes you. */
function TodayRow({ icon, label, value, onClick, href }: { icon: React.ReactNode; label: string; value: string; onClick?: () => void; href?: string }) {
  const cls = 'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-white/5';
  const body = (
    <>
      <span className="flex w-4 justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-neutral-300">{label}</span>
      <span className="font-medium tabular-nums text-white">{value}</span>
    </>
  );
  return href ? <Link href={href} className={cls}>{body}</Link> : <button onClick={onClick} className={cls}>{body}</button>;
}

function Chip({ n, label, tone, dot, onClick, href }: { n?: number; label: string; tone?: 'amber' | 'sky' | 'orange' | 'gold'; dot?: string; onClick?: () => void; href?: string }) {
  const ring = tone === 'amber' ? 'border-amber-300 bg-amber-400' : tone === 'sky' ? 'border-sky-400/50 bg-neutral-950/70' : tone === 'orange' ? 'border-orange-300/60 bg-neutral-950/70' : tone === 'gold' ? 'border-yellow-300/60 bg-neutral-950/70' : 'border-white/10 bg-neutral-950/70';
  const num = tone === 'amber' ? 'text-neutral-950' : tone === 'sky' ? 'text-sky-300' : tone === 'orange' ? 'text-orange-200' : 'text-white';
  const body = (
    <>
      {dot && n ? <span className={`h-1.5 w-1.5 rounded-full ${dot} animate-pulse`} /> : null}
      {n !== undefined && <span className={`text-[14px] font-semibold tabular-nums ${num}`}>{n}</span>}
      <span className={`text-[12px] ${tone === 'amber' ? 'font-medium text-neutral-900' : 'text-neutral-300'}`}>{label}</span>
    </>
  );
  const cls = `flex flex-shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 shadow-lg backdrop-blur-xl ${ring} ${onClick || href ? 'hover:border-white/30' : ''}`;
  if (href) return <Link href={href} className={cls}>{body}</Link>;
  return onClick ? <button onClick={onClick} className={cls}>{body}</button> : <div className={cls}>{body}</div>;
}

function IconBtn({ children, onClick, title }: { children: React.ReactNode; onClick: () => void; title: string }) {
  return <button onClick={onClick} title={title} className="rounded-full p-1.5 text-white/70 hover:bg-white/15 hover:text-white">{children}</button>;
}

/** A glass column on a wide screen; a bottom sheet on a phone. */
function SidePanel({ children, side, onClose, wide }: { children: React.ReactNode; side: 'left' | 'right'; onClose: () => void; wide: boolean }) {
  if (!wide) {
    return (
      <div className="fixed inset-x-0 bottom-0 pb-[var(--chat-h)] rounded-t-3xl border-t border-white/10 z-40 flex max-h-[78dvh] flex-col bg-neutral-950/92 shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mt-2 h-1 w-10 flex-shrink-0 rounded-full bg-white/20" />
        <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 rounded-full p-1.5 text-neutral-400 hover:bg-white/10"><X className="h-4 w-4" /></button>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2">{children}</div>
      </div>
    );
  }
  return (
    <div className={`absolute bottom-3 top-[60px] z-20 flex w-[300px] flex-col rounded-2xl border border-white/10 bg-neutral-950/80 shadow-2xl backdrop-blur-xl ${side === 'left' ? 'left-3' : 'right-3 w-[340px]'}`}>
      <button onClick={onClose} aria-label="Fold away" className="absolute right-2.5 top-2.5 z-10 rounded-full p-1.5 text-neutral-500 hover:bg-white/10 hover:text-neutral-200">
        {side === 'left' ? <ChevronLeft className="h-4 w-4" /> : <X className="h-4 w-4" />}
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  );
}

/** Where a picked thing opens: the right side on a wide screen, a bottom sheet on a phone. */
function PickSheet({ children, onClose, fill = false, low = false, wide = false }: { children: React.ReactNode; onClose: () => void; fill?: boolean; low?: boolean; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className={`pointer-events-auto fixed inset-x-0 bottom-0 pb-[var(--chat-h)] rounded-t-3xl border-t border-white/10 z-40 flex max-h-[78dvh] flex-col overflow-hidden bg-neutral-950/92 shadow-2xl backdrop-blur-xl lg:inset-x-auto lg:bottom-3 lg:right-3 lg:top-3 lg:max-h-none lg:rounded-2xl lg:border lg:pb-0 ${low ? 'h-[40dvh] lg:h-auto' : fill ? 'h-[78dvh] lg:h-auto' : ''} transition-[height] duration-500 ${wide ? 'lg:w-[min(760px,58vw)]' : 'lg:w-[420px]'}`}>
      <div className="mx-auto mt-2 h-1 w-10 flex-shrink-0 rounded-full bg-white/20 lg:hidden" />
      <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 rounded-full p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
      <div className={`min-h-0 flex-1 p-4 ${fill ? 'flex flex-col' : 'overflow-y-auto'}`}>{children}</div>
    </div>
  );
}

function Stat({ n, label }: { n: number | string; label: string }) {
  return (
    <div className="rounded-xl bg-white/[0.04] px-3 py-2">
      <div className="text-[15px] font-semibold tabular-nums text-neutral-100">{n}</div>
      <div className="text-[11px] text-neutral-500">{label}</div>
    </div>
  );
}

function botLine(p: CityPlot) {
  return p.bot.status === 'working' ? p.bot.doing
    : p.bot.status === 'needs' ? (p.waiting[0] ? (p.waiting[0].kind === 'use_app' ? `Offering “${p.waiting[0].title}”` : `Wants to build “${p.waiting[0].title}”`) : p.bot.asks[0])
    : p.bot.lastSummary ?? `Runs every ${p.bot.everyHours}h`;
}

function Citizens({ data, plots, hires, busy, onGo, onKan, onHire, onNewHood, onCensus }: {
  data: CityData; plots: CityPlot[]; hires: CityPlot[]; busy: string | null;
  onGo(id: string): void; onKan(): void; onHire(id: string): void; onNewHood(): void; onCensus(): void;
}) {
  const order = { needs: 0, working: 1, paused: 2, idle: 3, off: 4 };
  // Every neighborhood, then Downtown; empty ones too, so you can see where to put things.
  const hoods = [
    ...data.neighborhoods.map((n) => ({ key: n.id, name: n.name, plots: plots.filter((p) => p.folderId === n.id) })),
    { key: 'downtown', name: 'Downtown', plots: plots.filter((p) => !p.folderId) },
  ].filter((h) => h.plots.length || h.key !== 'downtown');
  const [openHood, setOpenHood] = useState<Record<string, boolean>>({});
  return (
    <div>
      <button onClick={onKan} className="flex w-full items-start gap-3 rounded-xl px-1 py-1.5 text-left hover:bg-white/5">
        <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-violet-500/20"><KanthinkIcon size={18} className="text-violet-300" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2"><span className="text-[14px] font-medium">Kan</span><span className="text-xs text-neutral-500">Mayor</span></span>
          <span className="block truncate text-[12px] text-neutral-400">{data.townHall.passRunning ? 'Reading everything you gave it' : data.townHall.pass ? 'Noticed some things. Waiting at Town Hall.' : 'Doing the rounds'}</span>
        </span>
      </button>
      <button onClick={onCensus} className="mt-1 flex w-full items-center gap-2 rounded-xl px-1 py-1.5 text-left text-[12px] text-violet-300 hover:bg-white/5 hover:text-violet-200">
        <Users className="h-3.5 w-3.5" /> Census: everyone, their jobs and their week
      </button>

      {hoods.map((h) => {
        const residents = h.plots.filter((p) => p.bot.status !== 'off').sort((a, b) => order[a.bot.status] - order[b.bot.status] || a.name.localeCompare(b.name));
        const quiet = h.plots.filter((p) => p.bot.status === 'off');
        const open = openHood[h.key];
        return (
          <section key={h.key} className="mt-4">
            <div className="mb-1 flex items-baseline justify-between px-1">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">{h.name}</h3>
              <span className="text-[11px] text-neutral-600">{h.plots.length} building{h.plots.length === 1 ? '' : 's'}</span>
            </div>
            {residents.map((p) => (
              <button key={p.channelId} onClick={() => onGo(p.channelId)} className="flex w-full items-center gap-2.5 rounded-xl px-1 py-1.5 text-left hover:bg-white/5">
                <ShroomBot seed={hash(p.channelId)} status={p.bot.status} size={30} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium">{p.name}</span>
                    <span className={`ml-auto flex-shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${STATUS[p.bot.status].pill}`}>{STATUS[p.bot.status].label}</span>
                  </span>
                  <span className="block truncate text-[12px] text-neutral-500">{botLine(p)}</span>
                </span>
              </button>
            ))}
            {quiet.length > 0 && (
              <>
                <button onClick={() => setOpenHood((o) => ({ ...o, [h.key]: !o[h.key] }))} className="flex w-full items-center gap-1 px-1 py-1 text-[12px] text-neutral-500 hover:text-neutral-300">
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? '' : '-rotate-90'}`} /> {quiet.length} off duty
                </button>
                {open && quiet.map((p) => (
                  <button key={p.channelId} onClick={() => onGo(p.channelId)} className="flex w-full items-center gap-2.5 rounded-lg px-1 py-1 text-left text-[13px] text-neutral-400 hover:bg-white/5 hover:text-neutral-200">
                    <ShroomBot seed={hash(p.channelId)} status="off" size={22} /> <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </>
            )}
            {!h.plots.length && <p className="px-1 text-[12px] text-neutral-600">Nobody lives here yet. Move a building in from its panel.</p>}
          </section>
        );
      })}

      <button onClick={onNewHood} className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 py-2 text-[13px] text-neutral-400 hover:border-violet-400/50 hover:text-neutral-100">
        <Plus className="h-4 w-4" /> New neighborhood
      </button>

      {plots.every((p) => p.bot.status === 'off') && hires.length > 0 && (
        <div className="mt-4 rounded-xl bg-white/[0.04] p-3">
          <p className="text-[12px] leading-relaxed text-neutral-400">None of your bots are working yet. Put one to work and it reads its channel, does the work, and comes to Town Hall when it needs you. Here’s where one would help most:</p>
          <div className="mt-2 space-y-1.5">
            {hires.map((p) => (
              <div key={p.channelId} className="flex items-center gap-2">
                <ShroomBot seed={hash(p.channelId)} size={22} />
                <button onClick={() => onGo(p.channelId)} className="min-w-0 flex-1 truncate text-left text-[13px] text-neutral-200 hover:text-white">{p.name}</button>
                <button disabled={busy !== null} onClick={() => onHire(p.channelId)} className="flex-shrink-0 rounded-full bg-violet-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-violet-500 disabled:opacity-50">
                  {busy === `on:${p.channelId}` ? 'Starting…' : 'Put to work'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Feed({ data, onGo }: { data: CityData; onGo(id: string): void }) {
  // When the data was made stands in for now, so the list renders the same every time.
  const now = data.feed[0]?.at ?? 0;
  return (
    <div>
      <div className="mb-3 flex items-baseline gap-2 pr-8">
        <h2 className="text-[15px] font-semibold">What’s happening</h2>
        <span className="text-[11px] text-neutral-500">{data.done.bots} by bots · {data.done.shrooms} by shrooms · {data.done.you} by you today</span>
      </div>
      {!data.feed.length && <p className="text-[13px] text-neutral-500">Quiet so far.</p>}
      <ul className="space-y-2.5">
        {data.feed.slice(0, 60).map((f, i) => {
          const where = f.channelId ? data.names[f.channelId] : null;
          const today = now - f.at < 20 * 3600_000 && new Date(now).getDate() === new Date(f.at).getDate();
          return (
            <li key={i} className="flex gap-2.5 text-[13px] leading-snug">
              <span className="w-12 flex-shrink-0 pt-0.5 font-mono text-[10px] text-neutral-600">{today ? clock(f.at) : day(f.at)}</span>
              <span className={`mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full ${FEED_DOT[f.kind] ?? 'bg-neutral-500'}`} />
              <span className="min-w-0 text-neutral-300">
                {where && f.kind !== 'you' && f.kind !== 'in' && <button onClick={() => onGo(f.channelId!)} className="mr-1 font-medium text-neutral-100 hover:text-violet-300">{where}</button>}
                {f.text}
                {where && (f.kind === 'you' || f.kind === 'in') && <> · <button onClick={() => onGo(f.channelId!)} className="text-neutral-100 hover:text-violet-300">{where}</button></>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlotPanel({ p, data, approvals, busy, onOn, onOff, onRun, onDecide, onBoard, onMove, onNewHood, onGo, onTalk, onRelocate, onEnter }: {
  p: CityPlot;
  data: CityData;
  approvals: Approval[];
  busy: string | null;
  onOn(): void;
  onOff(): void;
  onRun(): void;
  onDecide(id: string, ok: boolean, extra?: { reason?: string; modelId?: string }): void;
  onBoard(): void;
  onMove(folderId: string | null): void;
  onNewHood(): void;
  onGo(id: string): void;
  onTalk(): void;
  onRelocate(): void;
  onEnter(): void;
}) {
  const maxCol = Math.max(1, ...p.columns.map((c) => c.cards));
  const s = STATUS[p.bot.status];
  const neighbors = p.folderId ? data.plots.filter((x) => x.folderId === p.folderId && x.channelId !== p.channelId) : [];
  return (
    <div>
      <p className="pr-8 text-[11px] uppercase tracking-wider text-neutral-500">{p.kind} · {p.district}</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold leading-tight text-neutral-50">{p.name}</h3>
      {p.description && <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-neutral-400">{p.description}</p>}
      {p.yourTime && (
        <p className="mt-2 flex items-center gap-2 rounded-lg bg-yellow-400/10 px-2.5 py-1.5 text-[12px] text-yellow-100">
          <span className="h-2 w-2 flex-shrink-0 rounded-full bg-yellow-300" />
          You spent {minutes(p.yourTime.minutes)} here in the last day{p.yourTime.mode ? `, mostly ${p.yourTime.mode}` : ''}.
          <span className="ml-auto text-[10px] text-yellow-200/60">Kanwatch</span>
        </p>
      )}
      {p.attentionWhy && (
        <p className="mt-2 flex gap-2 text-[13px] leading-relaxed text-neutral-300">
          <KanthinkIcon size={14} className="mt-0.5 flex-shrink-0 text-violet-400" />
          <span><span className="text-neutral-500">{p.attention === 'muted' ? 'Muted' : p.attention === 'quiet' ? 'Quiet' : 'Active'}.</span> {p.attentionWhy}</span>
        </p>
      )}

      {/* Walk in: every column is a room. */}
      <button onClick={onEnter} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-3 py-2.5 text-[14px] font-semibold text-white shadow-lg hover:bg-violet-500">
        <DoorOpen className="h-4 w-4" /> Go inside
      </button>

      {/* The board, right here. */}
      <button onClick={onBoard} className="group mt-3 block w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left hover:border-violet-400/50">
        <span className="flex items-center justify-between">
          <span className="text-[13px] font-medium text-neutral-100">Open the board <span className="text-neutral-500">· {p.cards} card{p.cards === 1 ? '' : 's'}</span></span>
          <ArrowUpRight className="h-4 w-4 text-neutral-500 group-hover:text-violet-300" />
        </span>
        {p.columns.length > 0 && (
          <span className="mt-2 block space-y-1">
            {p.columns.slice(0, 6).map((c) => (
              <span key={c.name} className="flex items-center gap-2 text-[12px]">
                <span className="w-24 flex-shrink-0 truncate text-neutral-400">{c.name}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5"><span className="block h-full rounded-full bg-violet-500/70" style={{ width: `${(c.cards / maxCol) * 100}%` }} /></span>
                <span className="w-6 text-right tabular-nums text-neutral-500">{c.cards}</span>
              </span>
            ))}
          </span>
        )}
      </button>

      {p.building && <p className="mt-3 rounded-xl bg-sky-500/10 px-3 py-2 text-[13px] text-sky-200">The crane’s up: building {p.building}.</p>}

      {/* Its bot. */}
      <div className="mt-3 rounded-xl border border-white/10 p-3">
        <div className="flex items-center gap-2.5">
          <ShroomBot seed={hash(p.channelId)} status={p.bot.status} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-neutral-200">{p.resident.name}</p>
            <p className="text-[12px] text-neutral-500">{p.bot.on ? `Works every ${p.bot.everyHours}h${p.bot.lastRunAt ? ` · last ran ${ago(p.bot.lastRunAt)}` : ''}${p.bot.nextRunAt ? ` · next ${nextAt(p.bot.nextRunAt)}` : ''}` : 'Lives here, off duty. Put it to work and it runs the channel on its own.'}</p>
          </div>
          <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] ${s.pill}`}>{s.label}</span>
        </div>
        {p.bot.status === 'working' && p.bot.doing && <p className="mt-2 flex items-center gap-2 text-[13px] text-emerald-200"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {p.bot.doing}</p>}
        {p.bot.lastSummary && p.bot.status !== 'working' && <p className="mt-2 text-[13px] leading-relaxed text-neutral-300">“{p.bot.lastSummary}”</p>}
        {p.bot.asks.map((a, i) => <p key={i} className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[13px] text-amber-100">{a}</p>)}
        {p.fixed && <p className="mt-2 text-[12px] text-neutral-500">Kan leaves this one’s layout alone: {p.fixed}.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={onTalk} className="flex items-center gap-1.5 rounded-full border border-violet-400/40 px-3.5 py-1.5 text-xs font-medium text-violet-100 hover:bg-violet-500/15">
            <MessageCircle className="h-3.5 w-3.5" /> Talk to {p.resident.name}
          </button>
          {!p.bot.on ? (
            <button disabled={busy !== null} onClick={onOn} className="rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50">
              {busy?.startsWith('on:') ? 'Getting to work…' : 'Put it to work'}
            </button>
          ) : (
            <>
              <button disabled={busy !== null || p.bot.status === 'working'} onClick={onRun} className="flex items-center gap-1.5 rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50">
                {busy?.startsWith('run:') ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Send to work
              </button>
              <button disabled={busy !== null} onClick={onOff} className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-neutral-400 hover:bg-white/5">Give it the day off</button>
            </>
          )}
          <Link href={`/prototypes/kan/bots?channel=${p.channelId}`} className="flex items-center gap-1 rounded-full px-2 py-1.5 text-xs text-neutral-500 hover:text-neutral-200">Its log <ArrowUpRight className="h-3 w-3" /></Link>
        </div>
        {!p.bot.on && <p className="mt-2 text-[11px] text-neutral-600">A run costs about $0.10–$0.30 and comes out of its daily budget.</p>}
      </div>

      {approvals.map((a) => <ApprovalRow key={a.id} a={a} busy={busy} onDecide={onDecide} />)}

      {/* Its neighborhood: who its bot may help, and where it could move. */}
      <div className="mt-3 rounded-xl border border-white/10 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-neutral-200">Neighborhood</p>
          <select
            value={p.folderId ?? ''}
            disabled={busy !== null}
            onChange={(e) => { if (e.target.value === '__new') onNewHood(); else onMove(e.target.value || null); }}
            className="max-w-[60%] rounded-lg border border-white/10 bg-neutral-900 px-2 py-1 text-[13px] text-neutral-200"
          >
            <option value="">Downtown</option>
            {data.neighborhoods.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            <option value="__new">New neighborhood…</option>
          </select>
        </div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-neutral-500">
          {p.folderId
            ? neighbors.length ? 'Its bot can help these neighbors, and nobody outside this neighborhood:' : 'Nobody else lives here yet. Bots in a neighborhood help each other.'
            : 'Downtown bots keep to their own channel. Put it in a neighborhood to let it help its neighbors.'}
        </p>
        {neighbors.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {neighbors.map((n) => (
              <button key={n.channelId} onClick={() => onGo(n.channelId)} className="flex items-center gap-1.5 rounded-full bg-white/5 py-0.5 pl-0.5 pr-2.5 text-[12px] text-neutral-300 hover:bg-white/10">
                <ShroomBot seed={hash(n.channelId)} status={n.bot.status} size={20} /> {n.name}
              </button>
            ))}
          </div>
        )}
        <button onClick={onRelocate} className="mt-2.5 flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs text-neutral-300 hover:bg-white/5">
          <MoveIcon className="h-3.5 w-3.5" /> Move this building
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat n={p.apps} label={p.apps === 1 ? 'app' : 'apps'} />
        <Stat n={p.shrooms.length} label={p.shrooms.length === 1 ? 'shroom' : 'shrooms'} />
        <Stat n={p.lastActivityAt ? ago(p.lastActivityAt).replace(' ago', '') : '—'} label="last touched" />
      </div>

      {p.recentCards.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-[11px] uppercase tracking-wider text-neutral-500">Lately</p>
          <ul className="space-y-1.5">
            {p.recentCards.map((c) => (
              <li key={c.id}>
                <button onClick={onBoard} className="text-left text-[13px] leading-snug hover:text-white">
                  <span className="text-neutral-200">{c.title}</span>
                  <span className="text-neutral-600"> · {c.column}{c.byKan ? ' · by Kan' : ''} · {ago(c.at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {p.shrooms.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-[11px] uppercase tracking-wider text-neutral-500">Shrooms in the yard</p>
          <ul className="space-y-1">
            {p.shrooms.map((sh) => (
              <li key={sh.id} className="flex items-center gap-2 text-[13px]">
                <span className={`h-2 w-2 rounded-full ${sh.automatic ? 'bg-pink-400' : 'bg-neutral-600'}`} />
                <span className="min-w-0 flex-1 truncate text-neutral-300">{sh.title}</span>
                <span className="text-[11px] text-neutral-600">{sh.lastRanAt ? `ran ${ago(sh.lastRanAt)}` : sh.automatic ? 'automatic' : 'on demand'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Someone to have over: neighbors first, then everyone else in town. */
function InvitePanel({ host, plots, here, onInvite }: { host: CityPlot; plots: CityPlot[]; here: string[]; onInvite(id: string): void }) {
  const others = plots.filter((p) => p.channelId !== host.channelId);
  const neighbors = host.folderId ? others.filter((p) => p.folderId === host.folderId) : [];
  const rest = others.filter((p) => !neighbors.includes(p)).sort((a, b) => a.resident.name.localeCompare(b.resident.name));
  const row = (p: CityPlot) => (
    <li key={p.channelId} className="flex items-center gap-2.5 py-1">
      <ShroomBot seed={hash(p.channelId)} status={p.bot.status} size={28} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-neutral-100">{p.resident.name}</span>
        <span className="block truncate text-[11px] text-neutral-500">from {p.name}</span>
      </span>
      {here.includes(p.channelId)
        ? <span className="flex-shrink-0 text-[11px] text-emerald-300">Here</span>
        : <button onClick={() => onInvite(p.channelId)} className="flex-shrink-0 rounded-full bg-violet-600 px-3 py-1 text-[12px] font-medium text-white hover:bg-violet-500">Invite</button>}
    </li>
  );
  return (
    <div>
      <p className="pr-8 text-[11px] uppercase tracking-wider text-neutral-500">Have someone over</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold leading-tight text-neutral-50">Invite a bot into {host.name}</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">They come in the front door and find you. Tap them to talk, here among {host.resident.name}’s things.</p>
      {neighbors.length > 0 && (
        <>
          <p className="mb-1 mt-3 text-[11px] uppercase tracking-wider text-neutral-500">Neighbors</p>
          <ul>{neighbors.map(row)}</ul>
        </>
      )}
      <p className="mb-1 mt-3 text-[11px] uppercase tracking-wider text-neutral-500">{neighbors.length ? 'Around town' : 'Everyone in town'}</p>
      <ul>{rest.map(row)}</ul>
    </div>
  );
}

function ApprovalRow({ a, busy, onDecide, showWhere, compact }: {
  a: Approval; busy: string | null;
  onDecide: (id: string, ok: boolean, extra?: { reason?: string; modelId?: string }) => void;
  showWhere?: boolean;
  /** Pinned in the bot's chat: tighter, so the conversation keeps the room. */
  compact?: boolean;
}) {
  const [modelId, setModelId] = useState(a.modelId ?? a.models[0]?.id ?? '');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const m = a.models.find((x) => x.id === modelId);
  const likely = m ? `$${m.likelyUsd.toFixed(2)}` : usd(a.likelyMillicents);
  const most = m ? `$${m.maxUsd.toFixed(2)}` : usd(a.maxMillicents);
  const mine = busy === `ap:${a.id}`;
  if (a.kind === 'use_app') return <OfferRow a={a} busy={busy} mine={mine} onDecide={onDecide} showWhere={showWhere} compact={compact} />;
  return (
    <div className={`${compact ? 'mt-2' : 'mt-3'} rounded-xl border border-amber-500/40 bg-amber-500/5 p-3`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">{showWhere ? `${a.channelName} needs you` : 'Needs you'}</p>
      <p className="mt-1 text-[14px] font-medium text-neutral-100">Can I build “{a.title}”?</p>
      {a.purpose && <p className="mt-1 text-[13px] leading-relaxed text-neutral-400">{a.purpose}</p>}
      {a.models.length > 0 && (
        <select value={modelId} onChange={(e) => setModelId(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-neutral-900 px-2 py-1.5 text-[13px] text-neutral-200">
          {a.models.map((x) => <option key={x.id} value={x.id}>{x.label} · about ${x.likelyUsd.toFixed(2)}</option>)}
        </select>
      )}
      <p className="mt-1.5 text-[12px] text-neutral-500">Likely {likely}, at most {most}.</p>
      {rejecting ? (
        <div className="mt-2">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why not? The bot reads this next time." rows={2} className="w-full rounded-lg border border-white/10 bg-neutral-900 px-2.5 py-2 text-[13px] text-neutral-100 placeholder:text-neutral-600" />
          <div className="mt-2 flex gap-2">
            <button disabled={busy !== null} onClick={() => onDecide(a.id, false, { reason })} className="rounded-full bg-neutral-800 px-3.5 py-1.5 text-xs text-neutral-100 hover:bg-neutral-700 disabled:opacity-50">{mine ? 'Saving…' : 'Pass on it'}</button>
            <button onClick={() => setRejecting(false)} className="px-2 text-xs text-neutral-500">Back</button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex gap-2">
          <button disabled={busy !== null} onClick={() => onDecide(a.id, true, modelId && modelId !== a.modelId ? { modelId } : {})} className="rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-amber-400 disabled:opacity-50">{mine ? 'Approving…' : 'Build it'}</button>
          <button disabled={busy !== null} onClick={() => setRejecting(true)} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-300 hover:bg-white/5">Not now</button>
        </div>
      )}
    </div>
  );
}

/** A bot offering to run an app it already has, on something you shared or said. Free; yes opens it. */
function OfferRow({ a, busy, mine, onDecide, showWhere, compact }: { a: Approval; busy: string | null; mine: boolean; onDecide: (id: string, ok: boolean, extra?: { reason?: string }) => void; showWhere?: boolean; compact?: boolean }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className={`${compact ? 'mt-2' : 'mt-3'} rounded-xl border border-violet-400/40 bg-violet-500/[0.07] p-3`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">{showWhere ? `${a.channelName} offers` : 'An idea for you'}{a.app ? ` · ${a.app.title}` : ''}</p>
      <p className="mt-1 text-[14px] font-medium text-neutral-100">{a.title}</p>
      {a.purpose && <p className="mt-1 text-[13px] leading-relaxed text-neutral-400">{a.purpose}</p>}
      {rejecting ? (
        <div className="mt-2">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What wasn’t interesting? It’ll offer less of that." rows={2} className="w-full rounded-lg border border-white/10 bg-neutral-900 px-2.5 py-2 text-[13px] text-neutral-100 placeholder:text-neutral-600" />
          <div className="mt-2 flex gap-2">
            <button disabled={busy !== null} onClick={() => onDecide(a.id, false, { reason })} className="rounded-full bg-neutral-800 px-3.5 py-1.5 text-xs text-neutral-100 hover:bg-neutral-700 disabled:opacity-50">{mine ? 'Saving…' : 'Not interested'}</button>
            <button onClick={() => setRejecting(false)} className="px-2 text-xs text-neutral-500">Back</button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex gap-2">
          <button disabled={busy !== null || !a.app} onClick={() => onDecide(a.id, true)} className="flex items-center gap-1.5 rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"><Play className="h-3.5 w-3.5" /> Open it</button>
          <button disabled={busy !== null} onClick={() => setRejecting(true)} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-300 hover:bg-white/5">Not interested</button>
        </div>
      )}
    </div>
  );
}

type TopicRole = 'help' | 'aware' | 'hands_off';
const CHANGE_TITLE = { start: 'New space:', reshape: 'Rework', quiet: 'Quiet', mute: 'Fade out', wake: 'Wake up', keep: '' } as const;

/** Telling Kan what something is and the part it plays: a few answers, and a line in your own words if they want. */
function TopicReply({ name, busy, onSave, onCancel, choices, compact }: {
  name: string;
  busy: boolean;
  onSave: (role: TopicRole, note: string) => void;
  onCancel?: () => void;
  choices: { role: TopicRole; label: string }[];
  /** Small chips, with the note field behind “Add a note”. */
  compact?: boolean;
}) {
  const [note, setNote] = useState('');
  const [writing, setWriting] = useState(!compact);
  const chip = compact ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-xs';
  return (
    <div className={compact ? 'mt-1.5' : 'mt-2'}>
      {writing && <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} autoFocus={compact} placeholder={`Tell Kan about ${name} (optional): what it is, where you work on it…`} className="mb-1.5 w-full rounded-lg border border-white/10 bg-neutral-900 px-2.5 py-2 text-[13px] text-neutral-100 placeholder:text-neutral-600" />}
      <div className="flex flex-wrap items-center gap-1.5">
        {choices.map((c) => (
          <button key={c.role} disabled={busy} onClick={() => onSave(c.role, note)} className={`rounded-full border border-white/15 text-neutral-200 hover:bg-white/5 disabled:opacity-50 ${chip}`}>{c.label}</button>
        ))}
        {!writing && <button onClick={() => setWriting(true)} className="px-1.5 text-[12px] text-violet-300 hover:text-violet-200">Add a note</button>}
        {onCancel && <button onClick={onCancel} className="px-1.5 text-[12px] text-neutral-500 hover:text-neutral-300">Cancel</button>}
      </div>
    </div>
  );
}

/** What Kan noticed, then its plan one card at a time: each says what yes does, and why. */
function PlanCard({ pass, busy, onStep, onDismiss, onRemember, onAsk }: {
  pass: NonNullable<CityData['townHall']['pass']>;
  busy: string | null;
  onStep: (id: string, kind: 'area' | 'filing', key: string, ok: boolean) => void;
  onDismiss: (id: string) => void;
  onRemember: (name: string, role: TopicRole, note: string) => void;
  onAsk: (prompt: string, prefill?: boolean) => void;
}) {
  const [more, setMore] = useState(false);
  const [pushBack, setPushBack] = useState(false);
  const [allTitles, setAllTitles] = useState(false);
  // Answered cards leave the plan, so the one up front is always the next.
  const card = pass.cards[0];
  const total = pass.cards.length;
  const titles = !card ? [] : card.kind === 'area' ? card.files : card.titles;
  const shown = allTitles ? titles : titles.slice(0, 5);
  const name = !card ? '' : card.kind === 'area' ? card.name : card.to;
  const builds = card?.kind === 'area' && (card.change === 'start' || card.change === 'reshape');
  const mine = busy === 'step';
  return (
    <div className="mt-3 rounded-xl border border-violet-500/40 bg-violet-500/5 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-violet-300"><KanthinkIcon size={12} /> Kan noticed{pass.at ? <span className="font-normal normal-case tracking-normal text-neutral-500"> · {ago(pass.at)}</span> : null}</p>
      <p className={`mt-1.5 text-[13px] leading-relaxed text-neutral-300 ${more ? '' : 'line-clamp-2'}`}>{pass.note}</p>
      {pass.note.length > 120 && <button onClick={() => setMore(!more)} className="mt-0.5 text-[12px] text-violet-300 hover:text-violet-200">{more ? 'Less' : 'Read all'}</button>}

      {card ? (
        <div key={`${card.kind}:${card.key}`} className="mt-3 rounded-xl border border-white/10 bg-neutral-900/80 p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{total === 1 ? 'One thing' : `1 of ${total}`}</p>
            {total > 1 && <div className="flex gap-1">{pass.cards.slice(0, 12).map((_, i) => <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === 0 ? 'bg-violet-400' : 'bg-white/15'}`} />)}</div>}
          </div>
          {card.kind === 'area' ? (
            <>
              <p className="mt-1.5 text-[16px] font-semibold leading-snug text-neutral-50">{CHANGE_TITLE[card.change] ? `${CHANGE_TITLE[card.change]} ` : ''}{card.name}</p>
              <p className="mt-1 text-[13.5px] leading-snug text-neutral-200">{card.what}{card.files.length ? ` And files ${card.files.length === 1 ? 'one thing' : `${card.files.length} things`} into it:` : ''}</p>
            </>
          ) : (
            <>
              <p className="mt-1.5 text-[16px] font-semibold leading-snug text-neutral-50">File {titles.length === 1 ? 'this' : `these ${titles.length}`} into {card.to}</p>
              <p className="mt-1 text-[13.5px] leading-snug text-neutral-200">Things you shared or read, turned into cards there.</p>
            </>
          )}
          {titles.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {shown.map((t, i) => <li key={i} className="rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12.5px] leading-snug text-neutral-300">{t}</li>)}
              {titles.length > shown.length && <li><button onClick={() => setAllTitles(true)} className="text-[12px] text-violet-300 hover:text-violet-200">And {titles.length - shown.length} more</button></li>}
            </ul>
          )}
          {card.kind === 'area' && <p className="mt-2 text-[12px] leading-snug text-neutral-500">Why: {card.why}</p>}

          {pushBack ? (
            <TopicReply compact name={name} busy={busy !== null} onCancel={() => setPushBack(false)} onSave={(role, note) => { setPushBack(false); onRemember(name, role, note); }}
              choices={[{ role: 'aware', label: 'I build it elsewhere' }, { role: 'hands_off', label: 'Leave it out' }]} />
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button disabled={busy !== null} onClick={() => onStep(pass.id, card.kind, card.key, true)} className="rounded-full bg-violet-600 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-violet-500 disabled:opacity-50">{mine ? 'One sec…' : 'Yes'}</button>
              <button disabled={busy !== null} onClick={() => onStep(pass.id, card.kind, card.key, false)} className="rounded-full border border-white/15 px-4 py-1.5 text-[13px] text-neutral-200 hover:bg-white/5 disabled:opacity-50">Skip</button>
              {builds && <button onClick={() => setPushBack(true)} className="px-1.5 text-[12px] text-neutral-400 hover:text-neutral-200">Not mine to build</button>}
              <button onClick={() => onAsk(`About “${name}” in your plan: `, true)} className="px-1.5 text-[12px] text-neutral-400 hover:text-neutral-200">Change it</button>
            </div>
          )}
        </div>
      ) : null}

      <div className="mt-2 flex items-center justify-between">
        <p className="text-[12px] text-neutral-500">{total ? 'Nothing changes until you say yes.' : 'Nothing left to decide.'}</p>
        <button disabled={busy !== null} onClick={() => onDismiss(pass.id)} className="text-[12px] text-neutral-500 hover:text-neutral-300 disabled:opacity-50">{busy === 'dismiss' ? 'Okay…' : total > 1 ? 'Skip them all' : 'Not now'}</button>
      </div>
    </div>
  );
}

function TownHallPanel({ data, approvals, busy, onDecide, onLook, onStep, onDismiss, onRemember, onGo, onAsk }: {
  data: CityData;
  approvals: Approval[];
  busy: string | null;
  onDecide: (id: string, ok: boolean, extra?: { reason?: string; modelId?: string }) => void;
  onLook: () => void;
  onStep: (id: string, kind: 'area' | 'filing', key: string, ok: boolean) => void;
  onDismiss: (id: string) => void;
  onRemember: (name: string, role: TopicRole, note: string) => void;
  onGo: (id: string) => void;
  onAsk: (prompt: string, prefill?: boolean) => void;
}) {
  const th = data.townHall;
  const nothing = !approvals.length && !th.asks.length && !th.pass;
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-neutral-500">Town Hall · Kan’s office</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold text-neutral-50">{nothing ? 'Nothing’s waiting on you' : 'Waiting on you'}</h3>

      {th.pass && <PlanCard pass={th.pass} busy={busy} onStep={onStep} onDismiss={onDismiss} onRemember={onRemember} onAsk={onAsk} />}

      {th.pass?.questions.map((q) => (
        <div key={q.topic} className="mt-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300"><KanthinkIcon size={12} /> Kan’s curious</p>
          <p className="mt-1 text-[14px] leading-relaxed text-neutral-100">{q.ask}</p>
          <p className="mt-0.5 text-[12px] text-neutral-500">{q.why}</p>
          <TopicReply name={q.topic} busy={busy !== null} onSave={(role, note) => onRemember(q.topic, role, note)}
            choices={[{ role: 'help', label: 'Help me with it' }, { role: 'aware', label: 'Just know about it' }, { role: 'hands_off', label: 'Leave it alone' }]} />
        </div>
      ))}

      {approvals.map((a) => <ApprovalRow key={a.id} a={a} busy={busy} onDecide={onDecide} showWhere />)}

      {th.asks.map((a, i) => (
        <div key={i} className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <button onClick={() => onGo(a.channelId)} className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 hover:text-amber-200">{a.channelName} asks</button>
          <p className="mt-1 text-[13px] leading-relaxed text-neutral-200">{a.text}</p>
          <button onClick={() => onAsk(`About what the ${a.channelName} bot asked (“${a.text.slice(0, 120)}”): `, true)} className="mt-2 text-[12px] text-violet-300 hover:text-violet-200">Answer it</button>
        </div>
      ))}

      <div className="mt-4 border-t border-white/5 pt-3">
        {th.passRunning ? (
          <p className="flex items-center gap-2 text-[13px] text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" /> Kan is reading everything you’ve given it.</p>
        ) : (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-[13px] leading-relaxed text-neutral-400">Kan can look over your chats, shares and reading, and decide what to build, wake or quiet. Nothing changes until you say so.</p>
            <button disabled={busy !== null} onClick={onLook} className="flex-shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-xs text-neutral-200 hover:bg-white/5 disabled:opacity-50">{busy === 'look' ? 'Starting…' : 'Have a look'}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function ParkPanel({ plots, onGo }: { plots: CityPlot[]; onGo: (id: string) => void }) {
  const idle = plots.filter((p) => p.bot.status === 'idle');
  const quiet = plots.filter((p) => p.attention === 'quiet' || p.attention === 'muted');
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-neutral-500">Central Park</p>
      <h3 className="mt-0.5 text-[19px] font-semibold text-neutral-50">{idle.length ? `${idle.length} bot${idle.length === 1 ? '' : 's'} taking a break` : 'Nobody on a break'}</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">Bots that are on but have nothing to do until their next run hang out here, or visit their neighbors.</p>
      <ul className="mt-3 space-y-1">
        {idle.map((p) => (
          <li key={p.channelId}>
            <button onClick={() => onGo(p.channelId)} className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-[13px] text-neutral-200 hover:bg-white/5">
              <ShroomBot seed={hash(p.channelId)} status={p.bot.status} size={24} /> {p.name}
              <span className="ml-auto text-[11px] text-neutral-600">{p.bot.nextRunAt ? `back ${clock(p.bot.nextRunAt)}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {quiet.length > 0 && <p className="mt-3 text-[12px] text-neutral-500">{quiet.length} building{quiet.length === 1 ? ' is' : 's are'} quiet or muted on the edge of town.</p>}
    </div>
  );
}

const KIND_LABEL: Record<CityData['field'][number]['kind'], string> = { app: 'An app idea', family: 'For the family', recreate: 'Something to recreate', learn: 'Something to learn', other: 'An idea' };

/** One sprout: what it would grow up into, what it grew from, and what you can do with it. */
function SproutPanel({ s, busy, onWater, onPull, onBloom, onAsk, onField }: {
  s: CityData['field'][number] | null; busy: boolean; onWater(text: string): void; onPull(why: string): void; onBloom(name: string): void; onAsk(prompt: string): void; onField(): void;
}) {
  const [thought, setThought] = useState('');
  const [pulling, setPulling] = useState(false);
  const [why, setWhy] = useState('');
  if (!s) return <div><p className="text-[13px] text-neutral-400">That one has left the field.</p><button onClick={onField} className="mt-3 rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-200 hover:bg-white/5">See the field</button></div>;
  const name = s.botName || 'It';
  return (
    <div>
      <button onClick={onField} className="pr-8 text-[11px] uppercase tracking-wider text-lime-300 hover:text-lime-200">Sprout Field · {KIND_LABEL[s.kind]}</button>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold leading-tight text-neutral-50">{s.title}</h3>
      <div className="mt-2.5">
        <div className="relative h-2 rounded-full bg-white/10">
          <div className={`h-2 rounded-full ${s.ready ? 'bg-yellow-300' : 'bg-lime-400'}`} style={{ width: `${s.growth}%` }} />
          <span className="absolute -top-0.5 h-3 w-px bg-yellow-200/70" style={{ left: '70%' }} />
        </div>
        <p className="mt-1 text-[11.5px] text-neutral-500">{s.ready ? 'Grown up and ready for the big city.' : s.raining ? 'Growing: it got new rain today.' : 'Still small. Water it if you like where it’s going.'}</p>
      </div>
      <p className="mt-3 text-[13.5px] leading-relaxed text-neutral-200">{s.dream}</p>
      {s.botName && <p className="mt-1.5 text-[12.5px] text-neutral-400">It would be born as <span className="font-medium text-neutral-200">{s.botName}</span>{s.personality ? `: ${s.personality}` : ''}</p>}

      <p className="mt-4 text-[11px] uppercase tracking-wider text-neutral-500">What it grew from</p>
      <ul className="mt-1 space-y-1">
        {s.clues.map((c, i) => (
          <li key={i} className="flex gap-2 text-[12.5px] leading-snug text-neutral-300">
            {c.from === 'you' ? <Droplets className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-sky-300" /> : <SproutIcon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-lime-400/80" />}
            <span>{c.text}</span>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex gap-2">
        <input value={thought} onChange={(e) => setThought(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { onWater(thought); setThought(''); } }}
          placeholder="Add a thought: what you’d want from it" className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-[13px] text-neutral-100 placeholder:text-neutral-500 focus:border-sky-400/50 focus:outline-none" />
        <button disabled={busy} onClick={() => { onWater(thought); setThought(''); }} className="flex items-center gap-1 rounded-full bg-sky-500/20 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"><Droplets className="h-3.5 w-3.5" /> Water</button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => onBloom(name)} className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium disabled:opacity-50 ${s.ready ? 'bg-yellow-300 text-neutral-950 hover:bg-yellow-200' : 'border border-white/15 text-neutral-200 hover:bg-white/5'}`}>
          <Building2 className="h-3.5 w-3.5" /> {busy ? 'Packing its bags…' : s.ready ? 'Send it to the big city' : 'Send it early'}
        </button>
        <button onClick={() => onAsk(`Let's talk about the "${s.title}" sprout in my field. ${s.dream} What would it make first, and what would make it better?`)} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-200 hover:bg-white/5">Talk it over</button>
        {!pulling && <button onClick={() => setPulling(true)} className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs text-neutral-500 hover:bg-white/5 hover:text-neutral-300"><Shovel className="h-3.5 w-3.5" /> Pull it</button>}
      </div>
      {pulling && (
        <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[12.5px] text-neutral-300">Pull it like a weed. Why? (optional, and Kan learns from it)</p>
          <input value={why} onChange={(e) => setWhy(e.target.value)} autoFocus placeholder="e.g. not my thing, too much like work" className="mt-2 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[13px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none" />
          <div className="mt-2 flex gap-2">
            <button disabled={busy} onClick={() => onPull(why)} className="rounded-full bg-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-900 hover:bg-white disabled:opacity-50">Pull it</button>
            <button onClick={() => setPulling(false)} className="rounded-full px-3 py-1.5 text-xs text-neutral-400 hover:text-neutral-200">Keep it</button>
          </div>
        </div>
      )}
      {!s.ready && <p className="mt-3 text-[11.5px] leading-relaxed text-neutral-600">Sent to the city, it’s born as a bot with its own building, works a day at a time on a 60¢ daily budget, and starts right away.</p>}
    </div>
  );
}

/** The whole field: everything growing, biggest first. */
function FieldPanel({ field, walking, onPick, onWalk }: { field: CityData['field']; walking: boolean; onPick(id: string): void; onWalk(): void }) {
  const rows = [...field].sort((a, b) => b.growth - a.growth);
  return (
    <div>
      <p className="pr-8 text-[11px] uppercase tracking-wider text-lime-300">Out past town</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold text-neutral-50">Sprout Field</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">Ideas Kan plants from what you share, say and read, outside your day job. Rain means one grew today. Water the ones you like, pull the weeds, and when one grows up it moves to the big city as a bot of its own.</p>
      <div className="mt-3 space-y-1.5">
        {rows.map((s) => (
          <button key={s.id} onClick={() => onPick(s.id)} className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left hover:bg-white/[0.06]">
            <SproutIcon className={`h-4 w-4 flex-shrink-0 ${s.ready ? 'text-yellow-300' : 'text-lime-400'}`} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium text-neutral-100">{s.title}</span>
              <span className="block truncate text-[12px] text-neutral-500">{s.ready ? 'Ready for the city' : s.raining ? 'Growing' : 'Sprouting'}{s.botName ? ` · ${s.botName}` : ''}</span>
            </span>
            <span className="h-1.5 w-14 flex-shrink-0 rounded-full bg-white/10"><span className={`block h-1.5 rounded-full ${s.ready ? 'bg-yellow-300' : 'bg-lime-400'}`} style={{ width: `${s.growth}%` }} /></span>
          </button>
        ))}
        {!rows.length && <p className="text-[13px] text-neutral-500">Nothing growing yet.</p>}
      </div>
      <button disabled={walking} onClick={onWalk} className="mt-3 flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-200 hover:bg-white/5 disabled:opacity-50">
        {walking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SproutIcon className="h-3.5 w-3.5" />} {walking ? 'Kan is walking the field…' : 'Have Kan walk the field now'}
      </button>
    </div>
  );
}

function ProposalPanel({ data, name, busy, onBuild, onAsk }: { data: CityData; name: string; busy: string | null; onBuild: (passId: string, name: string) => void; onAsk: (prompt: string) => void }) {
  const p = data.proposals.find((x) => x.name === name);
  const pass = data.townHall.pass;
  if (!p) return <p className="text-[13px] text-neutral-400">That plan has moved on.</p>;
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-violet-300">Kan wants to build</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold text-neutral-50">{p.name}</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-300">{p.why}</p>
      {p.columns.length > 0 && <p className="mt-2 text-[12px] text-neutral-500">{p.columns.join(' → ')}</p>}
      <p className="mt-3 text-[12px] leading-relaxed text-neutral-500">Kan proposed this from what you’ve been sharing, saying and reading. Building it starts the channel and files what Kan meant to put there. The rest of Kan’s plan keeps waiting at Town Hall.</p>
      {pass && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button disabled={busy !== null} onClick={() => onBuild(pass.id, p.name)} className="rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50">{busy === 'apply' ? 'Building…' : 'Build it'}</button>
          <button onClick={() => onAsk(`Tell me more about the ${p.name} channel you want to start. What would go in it?`)} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-200 hover:bg-white/5">Talk it over</button>
        </div>
      )}
    </div>
  );
}

/** How an app makes (or doesn't make) money, as a pill. */
function tierOf(app: CityData['apps'][number]) {
  return app.tier === 'earning'
    ? { label: 'Making money', cls: 'bg-yellow-400 text-neutral-950', Icon: CircleDollarSign }
    : app.tier === 'selling' ? { label: 'For sale', cls: 'bg-fuchsia-500/20 text-fuchsia-200 ring-1 ring-fuchsia-400/50', Icon: CircleDollarSign }
    : { label: 'Free', cls: 'bg-white/10 text-neutral-300', Icon: Sparkles };
}

function AppPanel({ app, channel, onOpen, onFull, onEdit, onAsk }: { app: CityData['apps'][number]; channel: string; onOpen(): void; onFull(): void; onEdit(): void; onAsk(prompt: string, prefill?: boolean): void }) {
  const tier = tierOf(app);
  return (
    <div>
      <p className="pr-8 text-[11px] uppercase tracking-wider text-neutral-500">The Market · from {channel}</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold leading-tight text-neutral-50">{app.title}</h3>
      <span className={`mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${tier.cls}`}><tier.Icon className="h-3.5 w-3.5" /> {tier.label}</span>
      {app.tagline && <p className="mt-2 text-[13px] leading-relaxed text-neutral-400">{app.tagline}</p>}
      {app.thumbnail && (
        <button onClick={onOpen} className="mt-3 block w-full overflow-hidden rounded-xl border border-white/10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={app.thumbnail} alt="" className="aspect-video w-full object-cover" />
        </button>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat n={app.earnedCents ? `$${Math.round(app.earnedCents / 100).toLocaleString()}` : '—'} label="earned" />
        <Stat n={app.price ?? 'Free'} label="price" />
        <Stat n={app.people || app.views} label={app.people ? 'people' : 'views'} />
      </div>
      <div className="mt-3 flex gap-2">
        <button onClick={onOpen} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2.5 text-[14px] font-semibold text-white hover:bg-violet-500"><Play className="h-4 w-4" /> Play</button>
        <button onClick={onEdit} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 px-3.5 py-2.5 text-[14px] font-medium text-neutral-100 hover:bg-white/5"><Pencil className="h-4 w-4" /> Edit</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-[13px] text-neutral-400">
        <button onClick={onFull} className="flex items-center gap-1 py-1 hover:text-neutral-100"><Maximize2 className="h-3.5 w-3.5" /> Full screen</button>
        <button onClick={() => onAsk(`About the app “${app.title}”: `, true)} className="py-1 hover:text-neutral-100">Ask Kan</button>
        {app.tier !== 'earning' && (
          <button onClick={() => onAsk(`How could the app “${app.title}” start making money? Look at it and its channel and give me the one best move.`)} className="py-1 hover:text-neutral-100">How could it earn?</button>
        )}
        <a href={app.editHref} className="py-1 hover:text-neutral-100">Open its card</a>
      </div>
      {!app.isPublic && <p className="mt-2 text-[11px] text-neutral-600">Not published yet, so only you can go in.</p>}
    </div>
  );
}

/** An app playing in the drawer, the city still there beside it. */
function AppPlayer({ app, onBack, onEdit, onFull }: { app: CityData['apps'][number]; onBack(): void; onEdit(): void; onFull(): void }) {
  const draft = isDraft(app.href);
  const tier = tierOf(app);
  return (
    <div className="-m-4 flex min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-white/10 py-2 pl-2 pr-12">
        <button onClick={onBack} title="Details" className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[12px] text-neutral-400 hover:bg-white/10 hover:text-white"><ChevronLeft className="h-4 w-4" /> Details</button>
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-neutral-100">{app.title}</span>
        {/* How it's priced, at a glance; tap it for the details. */}
        <button onClick={onBack} className={`flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${tier.cls}`}>
          <tier.Icon className="h-3 w-3" /> {app.price ?? tier.label}
        </button>
        {/* A draft has Edit in its own bar; a published app opens its draft to edit. */}
        {!draft && <button onClick={onEdit} className="flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[12px] text-neutral-300 hover:bg-white/10 hover:text-white"><Pencil className="h-3.5 w-3.5" /> Edit</button>}
        <button onClick={onFull} title="Full screen" className="flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[12px] text-neutral-400 hover:bg-white/10 hover:text-white"><Maximize2 className="h-3.5 w-3.5" /></button>
      </div>
      <iframe src={draft ? withParam(app.href, 'embed') : app.href} title={app.title} className="min-h-0 w-full flex-1 bg-white" allow="clipboard-write; microphone; camera" />
    </div>
  );
}

/** The owner's draft page, which draws its own bar (Edit, ⋯). */
const isDraft = (href: string) => href.startsWith('/play/preview/');
const withParam = (href: string, key: string) => `${href}${href.includes('?') ? '&' : '?'}${key}=1`;

function ArrivalsPanel({ data, running, onSort }: { data: CityData; running: boolean; onSort: () => void }) {
  const a = data.arrivals;
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-orange-300"><Package className="h-3.5 w-3.5" /> At Town Hall</p>
      <h3 className="mt-0.5 pr-8 text-[19px] font-semibold text-neutral-50">{a.count ? `${a.count} new thing${a.count === 1 ? '' : 's'} for Kan` : 'Nothing new yet'}</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">
        Everything you shared, said, noted or read since Kan last looked{a.since ? ` (${ago(a.since)})` : ''}. Kan sorts it into the city: filing things where they belong, and proposing new buildings when something keeps coming up.
      </p>
      {Object.keys(a.kinds).length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {Object.entries(a.kinds).map(([k, n]) => <span key={k} className="rounded-full bg-white/5 px-2.5 py-0.5 text-[12px] text-neutral-300">{n} {ARRIVAL_KIND[k] ?? k}</span>)}
        </div>
      )}
      <ul className="mt-3 space-y-2">
        {a.recent.map((r, i) => (
          <li key={i} className="flex gap-2 text-[13px] leading-snug">
            <Inbox className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-orange-300/80" />
            <span className="min-w-0 text-neutral-300"><span className="text-neutral-500">{ARRIVAL_KIND[r.kind] ?? r.kind} · </span>{r.text}</span>
          </li>
        ))}
      </ul>
      <button disabled={running || !a.count} onClick={onSort} className="mt-4 rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50">
        {running ? 'Kan is sorting…' : 'Have Kan sort them'}
      </button>
      <p className="mt-2 text-[11px] text-neutral-600">Sorting costs about 20¢. Kan also does it on its own when things pile up, at most twice a day. It only proposes; nothing changes until you say so.</p>
    </div>
  );
}

function FreePanel({ running, onAsk }: { running: boolean; onAsk: (prompt: string, prefill?: boolean) => void }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-neutral-500">Free lot</p>
      <h3 className="mt-0.5 text-[19px] font-semibold text-neutral-50">Room to grow</h3>
      <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">The city has no edge. Every channel you make goes up here, and when Kan sees something keep coming up in what you talk about, save and read, it proposes a building for it.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => onAsk('Start a new channel for ', true)} className="rounded-full bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500">Build something here</button>
        <button disabled={running} onClick={() => onAsk('Sort what came in since you last looked.')} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-neutral-200 hover:bg-white/5 disabled:opacity-50">{running ? 'Kan is looking…' : 'What should go here?'}</button>
      </div>
    </div>
  );
}

// Labels float over the canvas; they're plain DOM so they stay sharp.
const LABEL_CSS = `
.no-scrollbar { scrollbar-width: none; } .no-scrollbar::-webkit-scrollbar { display: none; }
.kc-labels > * { position: absolute; left: 0; top: 0; will-change: transform; }
.kc-label { pointer-events: auto; cursor: pointer; display: flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 4px 10px 4px 8px; border-radius: 999px; background: rgba(255,255,255,0.94); color: #1c1b22;
  font: 600 12px/1.2 ui-sans-serif, system-ui, sans-serif; box-shadow: 0 2px 10px rgba(20,10,40,0.25); transition: background .15s; }
.kc-label:hover, .kc-label[data-selected="1"] { background: #fff; box-shadow: 0 0 0 2px #a78bfa, 0 4px 14px rgba(20,10,40,0.35); }
.kc-label[data-muted="1"] { background: rgba(220,218,228,0.75); color: #5b5866; font-weight: 500; }
/* A building with nothing going on: just its name, printed on the map. */
.kc-label[data-quiet="1"] { background: none; box-shadow: none; padding: 2px 4px; color: #fff; font-weight: 600; font-size: 11.5px;
  text-shadow: 0 1px 2px rgba(10,5,25,.9), 0 0 8px rgba(10,5,25,.55); }
.kc-label[data-quiet="1"][data-muted="1"] { color: rgba(255,255,255,.7); }
.kc-label[data-quiet="1"]:hover { background: rgba(255,255,255,.94); color: #1c1b22; text-shadow: none; box-shadow: 0 0 0 2px #a78bfa, 0 4px 14px rgba(20,10,40,0.35); }
.kc-label .kc-dot { display: none; }
.kc-bot { padding: 2px 8px 2px 6px; font-size: 11px; background: rgba(20,18,30,0.8); color: #f4f2ff; }
.kc-bot .kc-dot { display: block; width: 7px; height: 7px; border-radius: 99px; background: var(--dot, #8b5cf6); }
.kc-kan { padding: 2px 8px; font-size: 11px; background: #7c3aed; color: #fff; }
.kc-townhall { background: #fff; color: #5b21b6; font-size: 13px; }
.kc-park { background: rgba(255,255,255,0.85); color: #276749; }
.kc-arrivals { background: #fff1e0; color: #9a3412; font-size: 11px; padding: 3px 9px; }
.kc-badge { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 99px; display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; color: #fff; background: #8b5cf6; }
.kc-badge[data-tone="needs"] { background: #f59e0b; }
.kc-badge[data-tone="working"] { background: transparent; color: #10b981; font-size: 14px; min-width: 0; padding: 0; }
.kc-badge[data-tone="building"] { background: transparent; color: #0ea5e9; font-size: 12px; min-width: 0; padding: 0; }
.kc-app { font-size: 11px; padding: 3px 9px 3px 8px; background: rgba(20,13,34,0.88); color: #fdf4ff; box-shadow: 0 0 0 1px rgba(255,60,172,.5), 0 4px 14px rgba(255,60,172,.25); }
.kc-app[data-tier="earning"] { background: #fff4cc; color: #6b4300; box-shadow: 0 0 0 2px #ffcc33, 0 4px 18px rgba(255,190,40,.55); }
.kc-field { background: #3f2d1f; color: #d9f99d; font-size: 12px; letter-spacing: .1em; text-transform: uppercase; box-shadow: 0 0 0 2px #84cc16, 0 4px 18px rgba(132,204,22,.35); }
.kc-sprout { font-size: 11.5px; }
.kc-badge[data-tone="ready"] { background: #facc15; color: #422006; padding: 0 7px; }
.kc-badge[data-tone="rain"] { background: #3b82f6; padding: 0 7px; }
.kc-games { background: #1a0f2e; color: #ffd23f; font-size: 12px; letter-spacing: .1em; text-transform: uppercase; box-shadow: 0 0 0 2px #22c55e, 0 4px 18px rgba(34,197,94,.4); }
.kc-game { background: #fff; color: #14532d; font-size: 12px; box-shadow: 0 0 0 2px #86efac, 0 4px 14px rgba(20,10,40,0.3); }
.kc-zoo { background: #065f46; color: #fef3c7; font-size: 12px; letter-spacing: .08em; text-transform: uppercase; box-shadow: 0 0 0 2px #facc15, 0 4px 18px rgba(250,204,21,.4); }
.kc-strip { background: #1a0f2e; color: #ffd23f; font-size: 12px; letter-spacing: .1em; text-transform: uppercase; box-shadow: 0 0 0 2px #ff3cac, 0 4px 18px rgba(255,60,172,.45); }
.kc-badge[data-tone="gold"] { background: #ffcc33; color: #5a3a00; padding: 0 7px; }
.kc-badge[data-tone="selling"] { background: #ff3cac; padding: 0 7px; }
.kc-badge[data-tone="new"] { background: #10b981; padding: 0 7px; }
.kc-badge[data-tone="proposal"] { background: #7c3aed; font-weight: 600; padding: 0 8px; }
.kc-proposal { box-shadow: 0 0 0 2px rgba(167,139,250,.8), 0 4px 14px rgba(20,10,40,0.35); }
.kc-district { pointer-events: none; transform-origin: center; color: rgba(255,255,255,0.92); font: 800 11px/1 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: .18em; text-transform: uppercase; text-shadow: 0 1px 3px rgba(0,0,0,.55); transition: opacity .3s; }
.kc-bubble { pointer-events: auto; cursor: pointer; max-width: 220px; padding: 8px 12px; border-radius: 14px; background: #fff3d6; color: #2b2112;
  font: 500 12.5px/1.35 ui-sans-serif, system-ui, sans-serif; box-shadow: 0 6px 18px rgba(30,15,0,.3); white-space: normal; }
.kc-bubble::after { content: ''; position: absolute; left: 50%; bottom: -6px; margin-left: -6px; border: 6px solid transparent; border-bottom: 0; border-top-color: #fff3d6; }
.kc-bubble-kicker { font-size: 10px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: #c2410c; margin-bottom: 2px; }
.kc-bubble-kan { background: #f1eaff; color: #24163f; }
.kc-bubble-kan::after { border-top-color: #f1eaff; }
.kc-bubble-kan .kc-bubble-kicker { color: #6d28d9; }
.kc-bubble-job { background: #e7f6ff; color: #0c2236; max-width: 240px; }
.kc-bubble-job::after { border-top-color: #e7f6ff; }
.kc-bubble-job .kc-bubble-kicker { color: #0369a1; display: flex; align-items: center; gap: 5px; }
.kc-bubble-job .kc-bubble-kicker::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.kc-bubble-job[data-state="working"] .kc-bubble-kicker::before { animation: kc-job-pulse 1.1s ease-in-out infinite; }
.kc-bubble-job[data-state="waiting"] .kc-bubble-kicker { color: #64748b; }
.kc-bubble-job[data-state="asking"] { background: #fff3d6; color: #2b2112; }
.kc-bubble-job[data-state="asking"]::after { border-top-color: #fff3d6; }
.kc-bubble-job[data-state="asking"] .kc-bubble-kicker { color: #b45309; }
.kc-bubble-job[data-state="done"] { background: #e3fbef; color: #0b2b1d; }
.kc-bubble-job[data-state="done"]::after { border-top-color: #e3fbef; }
.kc-bubble-job[data-state="done"] .kc-bubble-kicker { color: #047857; }
.kc-bubble-job[data-state="failed"] .kc-bubble-kicker { color: #b91c1c; }
.kc-job-title { font-weight: 650; }
.kc-job-step { margin-top: 3px; font-size: 11.5px; opacity: .72; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kc-job-more { margin-top: 3px; font-size: 10.5px; font-weight: 700; opacity: .55; }
@keyframes kc-job-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .35; transform: scale(.7); } }
.kc-labels.kc-inside > :not(.kc-in-labels) { display: none !important; }
.kc-in-labels .kc-card { pointer-events: none; width: max-content; max-width: 260px; white-space: normal; text-align: center; font-size: 12px; }
.kc-in-labels .kc-bubble { width: max-content; }
`;
