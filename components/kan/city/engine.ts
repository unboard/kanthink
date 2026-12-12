import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash } from '@/lib/kan/city/layout';
import { loadPlayers, playing } from '@/lib/kan/players';
import { kidFigure } from './avatar';
import { BLOCK, CELL, GAP, Grid, PITCH, ROAD, rng, type Vec } from './grid';
import {
  botFigure, building, car, centralPark, constructionSite, crane, freeLot, grove, kanFigure, lamp, mat, moped, sportsCar, ufo,
  nightGlows, sharedMaterials, shroomFigure, townHall, townscape, windowMaterials, type Built, type Filler,
  portalDoor,
  zooGate,
  theaterHouse,
} from './models';
import type { BotStatus, CityData, CityPlot, Pick } from './types';
import { buildMarket as buildStrip, inRect, NEW_MS, type Market as Strip } from './market';
import { buildField, sproutView, stepSprout, type Field, type SproutView } from './field';
import { buildGamePark, GAMES, type GamePark } from './games';
import { CityFx, buildSea, seaColor, type Sea } from './fx';
import { Workshop } from './workshop';
import { decorate, THEME_COLORS } from './themes';
import { Inside, type InsideApp, type InsideNear, type InsideOf, type InsidePet, type InsidePick, type TvShow } from './inside';
import type { ChannelBoard } from '@/lib/kan/city/channel';
import type { InteriorStyle } from '@/lib/kan/city/interior';
import type { PlotTheme } from '@/lib/kan/city/style';

/**
 * Kan City's scene. It draws the city once per layout and then only moves what the
 * data says is moving: bots walking to work, queueing at Town Hall when they need
 * you, wandering the park when they're idle; shrooms hopping when they've just run;
 * a crane over any building with an app being built.
 *
 * Labels are DOM, positioned over the canvas each frame, so they stay crisp and
 * clickable, and so the page can style them like the rest of Kanthink.
 */

const GROUND_Y = 0.36;
/** How high Kan's saucer flies: over the cars, under most rooftops. */
const KAN_HOVER = 7;
const LAWNS = ['#c3e2a8', '#b5dccd', '#e6d6aa', '#d2c5ea', '#f0cfc9', '#c6dcef', '#dfe8b8', '#e9c8dc'];

export type Sky = 'day' | 'dusk' | 'night' | 'dawn';
export function skyFor(hour: number): Sky {
  if (hour >= 6 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'dusk';
  return 'night';
}
export const SKY_CSS: Record<Sky, string> = {
  dawn: 'linear-gradient(180deg, #a993d6 0%, #f4b7a1 70%, #ffd9b8 100%)',
  day: 'linear-gradient(180deg, #8ec9f2 0%, #cde9fb 65%, #f1f8ff 100%)',
  dusk: 'linear-gradient(180deg, #5c4594 0%, #b07aa8 50%, #f0a77c 100%)',
  night: 'linear-gradient(180deg, #0c1030 0%, #241c4a 60%, #3d2a5e 100%)',
};
const LIGHT: Record<Sky, { sun: string; sunI: number; hemiSky: string; hemiGround: string; hemiI: number; windows: number; glows: number; sunPos: [number, number, number] }> = {
  dawn: { sun: '#ffc9a0', sunI: 1.6, hemiSky: '#d9c6ff', hemiGround: '#a6806a', hemiI: 1.1, windows: 0.7, glows: 0.9, sunPos: [-80, 50, 40] },
  day: { sun: '#fff6e8', sunI: 2.4, hemiSky: '#d6ecff', hemiGround: '#a39a7a', hemiI: 1.3, windows: 0.25, glows: 0.25, sunPos: [60, 110, 50] },
  dusk: { sun: '#ffb38a', sunI: 1.5, hemiSky: '#b9a0e6', hemiGround: '#8a6070', hemiI: 1.05, windows: 0.9, glows: 1.1, sunPos: [90, 45, -30] },
  night: { sun: '#9aa8ff', sunI: 0.9, hemiSky: '#7a78c8', hemiGround: '#3a3058', hemiI: 1.25, windows: 1.5, glows: 1.8, sunPos: [-40, 90, 60] },
};

interface Walker {
  obj: THREE.Object3D;
  /** Where it is on the road line. */
  pos: Vec;
  /** How far it stands off the line, toward its side of the road. */
  off: Vec;
  isCar?: boolean;
  path: Vec[];
  speed: number;
  lateral: number;
  wait: number;
  phase: number;
  /** Bots go in when they reach work. */
  inside?: boolean;
  /** Eased nudge away from other bots, so two never stand in one spot. */
  sep?: Vec;
}

/** How far apart two bots' centers keep: a little more than a body's width at city scale. */
const PERSONAL_SPACE = 2.4;

interface Citizen {
  plotId: string;
  status: BotStatus;
  /** It made you something you haven't seen yet: it says so over its head. */
  made?: boolean;
  fig: ReturnType<typeof botFigure>;
  walker: Walker;
  /** Where it's headed, so a new status only reroutes when the goal changes. */
  goal: string;
  label: HTMLDivElement;
  bubble: HTMLDivElement;
  arrivedBy?: THREE.Object3D;
  /** Busy with you or a neighbor until then (performance.now ms): it doesn't wander off. */
  hold: number;
  /** Showing a line it said until then. */
  sayUntil: number;
}

type CityJob = CityData['jobs'][number];

interface JobView {
  bubble: HTMLDivElement;
  /** Where the bubble sits: over the building's roof. */
  at: THREE.Vector3;
  /** Beads of light from Kan's saucer, wherever it is, to the roof; the curve follows Kan every frame. */
  trail: { group: THREE.Group; curve: THREE.QuadraticBezierCurve3; dots: THREE.Mesh[]; mat: THREE.MeshBasicMaterial } | null;
  /** A ring of light on the ground around the building, visible under the bubble even on a phone. */
  ring: THREE.Mesh | null;
  /** How the trail flows: toward the building while it works, back to Town Hall when it needs you. */
  flow: number;
  key: string;
}

const JOB_COLOR: Record<CityJob['state'], string> = { waiting: '#c4b5fd', working: '#38bdf8', asking: '#fbbf24', done: '#34d399', failed: '#f87171' };
const JOB_WORD: Record<CityJob['state'], string> = { waiting: 'queued', working: 'working', asking: 'needs you', done: 'done', failed: 'stuck' };
/** A finished job's bubble stays this long after it finished. */
const JOB_DONE_SHOWN_MS = 30 * 60_000;

interface PlotView {
  plot: CityPlot;
  center: Vec;
  facing: 1 | -1;
  built: Built;
  label: HTMLDivElement;
  beacon: THREE.Mesh;
  crane: (Built & { jib: THREE.Group }) | null;
  shrooms: { obj: THREE.Object3D; hop: boolean; phase: number }[];
  importance: number;
  /** A warm glow on the lawn where you spent time today. */
  yours: THREE.Mesh | null;
}

export interface EngineCallbacks {
  onPick(p: Pick | null): void;
  /** In drive or fly mode: the building you're next to, so the page can offer to go in. */
  onNear?(p: Near | null): void;
  /** Escape out of drive or fly mode. */
  onExitMode?(): void;
  /** Placing a plot: the lot you tapped, in the layout's cells. */
  onCell?(c: { cx: number; cz: number }): void;
  /** The engine changed mode on its own, e.g. you parachuted out of the glider and are on foot now. */
  onModeChange?(mode: ViewMode): void;
  /** Inside a building: you tapped (or pressed E at) a card, an app, someone, or the way out. */
  onInsidePick?(p: InsidePick): void;
  /** Inside a building: what you're standing next to. */
  onInsideNear?(n: InsideNear | null): void;
  /** Inside a building: the room you walked into. */
  onInsideRoom?(r: { name: string; count: number | null; kind: string }): void;
  /** Inside a building: the animals who live there. */
  onInsidePets?(pets: InsidePet[]): void;
  /** You asked to leave the building (Escape). */
  onLeave?(): void;
}

/** The models for you on foot, at the wheel, on the moped, on the wing and under the parachute. */
export interface PlayerKit {
  walker(): THREE.Group;
  car(): THREE.Group;
  moped(): THREE.Group;
  flyer(): THREE.Group;
  canopy(): THREE.Group;
  /** Put you back in the seat of a parked car or moped. */
  seat(vehicle: THREE.Object3D): void;
}

/** How you see the city: the map from above, or first person on foot, at the wheel or on the wings. */
export type ViewMode = 'map' | 'walk' | 'drive' | 'ride' | 'fly';

/** The place you're next to in first person: a building, or an app in the Market. */
export interface Near { kind: 'plot' | 'app' | 'bot' | 'car' | 'portal' | 'zoo' | 'theater' | 'sprout' | 'game'; id: string; name: string }

const FOG: Record<Sky, string> = { dawn: '#f2c3b4', day: '#d7ecfa', dusk: '#b98aa9', night: '#2a2150' };

export class CityEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private controls: MapControls;
  private sun = new THREE.DirectionalLight('#fff', 2);
  private hemi = new THREE.HemisphereLight('#fff', '#888', 1);
  private last = performance.now();
  private elapsed = 0;
  private raf = 0;
  private grid: Grid | null = null;
  private layoutKey = '';
  private city = new THREE.Group();
  private plots = new Map<string, PlotView>();
  private citizens = new Map<string, Citizen>();
  private kanUfo: ReturnType<typeof ufo> | null = null;
  /** The car (or moped) you got out of, waiting where you left it. */
  private parked: { obj: THREE.Group; x: number; z: number; heading: number; kind: 'drive' | 'ride' } | null = null;
  /** The plot being moved, while you pick its new lot. */
  private placing: string | null = null;
  /** The building you're inside, if any: its own scene, drawn instead of the city. */
  private inside: Inside | null = null;
  private insideId: string | null = null;
  /** The door to the Kanwatch Freeway, when there is one. */
  private portalAt: Vec | null = null;
  /** The gate to the zoo, on the park's other path. */
  private zooAt: Vec | null = null;
  /** The Theater, at the east end of the park's path. */
  private theaterAt: Vec | null = null;
  private paused = false;
  private dragX = 0;
  /** The resident you're talking with. */
  private talking: string | null = null;
  /** A bot working where you can watch it: at its easel, sketching. */
  private workshop: { plotId: string; w: Workshop; follow: boolean } | null = null;
  private kanLean = 0;
  private kan: Walker | null = null;
  private kanBubble: HTMLDivElement | null = null;
  private cars: (Walker & { k: number; m: number; pk: number; pm: number })[] = [];
  private cabs: { walker: Walker; onArrive: () => void; leaving: boolean }[] = [];
  private kanSays = false;
  private ticks: ((t: number, dt: number) => void)[] = [];
  private pickables: THREE.Object3D[] = [];
  private pickGroup = new THREE.Group();
  private pickMat = new THREE.MeshBasicMaterial({ visible: false });
  private fixedLabels: { el: HTMLDivElement; pos: THREE.Vector3; always?: boolean }[] = [];
  private proposalLots = new Map<string, { group: THREE.Group; label: HTMLDivElement }>();
  private selectRing: THREE.Mesh;
  private selected: Pick | null = null;
  private hovered: string | null = null;
  private data: CityData | null = null;
  private sky: Sky = 'dusk';
  private resizeObs: ResizeObserver;
  private focusAnim: { from: THREE.Vector3; to: THREE.Vector3; z0: number; z1: number; t: number } | null = null;
  private down: { x: number; y: number } | null = null;
  private fpsSamples: number[] = [];
  private lowPower = false;
  private disposed = false;
  /** Screen space the page covers with panels, so focusing keeps the thing in view. */
  private insets = { right: 0, bottom: 0 };
  /** Short-lived effects: pulses where Kan just did something, buildings going up. */
  private effects: { t: number; life: number; update: (k: number, dt: number) => void; done?: () => void }[] = [];
  /** Plots seen before and where, so a new or moved building rises instead of just appearing. */
  private knownPlots: Map<string, { district: string; size: number; top: number }> | null = null;
  private kanNote: { text: string; kicker: string; until: number } | null = null;
  private kanVisitUntil = 0;
  private parcels: { group: THREE.Group; label: HTMLDivElement; count: number } | null = null;
  /** Work in flight, one per place: a bubble over the building and a trail of light from Town Hall to it. */
  private jobViews = new Map<string, JobView>();
  /** Each job's state as last seen, so a change can be marked when it happens. */
  private jobStates: Map<string, string> | null = null;
  /** Plots picked for a new neighborhood. */
  private marked = new Set<string>();
  private mode: ViewMode = 'map';
  private persp = new THREE.PerspectiveCamera(62, 1, 0.5, 2500);
  private player: { obj: THREE.Group; x: number; y: number; z: number; heading: number; speed: number; roll: number } | null = null;
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private near: Near | null = null;
  /** Floating down after jumping out of the glider, which flies on without you for a moment. */
  private chute: {
    canopy: THREE.Group;
    t: number;
    /** Landed on a roof: where you hop down to. */
    slide: { x: number; z: number } | null;
    glider: { obj: THREE.Object3D; x: number; y: number; z: number; heading: number; speed: number; t: number } | null;
  } | null = null;
  private strip: Strip | null = null;
  /** The Sprout Field, out past the west edge of town. */
  private field: Field | null = null;
  /** The Game Park, off the east edge: a lot for each of the family's games. */
  private games: GamePark | null = null;
  private sproutViews = new Map<string, SproutView & { label: HTMLDivElement; proxy: THREE.Mesh; slot: number }>();
  private leavingSprouts: SproutView[] = [];
  private fieldLayer = new THREE.Group();
  /** The finish on the map view (occlusion, tilt-shift), and the sea the islands sit in. */
  private fx: CityFx | null = null;
  private sea: Sea | null = null;
  /** Every resident ever drawn, so only a bot that's truly new arrives by cab. */
  private seenCitizens = new Set<string>();
  /** When a sprout last left for the city, so its cab comes in from the field. */
  private sproutLeftAt = 0;
  private appLabels = new Map<string, HTMLDivElement>();
  /** How tall what stands on each cell is, so a flyer can't go through it. */
  private tops = new Map<string, number>();

  constructor(private host: HTMLDivElement, private labels: HTMLDivElement, private cb: EngineCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';

    this.camera = new THREE.OrthographicCamera(-50, 50, 50, -50, -500, 1000);
    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minPolarAngle = this.controls.maxPolarAngle = 0.96;
    this.controls.minZoom = 0.55;
    this.controls.maxZoom = 4.5;
    this.controls.zoomToCursor = true;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.city, this.pickGroup, this.fieldLayer);

    this.selectRing = new THREE.Mesh(
      new THREE.RingGeometry(6.6, 7.2, 40),
      new THREE.MeshBasicMaterial({ color: '#a78bfa', transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    this.selectRing.rotation.x = -Math.PI / 2;
    this.selectRing.visible = false;
    this.scene.add(this.selectRing);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerleave', () => this.setHover(null));
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
    try { this.fx = new CityFx(this.renderer, this.scene, this.camera); } catch (err) { console.warn('[city] effects off', err); this.fx = null; }
    this.resize();
    this.loop();
    if (process.env.NODE_ENV !== 'production') (window as unknown as { __kanCity?: CityEngine }).__kanCity = this;
  }

  /** Draw calls and triangles in the last frame, for checking the city stays light. */
  stats() {
    const { calls, triangles } = this.renderer.info.render;
    return { calls, triangles, lowPower: this.lowPower };
  }

  // ---------- Public ----------

  setSky(sky: Sky) {
    this.sky = sky;
    this.sea?.setSky(sky);
    this.fx?.setSky(sky);
    this.scene.background = new THREE.Color(seaColor(sky));
    const L = LIGHT[sky];
    this.sun.color.set(L.sun);
    this.sun.intensity = L.sunI;
    this.hemi.color.set(L.hemiSky);
    this.hemi.groundColor.set(L.hemiGround);
    this.hemi.intensity = L.hemiI;
    this.sun.position.set(...L.sunPos);
    for (const m of windowMaterials) m.emissiveIntensity = L.windows;
    for (const m of nightGlows) m.emissiveIntensity = L.glows;
    for (const v of this.plots.values()) this.lightPlot(v);
    if (this.scene.fog) (this.scene.fog as THREE.Fog).color.set(FOG[sky]);
  }

  setData(data: CityData) {
    const key = JSON.stringify([data.layout.cols, data.layout.rows, data.plots.map((p) => [p.channelId, p.archetype, p.cx, p.cz, p.size, p.attention, p.style]), data.proposals.map((p) => p.name), data.apps.map((a) => [a.id, a.tier, a.title, a.price, Math.round(a.earnedCents / 100)])]);
    const first = !this.grid;
    if (key !== this.layoutKey) {
      this.layoutKey = key;
      // Whatever left the field goes now, before the rebuild, so it gets its goodbye.
      this.releaseSprouts(data);
      this.build(data);
    }
    this.data = data;
    this.syncProposals(data);
    this.syncField(data);
    this.syncPlots(data);
    this.syncCitizens(data, first);
    this.syncKan();
    this.syncArrivals(data, first);
    this.syncJobs(data, first);
    if (first) this.frameAll();
  }

  select(p: Pick | null, focus = false) {
    this.selected = p;
    const pos = p ? this.pickPosition(p) : null;
    // The whole field is too big for a ring; it just comes into view.
    this.selectRing.visible = Boolean(pos) && p?.kind !== 'field';
    if (pos) {
      const big = p?.kind === 'townhall' || p?.kind === 'park';
      this.selectRing.scale.setScalar(big ? 2.05 : 1);
      this.selectRing.position.set(pos.x, GROUND_Y + 0.08, pos.z);
      if (focus && this.mode === 'map') this.focus(pos, big ? 1.5 : 2.1);
    }
  }

  /**
   * You're talking with this resident (or with nobody, for null). It stops where it
   * is, turns to face you, and stays until you're done.
   */
  talkTo(plotId: string | null) {
    this.inside?.talkTo(plotId);
    const prev = this.talking ? this.citizens.get(this.talking) : null;
    this.talking = plotId;
    if (prev && prev.plotId !== plotId) this.release(prev);
    const c = plotId ? this.citizens.get(plotId) : null;
    if (!c) return;
    c.walker.path = [];
    c.walker.inside = false;
    c.walker.obj.visible = true;
    c.goal = 'talk';
    c.hold = performance.now() + 30 * 60_000;
  }

  /**
   * Watch a bot work: it stays out in the open, sets up an easel and sketches while
   * its run goes, and the camera comes in close. Null packs the easel away.
   */
  workOn(plotId: string | null) {
    if (this.workshop && this.workshop.plotId !== plotId) {
      const c = this.citizens.get(this.workshop.plotId);
      if (c) c.fig.group.rotation.z = 0;
      this.workshop.w.dispose();
      this.workshop = null;
    }
    if (!plotId || this.workshop) return;
    const c = this.citizens.get(plotId);
    if (!c) return;
    c.walker.path = [];
    c.walker.inside = false;
    c.walker.obj.visible = true;
    c.goal = 'talk';
    c.hold = performance.now() + 30 * 60_000;
    const w = new Workshop(c.walker.pos, { x: this.camera.position.x, z: this.camera.position.z }, GROUND_Y);
    this.scene.add(w.group);
    // The camera follows it in close for as long as it works, until you take the map yourself.
    this.workshop = { plotId, w, follow: true };
    this.focusAnim = null;
  }

  /** A step of the bot's work just finished. */
  workBeat() { this.workshop?.w.beat(); }

  /** A line over a resident's head, for a few seconds or as long as it takes to read. */
  botSay(plotId: string, text: string, kicker?: string) {
    this.inside?.say(plotId, text);
    const c = this.citizens.get(plotId);
    if (!c) return;
    c.bubble.innerHTML = '';
    if (kicker) {
      const k = document.createElement('div');
      k.className = 'kc-bubble-kicker';
      k.textContent = kicker;
      c.bubble.append(k);
    }
    const b = document.createElement('div');
    // A bubble is plain words: the chat's markdown stays in the chat.
    text = text.replace(/\*\*|__|`/g, '');
    b.textContent = text.length > 140 ? `${text.slice(0, 137)}…` : text;
    c.bubble.append(b);
    c.sayUntil = performance.now() + Math.min(14_000, 3500 + text.length * 55);
  }

  /** One resident walks over to another's door to talk something through. */
  visit(fromId: string, toId: string) {
    const c = this.citizens.get(fromId);
    const door = this.doorOf(toId);
    if (!c || !door) return;
    const other = this.citizens.get(toId);
    c.walker.inside = false;
    c.walker.obj.visible = true;
    c.goal = 'visit';
    this.walkTo(c.walker, door);
    c.hold = performance.now() + 40_000;
    const to = this.plots.get(toId)?.plot.resident.name ?? 'a neighbor';
    this.botSay(fromId, `Off to see ${to}!`);
    if (other) {
      // The neighbor waits out front for the visitor.
      other.walker.inside = false;
      other.walker.obj.visible = true;
      other.goal = 'visit';
      this.walkTo(other.walker, door);
      other.hold = performance.now() + 40_000;
    }
  }

  private release(c: Citizen) {
    c.hold = 0;
    c.goal = '';
    const p = this.plots.get(c.plotId)?.plot;
    if (p) this.route(c, p, -1);
  }

  /**
   * Go into a building. The city keeps its place (and your car, or wherever you
   * were), and the building's rooms are drawn instead until you leave.
   */
  enter(of: InsideOf, board: ChannelBoard, apps: InsideApp[], boss: string) {
    this.leaveInside();
    this.endChute();
    this.keys.clear();
    this.inside = new Inside(of, board, apps, this.labels, {
      onPick: (p) => this.cb.onInsidePick?.(p),
      onNear: (n) => this.cb.onInsideNear?.(n),
      onRoom: (r) => this.cb.onInsideRoom?.(r),
      onPets: (pets) => this.cb.onInsidePets?.(pets),
    }, boss);
    this.insideId = of.channelId;
    this.inside.resize((this.host.clientWidth || 1) / (this.host.clientHeight || 1));
    this.labels.classList.add('kc-inside');
    this.controls.enabled = false;
    this.near = null;
    this.cb.onNear?.(null);
    this.renderer.domElement.style.cursor = 'grab';
  }

  /** Fresh cards, apps or layout for the building you're in. */
  updateInside(board: ChannelBoard, apps: InsideApp[], style: InteriorStyle, theme: PlotTheme | null, walls: string | null) {
    this.inside?.update(board, apps, style, theme, walls);
  }

  /** Out the front door: on foot outside it, or back to the map if that's where you came from. */
  leave() {
    const id = this.insideId;
    this.leaveInside();
    this.controls.enabled = this.mode === 'map';
    if (!id || this.mode === 'map' || !this.grid) return;
    const door = this.doorOf(id);
    const v = this.plots.get(id);
    if (!door || !v) return;
    // Whatever you came in, you come out walking; a car waits where you left it.
    const p = this.player;
    if (p && (this.mode === 'drive' || this.mode === 'ride')) {
      (p.obj.userData.driver as THREE.Object3D | undefined)?.removeFromParent();
      this.parked = { obj: p.obj, x: p.x, z: p.z, heading: p.heading, kind: this.mode };
    } else p?.obj.removeFromParent();
    const walker = this.makeWalker();
    this.scene.add(walker);
    const spot = this.walkable(door.x, door.z) ? { x: door.x, z: door.z } : this.nearestWalkable(door.x, door.z);
    const heading = Math.atan2(spot.x - v.center.x, spot.z - v.center.z);
    this.player = { obj: walker, x: spot.x, y: GROUND_Y, z: spot.z, heading, speed: 0, roll: 0 };
    const f = this.forward(heading);
    this.persp.position.set(spot.x - f.x * 8.5, 4.6, spot.z - f.z * 8.5);
    this.persp.lookAt(spot.x + f.x * 5, 2.2, spot.z + f.z * 5);
    if (this.mode !== 'walk') { this.mode = 'walk'; this.cb.onModeChange?.('walk'); }
  }

  isInside() { return this.insideId; }
  /** Another resident comes over to the building you're in. */
  invite(id: string) {
    const v = this.plots.get(id);
    if (v) this.inside?.invite(id, v.plot.resident.name, hash(id));
  }
  guests() { return this.inside?.guests() ?? []; }
  kanInside(text: string | null, ms?: number) { this.inside?.kanHere(text, ms); }
  turnInside(by: number) { this.inside?.turn(by); }
  /** What's on the TV in the building you're in. */
  setTv(show: TvShow | null) { this.inside?.setTv(show); }
  /** Go sit in front of the TV. */
  watchTv() { this.inside?.watchTv(); }
  /** Playing with the animals in the building you're in. */
  throwBall() { return this.inside?.throwBall() ?? false; }
  petPet(i: number) { this.inside?.petPet(i); }
  petMood(i: number) { return this.inside?.petMood(i) ?? ''; }

  private leaveInside() {
    if (!this.inside) return;
    this.inside.dispose();
    this.inside = null;
    this.insideId = null;
    this.labels.classList.remove('kc-inside');
    this.cb.onInsideNear?.(null);
    this.cb.onInsidePets?.([]);
  }

  /**
   * Moving a plot: taps pick a lot instead of a building, and the lot under the
   * pointer is ringed. Pass null when done.
   */
  setPlacing(channelId: string | null) {
    this.placing = channelId;
    this.renderer.domElement.style.cursor = channelId ? 'crosshair' : 'grab';
    if (!channelId) this.select(this.selected);
  }

  /** The lot (a cell) under a point on screen, or null over a road or nothing. */
  private cellAt(clientX: number, clientY: number): { cx: number; cz: number } | null {
    if (!this.grid) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.view);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -GROUND_Y), new THREE.Vector3());
    return hit ? this.onBlock(hit.x, hit.z, 0) : null;
  }

  private showPlacing(c: { cx: number; cz: number } | null) {
    if (!c || !this.grid) { this.selectRing.visible = false; return; }
    const at = this.grid.cellCenter(c.cx, c.cz);
    this.selectRing.visible = true;
    this.selectRing.scale.setScalar(1);
    this.selectRing.position.set(at.x, GROUND_Y + 0.08, at.z);
  }

  /** Follow a bot: look at wherever it is right now. */
  focusBot(plotId: string) {
    const c = this.citizens.get(plotId);
    const v = this.plots.get(plotId);
    const p = c && !c.walker.inside ? c.walker.pos : v ? v.center : null;
    if (p) this.focus({ x: p.x, z: p.z }, 2.4);
  }

  frameAll() {
    if (!this.grid) return;
    this.controls.target.set(0, 0, 0);
    // A tall phone screen fits the city's width, which leaves it small; lean in.
    const aspect = (this.host.clientWidth || 1) / (this.host.clientHeight || 1);
    this.camera.zoom = aspect < 0.8 ? 1.45 : 0.9;
    this.placeCamera();
    this.camera.updateProjectionMatrix();
  }

  rotate(dir: 1 | -1) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), dir * Math.PI / 4);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
  }

  zoomBy(f: number) {
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * f, this.controls.minZoom, this.controls.maxZoom);
    this.camera.updateProjectionMatrix();
  }

  /**
   * Get in and drive the streets, or take off and fly over the rooftops. The map
   * camera waits where you left it.
   */
  setMode(mode: ViewMode) {
    if (mode === this.mode || !this.grid || !this.data) return;
    this.endChute();
    if (this.parked) { this.parked.obj.removeFromParent(); this.parked = null; }
    if (this.player) { this.player.obj.removeFromParent(); this.player = null; }
    this.mode = mode;
    this.controls.enabled = mode === 'map';
    this.near = null;
    this.cb.onNear?.(null);
    this.focusAnim = null;
    if (mode === 'map') {
      this.scene.fog = null;
      this.selectRing.visible = Boolean(this.selected);
      return;
    }
    this.selectRing.visible = false;
    this.scene.fog = new THREE.Fog(FOG[this.sky], 90, 380);
    // Out on the street in front of Town Hall, with Kan behind you rather than in the way.
    const start = this.townHallSpot(1);
    const obj = mode === 'drive' ? this.makeDriver() : mode === 'ride' ? this.makeMoped() : mode === 'walk' ? this.makeWalker() : this.makeFlyer();
    this.scene.add(obj);
    // Pointed away from Kan, who waits outside Town Hall.
    this.player = { obj, x: start.x, y: mode === 'fly' ? 26 : mode === 'walk' ? GROUND_Y : 0.1, z: start.z, heading: -Math.PI / 2, speed: mode === 'fly' ? 16 : 0, roll: 0 };
    // Start the chase camera right behind, not swooping in from the map.
    const f = this.forward(this.player.heading);
    this.persp.position.set(start.x - f.x * 14, this.player.y + 7, start.z - f.z * 14);
    this.persp.lookAt(start.x, this.player.y, start.z);
  }

  getMode() { return this.mode; }

  /**
   * Mid-flight: hop out under a parachute, steer it down onto any street, lawn or
   * plaza, and carry on walking from there. The quick way across town on foot.
   */
  jump() {
    const p = this.player;
    if (this.mode !== 'fly' || !p || this.chute) return;
    const walker = this.makeWalker();
    const canopy = this.makeCanopy();
    canopy.scale.setScalar(0.15);
    walker.add(canopy);
    this.scene.add(walker);
    this.chute = { canopy, t: 0, slide: null, glider: { obj: p.obj, x: p.x, y: p.y, z: p.z, heading: p.heading, speed: p.speed, t: 0 } };
    this.player = { obj: walker, x: p.x, y: p.y - 1.2, z: p.z, heading: p.heading, speed: 0, roll: 0 };
    this.mode = 'walk';
    this.near = null;
    this.cb.onNear?.(null);
    this.cb.onModeChange?.('walk');
  }

  /** Pull over and get out: the car (or moped) stays parked and you carry on on foot. */
  getOut() {
    const p = this.player;
    if ((this.mode !== 'drive' && this.mode !== 'ride') || !p) return;
    const car = p.obj;
    (car.userData.driver as THREE.Object3D | undefined)?.removeFromParent();
    this.parked = { obj: car, x: p.x, z: p.z, heading: p.heading, kind: this.mode };
    // Out the driver's side, or wherever there's room.
    const f = this.forward(p.heading);
    let spot = { x: p.x + f.z * 2.6, z: p.z - f.x * 2.6 };
    if (!this.walkable(spot.x, spot.z)) spot = this.nearestWalkable(p.x, p.z);
    const walker = this.makeWalker();
    this.scene.add(walker);
    this.player = { obj: walker, x: spot.x, y: GROUND_Y, z: spot.z, heading: p.heading, speed: 0, roll: 0 };
    this.mode = 'walk';
    this.near = null;
    this.cb.onNear?.(null);
    this.cb.onModeChange?.('walk');
  }

  /** Back in the car (or on the moped) you parked. */
  getIn() {
    const p = this.player, car = this.parked;
    if (this.mode !== 'walk' || !p || !car) return;
    p.obj.removeFromParent();
    this.seatYou(car.obj, (car.obj.userData.seat as THREE.Object3D | undefined) ?? car.obj);
    this.player = { obj: car.obj, x: car.x, y: 0.1, z: car.z, heading: car.heading, speed: 0, roll: 0 };
    this.parked = null;
    this.mode = car.kind;
    this.near = null;
    this.cb.onNear?.(null);
    this.cb.onModeChange?.(car.kind);
  }

  private endChute() {
    const c = this.chute;
    if (!c) return;
    c.canopy.removeFromParent();
    c.canopy.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    });
    c.glider?.obj.removeFromParent();
    this.chute = null;
  }

  /** Swing over to the Strip. */
  focusStrip() {
    if (!this.strip || this.mode !== 'map') return;
    const b = this.strip.bounds;
    this.focus({ x: 0, z: (b.z0 + Math.min(b.z1, b.z0 + 70)) / 2 }, 1.5);
  }

  /** The on-screen joystick, -1 to 1 each way; up is +y. */
  setStick(x: number, y: number) { this.stick = { x, y }; }

  /** Highlight plots, e.g. the ones you're gathering into a neighborhood. */
  mark(ids: string[]) { this.marked = new Set(ids); }

  /** How much of the canvas the page's panels cover, in px. */
  setInsets(right: number, bottom: number) {
    this.insets = { right: Math.max(0, right), bottom: Math.max(0, bottom) };
  }

  /**
   * Show that something just happened at a place: a ring and sparks rise from it.
   * `where` is a channel id, or 'townhall'. Kan walks over when it was Kan's doing.
   */
  pulse(where: string, opts: { tone?: 'write' | 'read'; kanGoes?: boolean } = {}) {
    if (!this.grid || !this.data) return;
    const L = this.data.layout;
    const v = this.plots.get(where);
    const at = v ? v.center : where === 'townhall' ? this.grid.blockCenter(L.townHall.cx, L.townHall.cz) : null;
    if (!at) return;
    const color = opts.tone === 'read' ? '#7dd3fc' : '#a78bfa';
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.4, 3, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(at.x, GROUND_Y + 0.15, at.z);
    this.scene.add(ring);
    const sparks: THREE.Mesh[] = [];
    const top = v ? v.built.top : 8;
    const sm = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
    const sg = new THREE.OctahedronGeometry(0.42, 0);
    for (let i = 0; i < 10; i++) {
      const sp = new THREE.Mesh(sg, sm);
      const a = (i / 10) * Math.PI * 2;
      sp.userData.v = new THREE.Vector3(Math.cos(a) * (1.5 + Math.random()), 5 + Math.random() * 5, Math.sin(a) * (1.5 + Math.random()));
      sp.position.set(at.x, GROUND_Y + top * 0.6, at.z);
      this.scene.add(sp);
      sparks.push(sp);
    }
    const lit = Boolean(v && opts.tone !== 'read');
    if (v && lit) v.beacon.visible = true;
    this.effects.push({
      t: 0, life: 1.8,
      update: (k, dt) => {
        ring.scale.setScalar(1 + k * 3.2);
        (ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
        for (const sp of sparks) {
          const vel = sp.userData.v as THREE.Vector3;
          vel.y -= 9 * dt;
          sp.position.addScaledVector(vel, dt);
          sp.rotation.y += dt * 4;
        }
        sm.opacity = 1 - k * k;
        if (v && lit) (v.beacon.material as THREE.MeshBasicMaterial).opacity = 0.35 * (1 - k) + 0.05;
      },
      done: () => {
        ring.removeFromParent(); ring.geometry.dispose(); (ring.material as THREE.Material).dispose();
        for (const sp of sparks) sp.removeFromParent();
        sg.dispose(); sm.dispose();
        if (v) v.beacon.visible = v.plot.bot.status === 'working';
      },
    });
    if (opts.kanGoes && this.kan) {
      const door = v ? this.doorOf(where) : this.townHallSpot(-4);
      if (door) { this.walkTo(this.kan, door); this.kan.wait = 9; this.kanVisitUntil = performance.now() + 12_000; }
    }
  }

  /**
   * Something Kan carries: a card flies in an arc from Kan into a building (and lands
   * with a pulse), or a letter rises from Kan and away over the city when an email goes.
   * `where` is a channel id, or null for up and away.
   */
  courier(where: string | null, kind: 'card' | 'mail') {
    if (!this.grid || !this.data) return;
    const v = where ? this.plots.get(where) : undefined;
    if (where && !v) return;
    if (!this.kan) { if (where) this.pulse(where, { kanGoes: true }); return; }
    const from = this.kan.obj.position.clone().setY(this.kan.obj.position.y + 3.5);
    const to = v
      ? new THREE.Vector3(v.center.x, GROUND_Y + v.built.top * 0.75, v.center.z)
      : from.clone().add(new THREE.Vector3(8, 46, -14));
    const mail = kind === 'mail';
    const geo = mail ? new THREE.BoxGeometry(1.9, 0.14, 1.3) : new THREE.BoxGeometry(1.2, 0.1, 1.6);
    const mat = new THREE.MeshBasicMaterial({ color: mail ? '#f8fafc' : '#c4b5fd', transparent: true, opacity: 1 });
    const obj = new THREE.Mesh(geo, mat);
    obj.position.copy(from);
    this.scene.add(obj);
    // A seal on the letter, a stripe on the card: enough to read at a distance.
    const markGeo = mail ? new THREE.CircleGeometry(0.28, 16) : new THREE.PlaneGeometry(0.8, 0.14);
    const markMat = new THREE.MeshBasicMaterial({ color: mail ? '#e11d48' : '#7c3aed', side: THREE.DoubleSide });
    const mark = new THREE.Mesh(markGeo, markMat);
    mark.rotation.x = -Math.PI / 2;
    mark.position.y = 0.09;
    obj.add(mark);
    const tg = new THREE.OctahedronGeometry(0.22, 0);
    const tm = new THREE.MeshBasicMaterial({ color: mail ? '#fde68a' : '#a78bfa', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    const trail: THREE.Mesh[] = [];
    const lift = v ? 9 + from.distanceTo(to) * 0.12 : 4;
    let dropped = 0;
    this.effects.push({
      t: 0, life: mail ? 2.8 : 1.7,
      update: (k, dt) => {
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        obj.position.lerpVectors(from, to, e);
        obj.position.y += Math.sin(Math.PI * e) * lift;
        obj.rotation.y += dt * (mail ? 2.5 : 6);
        obj.rotation.z = Math.sin(k * 14) * 0.25;
        if (k - dropped > 0.035) {
          dropped = k;
          const s = new THREE.Mesh(tg, tm);
          s.position.copy(obj.position);
          this.scene.add(s);
          trail.push(s);
        }
        trail.forEach((s, i) => s.scale.setScalar(Math.max(0.05, 1 - (trail.length - i) * 0.07)));
        tm.opacity = 0.9 * (1 - k * 0.6);
        if (!v) { const fade = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1; mat.opacity = fade; markMat.opacity = fade; markMat.transparent = true; }
      },
      done: () => {
        obj.removeFromParent(); geo.dispose(); mat.dispose(); markGeo.dispose(); markMat.dispose();
        for (const s of trail) s.removeFromParent();
        tg.dispose(); tm.dispose();
        if (where && v) this.pulse(where, { tone: 'write' });
      },
    });
  }

  /** Put words in Kan's mouth for a little while: what it's doing for you right now. */
  kanSay(text: string | null, kicker = 'Kan', ms = 6000) {
    this.kanNote = text ? { text, kicker, until: performance.now() + ms } : null;
    this.renderKanBubble();
  }

  dispose() {
    this.disposed = true;
    this.workshop?.w.dispose();
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    this.controls.dispose();
    this.leaveInside();
    this.clearCity();
    this.fx?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.innerHTML = '';
  }

  // ---------- Building the city ----------

  private clearCity() {
    this.city.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.city.clear();
    windowMaterials.clear();
    this.plots.clear();
    for (const c of this.citizens.values()) { c.label.remove(); c.bubble.remove(); }
    this.citizens.clear();
    this.cars = [];
    this.cabs = [];
    this.ticks = [];
    this.pickables = [];
    for (const c of this.pickGroup.children) (c as THREE.Mesh).geometry.dispose();
    this.pickGroup.clear();
    this.fixedLabels = [];
    this.proposalLots.clear();
    // Growing sprouts are drawn again with the new city; ones on their way out finish leaving.
    for (const v of this.sproutViews.values()) { v.label.remove(); v.group.removeFromParent(); }
    this.sproutViews.clear();
    this.field = null;
    this.games = null;
    this.parcels = null;
    this.jobViews.clear();
    this.kan = null;
    this.labels.innerHTML = '';
  }

  private build(data: CityData) {
    this.clearCity();
    const L = data.layout;
    const grid = new Grid(L.cols, L.rows);
    this.grid = grid;
    const W = grid.width, D = grid.depth;

    // The island: a thick base, then asphalt, then raised blocks.
    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 6, 5, D + 6), mat('#4a4560'));
    base.position.y = -2.6;
    base.receiveShadow = true;
    this.city.add(base);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(W + 6.4, 0.5, D + 6.4), mat('#5d5875'));
    lip.position.y = -0.2;
    this.city.add(lip);
    const asphalt = new THREE.Mesh(new THREE.BoxGeometry(W + 6, 0.2, D + 6), mat('#3d4152', { rough: 0.95 }));
    asphalt.position.y = 0;
    asphalt.receiveShadow = true;
    this.city.add(asphalt);

    // Lawns take their district's color.
    const districtOf = new Map<string, number>();
    for (const d of L.districts) for (const c of d.cells) districtOf.set(`${c.cx},${c.cz}`, d.tint);
    for (let bx = 0; bx < grid.blocksX; bx++) {
      for (let bz = 0; bz < grid.blocksZ; bz++) {
        const o = grid.blockOrigin(bx, bz);
        const curb = new THREE.Mesh(new THREE.BoxGeometry(BLOCK + 1, 0.3, BLOCK + 1), mat('#d8d4de'));
        curb.position.set(o.x + BLOCK / 2, 0.15, o.z + BLOCK / 2);
        curb.receiveShadow = true;
        this.city.add(curb);
        for (let lx = 0; lx < 2; lx++) for (let lz = 0; lz < 2; lz++) {
          const cx = bx * 2 + lx, cz = bz * 2 + lz;
          const tint = districtOf.get(`${cx},${cz}`);
          const c = grid.cellCenter(cx, cz);
          const lawn = new THREE.Mesh(new THREE.BoxGeometry(CELL, 0.06, CELL), mat(tint === undefined ? '#cfd5c0' : LAWNS[tint % LAWNS.length]));
          lawn.position.set(c.x, 0.33, c.z);
          lawn.receiveShadow = true;
          this.city.add(lawn);
        }
        // Lamps on the block corners.
        const g = new THREE.Group();
        lamp(g, o.x - 0.1, o.z - 0.1);
        lamp(g, o.x + BLOCK + 0.1, o.z + BLOCK + 0.1);
        g.position.y = 0.3;
        this.city.add(g);
      }
    }
    this.roadMarkings(grid);

    // Town Hall and the park.
    const th = townHall();
    const thc = grid.blockCenter(L.townHall.cx, L.townHall.cz);
    th.group.position.set(thc.x, GROUND_Y - 0.05, thc.z);
    th.group.rotation.y = 0;
    this.addPickable(th.group, { kind: 'townhall' });
    this.city.add(th.group);
    if (th.tick) this.ticks.push(th.tick);
    this.tops.clear();
    for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) this.tops.set(`${L.townHall.cx + dx},${L.townHall.cz + dz}`, th.top + 1);
    this.fixedLabels.push({ el: this.makeLabel('Town Hall', 'townhall', () => this.cb.onPick({ kind: 'townhall' })), pos: new THREE.Vector3(thc.x, GROUND_Y + th.top, thc.z - 3.4), always: true });

    const pk = centralPark();
    const pkc = grid.blockCenter(L.park.cx, L.park.cz);
    pk.group.position.set(pkc.x, GROUND_Y - 0.05, pkc.z);
    this.addPickable(pk.group, { kind: 'park' });
    this.city.add(pk.group);
    this.fixedLabels.push({ el: this.makeLabel('Central Park', 'park', () => this.cb.onPick({ kind: 'park' })), pos: new THREE.Vector3(pkc.x, GROUND_Y + pk.top, pkc.z), always: true });
    // At the end of the park's path, a door to the Kanwatch Freeway (for those Kanwatch is open to).
    this.portalAt = null;
    if (data.kanwatch) {
      const door = portalDoor();
      door.group.position.set(pkc.x, GROUND_Y, pkc.z + 7.6);
      this.city.add(door.group);
      this.ticks.push(door.tick);
      this.addPickable(door.group, { kind: 'portal' });
      this.portalAt = { x: pkc.x, z: pkc.z + 7.6 };
      this.fixedLabels.push({ el: this.makeLabel('Kanwatch Freeway', 'strip', () => this.cb.onPick({ kind: 'portal' })), pos: new THREE.Vector3(pkc.x, GROUND_Y + 4.6, pkc.z + 7.6), always: true });
    }
    // Across the park, the gate to the zoo, open to everyone.
    const zg = zooGate();
    zg.group.position.set(pkc.x - 7.6, GROUND_Y, pkc.z);
    zg.group.rotation.y = Math.PI / 2;
    this.city.add(zg.group);
    this.ticks.push(zg.tick);
    this.addPickable(zg.group, { kind: 'zoo' });
    this.zooAt = { x: pkc.x - 7.6, z: pkc.z };
    this.fixedLabels.push({ el: this.makeLabel('Omaha Zoo', 'zoo', () => this.cb.onPick({ kind: 'zoo' })), pos: new THREE.Vector3(pkc.x - 7.6, GROUND_Y + 7.4, pkc.z), always: true });
    // At the east end, the Theater, where Kan makes videos.
    const th2 = theaterHouse();
    th2.group.position.set(pkc.x + 7.6, GROUND_Y, pkc.z);
    th2.group.rotation.y = -Math.PI / 2;
    this.city.add(th2.group);
    this.ticks.push(th2.tick);
    this.addPickable(th2.group, { kind: 'theater' });
    this.theaterAt = { x: pkc.x + 7.6, z: pkc.z };
    this.fixedLabels.push({ el: this.makeLabel('The Theater', 'zoo', () => this.cb.onPick({ kind: 'theater' })), pos: new THREE.Vector3(pkc.x + 9.2, GROUND_Y + th2.top + 0.6, pkc.z), always: true });

    // Every channel's building. One that wasn't here last time rises out of the ground.
    // So does one that just moved to another neighborhood.
    // One that got bigger grows up from the height it was.
    const known = this.knownPlots;
    const next = new Map<string, { district: string; size: number; top: number }>();
    let newest: string | null = null;
    for (const p of data.plots) {
      const was = known?.get(p.channelId);
      const rise = Boolean(known && (!was || was.district !== p.district));
      const grow = !rise && was && p.size > was.size ? was.top : null;
      const top = this.addPlot(grid, p, rise, grow);
      next.set(p.channelId, { district: p.district, size: p.size, top });
      if (known && !was) newest = p.channelId;
    }
    this.knownPlots = next;
    // A brand-new building: go and watch it go up.
    if (newest && this.mode === 'map') {
      const v = this.plots.get(newest);
      if (v) setTimeout(() => this.focus(v.center, 2), 50);
    }

    // Free lots: the first few that no proposal takes.
    const proposed = new Set(data.proposals.filter((p) => p.lot).map((p) => `${p.lot!.cx},${p.lot!.cz}`));
    for (const f of L.free.slice(0, 3)) {
      if (proposed.has(`${f.cx},${f.cz}`)) continue;
      const lot = freeLot();
      const c = grid.cellCenter(f.cx, f.cz);
      lot.group.position.set(c.x, GROUND_Y, c.z);
      lot.group.rotation.y = grid.door(f.cx, f.cz).facing === -1 ? Math.PI : 0;
      lot.group.userData.freeKey = `${f.cx},${f.cz}`;
      this.addPickable(lot.group, { kind: 'free' });
      this.city.add(lot.group);
    }

    // Everything else is still countryside.
    const used = new Set<string>([...data.plots.map((p) => `${p.cx},${p.cz}`), ...L.free.slice(0, 3).map((f) => `${f.cx},${f.cz}`)])
    for (const b of [L.townHall, L.park]) for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) used.add(`${b.cx + dx},${b.cz + dz}`);
    // Near what's built, the gaps fill in as ordinary town: homes, little shops, a
    // plaza, parking, a garden. Out toward the edges it stays green.
    const builtCells = [...data.plots.map((p) => ({ cx: p.cx, cz: p.cz })), { cx: L.townHall.cx, cz: L.townHall.cz }, { cx: L.park.cx, cz: L.park.cz }];
    const FILL: Filler[] = ['homes', 'homes', 'homes', 'shops', 'shops', 'plaza', 'parking', 'garden'];
    for (let cz = 0; cz < L.rows; cz++) for (let cx = 0; cx < L.cols; cx++) {
      if (used.has(`${cx},${cz}`)) continue;
      const seed = cx * 131 + cz * 977;
      const near = Math.min(...builtCells.map((b) => Math.max(Math.abs(b.cx - cx), Math.abs(b.cz - cz))));
      const edge = cx === 0 || cz === 0 || cx === L.cols - 1 || cz === L.rows - 1;
      const roll = (hash(`fill:${cx},${cz}`) % 100) / 100;
      // Inside the green belt it's all town, with a pocket park now and then.
      const town = roll < (edge ? 0.6 : near <= 1 ? 0.92 : 0.82);
      const gr = town ? townscape(FILL[hash(`kind:${cx},${cz}`) % FILL.length], seed) : grove(seed);
      const c = grid.cellCenter(cx, cz);
      gr.group.position.set(c.x, GROUND_Y - 0.02, c.z);
      if (town) gr.group.rotation.y = grid.door(cx, cz).facing === -1 ? Math.PI : 0;
      gr.group.userData.freeKey = `${cx},${cz}`;
      if (gr.tick) this.ticks.push(gr.tick);
      this.addPickable(gr.group, { kind: 'free' });
      this.city.add(gr.group);
    }

    // District names float over their neighborhoods.
    for (const d of L.districts) {
      if (!d.cells.length) continue;
      const pts = d.cells.map((c) => grid.cellCenter(c.cx, c.cz));
      const x = pts.reduce((n, p) => n + p.x, 0) / pts.length;
      const z = pts.reduce((n, p) => n + p.z, 0) / pts.length;
      const el = document.createElement('div');
      el.className = 'kc-district';
      el.textContent = d.name;
      this.labels.appendChild(el);
      this.fixedLabels.push({ el, pos: new THREE.Vector3(x, 0.5, z), always: true });
    }

    // Traffic.
    const r = rng(7);
    const n = Math.min(14, 4 + grid.blocksX * 2);
    for (let i = 0; i < n; i++) {
      const k = Math.floor(r() * (grid.blocksX + 1)), m = Math.floor(r() * (grid.blocksZ + 1));
      const obj = this.noShadows(car(i));
      const p = grid.node(k, m);
      obj.position.set(p.x, 0.1, p.z);
      this.city.add(obj);
      this.cars.push({ obj, pos: { ...p }, off: { x: 0, z: 0 }, isCar: true, path: [], speed: 7 + r() * 4, lateral: 1.25, wait: r() * 2, phase: 0, k, m, pk: -1, pm: -1 });
    }

    // Clouds drifting over.
    for (let i = 0; i < 6; i++) {
      const cloud = new THREE.Group();
      const cm = new THREE.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, roughness: 1, flatShading: true });
      for (let j = 0; j < 4; j++) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(2 + r() * 2, 7, 5), cm);
        s.position.set(j * 2.6 - 4, r() * 1.2, r() * 2);
        cloud.add(s);
      }
      // They drift behind the island, in the sky, never over the buildings.
      const y = 18 + r() * 22;
      const back = -Math.max(W, D) / 2 - 25 - r() * 30;
      const speed = 1 + r() * 1.5;
      const span = W + D + 80;
      const off = r() * span;
      this.city.add(cloud);
      this.ticks.push((t) => {
        const k = ((t * speed + off) % span) - span / 2;
        cloud.position.set(back + k * 0.7071, y, back - k * 0.7071);
      });
    }

    // The Market, off the near edge of town.
    this.strip = buildStrip(grid, data.apps);
    this.appLabels.clear();
    if (this.strip) {
      this.city.add(this.strip.group);
      this.ticks.push(...this.strip.ticks);
      for (const lot of this.strip.lots) {
        this.addPickable(lot.group, { kind: 'app', id: lot.app.id });
        const label = this.makeLabel(lot.app.title, 'app', () => this.cb.onPick({ kind: 'app', id: lot.app.id }));
        const b = label.querySelector('.kc-badge') as HTMLSpanElement;
        const money = lot.app.earnedCents > 0 ? `$${Math.round(lot.app.earnedCents / 100).toLocaleString()} earned` : lot.app.price ?? '';
        // Made in the last few days: say so, ahead of the price.
        const fresh = Boolean(lot.app.at && Date.now() - lot.app.at < NEW_MS);
        b.textContent = fresh ? 'New' : money;
        b.dataset.tone = fresh ? 'new' : lot.app.tier === 'earning' ? 'gold' : lot.app.tier === 'selling' ? 'selling' : '';
        b.style.display = b.textContent ? '' : 'none';
        label.dataset.fresh = fresh ? '1' : '';
        label.dataset.tier = lot.app.tier;
        this.appLabels.set(lot.app.id, label);
      }
      const gl = this.makeLabel('The Market', 'strip', () => this.focusStrip());
      this.fixedLabels.push({ el: gl, pos: new THREE.Vector3(this.strip.gate.x, 10.5, this.strip.gate.z), always: true });
    }
    // The Sprout Field, out west, down a dirt road.
    this.field = buildField(grid);
    this.city.add(this.field.group);
    this.ticks.push(...this.field.ticks);
    {
      const f = this.field.bounds;
      this.fixedLabels.push({ el: this.makeLabel('Sprout Field', 'field', () => this.cb.onPick({ kind: 'field' })), pos: new THREE.Vector3((f.x0 + f.x1) / 2, 6, f.z0 + 1), always: true });
    }
    // The Game Park, out east, across a short road.
    this.games = buildGamePark(grid);
    this.city.add(this.games.group);
    this.ticks.push(...this.games.ticks);
    {
      const b = this.games.bounds;
      this.fixedLabels.push({ el: this.makeLabel('Game Park', 'games', () => this.focusGames()), pos: new THREE.Vector3((b.x0 + b.x1) / 2, 7, b.z0 + 1), always: true });
      for (const lot of this.games.lots) {
        const id = lot.id;
        this.addPickable(lot.group, { kind: 'game', id });
        this.fixedLabels.push({ el: this.makeLabel(GAMES[id].name, 'game', () => this.cb.onPick({ kind: 'game', id })), pos: new THREE.Vector3(lot.center.x, GROUND_Y + lot.top, lot.center.z), always: false });
      }
    }
    // The sea: town, the Strip, the field and the Game Park are islands with sandy shores.
    this.sea = buildSea([
      this.games.bounds,
      { x0: -W / 2 - 3, z0: -D / 2 - 3, x1: W / 2 + 3, z1: D / 2 + 3 },
      ...(this.strip ? [this.strip.bounds] : []),
      this.field.bounds,
    ]);
    this.sea.group.userData.dynamic = true;
    this.city.add(this.sea.group);
    this.sea.setSky(this.sky);
    { const sea = this.sea; this.ticks.push((t) => sea.tick(t)); }
    const reachZ = this.strip ? this.strip.bounds.z1 * 2 : D;
    const shadowSize = Math.max(W, D, reachZ) * 0.72;
    const sc = this.sun.shadow.camera;
    sc.left = -shadowSize; sc.right = shadowSize; sc.top = shadowSize; sc.bottom = -shadowSize;
    sc.near = 1; sc.far = 400;
    sc.updateProjectionMatrix();

    this.kan = null;
    this.mergeStatic();
    this.setSky(this.sky);
  }

  /**
   * Fold everything that never moves into one mesh per material. A city is a few
   * thousand little boxes; drawn one by one that's a few thousand draw calls, which
   * an integrated GPU can't keep up with. Merged, it's a few dozen.
   */
  private mergeStatic() {
    this.city.updateMatrixWorld(true);
    const buckets = new Map<string, { material: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>();
    const victims: THREE.Mesh[] = [];
    const moving = (o: THREE.Object3D) => {
      for (let x: THREE.Object3D | null = o; x && x !== this.city; x = x.parent) if (x.userData.dynamic) return true;
      return false;
    };
    this.city.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material)) return;
      if (!sharedMaterials.has(m.material) || !m.visible || moving(m)) return;
      let g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      if (g.index) g = g.toNonIndexed();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}`;
      const b = buckets.get(key) ?? { material: m.material, cast: m.castShadow, geos: [] };
      b.geos.push(g);
      buckets.set(key, b);
      victims.push(m);
    });
    for (const m of victims) m.removeFromParent();
    for (const b of buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.city.add(mesh);
    }
  }

  private roadMarkings(grid: Grid) {
    const dashGeo = new THREE.BoxGeometry(1.4, 0.04, 0.16);
    const stripeGeo = new THREE.BoxGeometry(0.5, 0.04, ROAD * 0.75);
    const white = mat('#e9e6ef', { rough: 0.9 });
    const dashes: THREE.Matrix4[] = [];
    const stripes: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion();
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const one = new THREE.Vector3(1, 1, 1);
    for (let m = 0; m <= grid.blocksZ; m++) {
      const z = grid.lineZ(m);
      for (let k = 0; k < grid.blocksX; k++) {
        const x0 = grid.lineX(k) + ROAD / 2 + 1.5, x1 = grid.lineX(k + 1) - ROAD / 2 - 1.5;
        for (let x = x0; x < x1; x += 3) dashes.push(new THREE.Matrix4().compose(new THREE.Vector3(x + 0.7, 0.12, z), q, one));
      }
    }
    for (let k = 0; k <= grid.blocksX; k++) {
      const x = grid.lineX(k);
      for (let m = 0; m < grid.blocksZ; m++) {
        const z0 = grid.lineZ(m) + ROAD / 2 + 1.5, z1 = grid.lineZ(m + 1) - ROAD / 2 - 1.5;
        for (let z = z0; z < z1; z += 3) dashes.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0.12, z + 0.7), turn, one));
      }
    }
    // Crosswalks on the inner intersections.
    for (let k = 1; k < grid.blocksX; k++) for (let m = 1; m < grid.blocksZ; m++) {
      const c = grid.node(k, m);
      for (let i = -2; i <= 2; i++) {
        stripes.push(new THREE.Matrix4().compose(new THREE.Vector3(c.x + i * 0.9, 0.12, c.z - ROAD / 2 - 0.9), turn, new THREE.Vector3(0.9, 1, 0.5)));
        stripes.push(new THREE.Matrix4().compose(new THREE.Vector3(c.x - ROAD / 2 - 0.9, 0.12, c.z + i * 0.9), q, new THREE.Vector3(0.9, 1, 0.5)));
      }
    }
    const a = new THREE.InstancedMesh(dashGeo, white, dashes.length);
    dashes.forEach((m, i) => a.setMatrixAt(i, m));
    const b = new THREE.InstancedMesh(stripeGeo, white, stripes.length);
    stripes.forEach((m, i) => b.setMatrixAt(i, m));
    a.receiveShadow = b.receiveShadow = true;
    this.city.add(a, b);
  }

  private litFor(p: CityPlot) {
    // Old Town keeps its lights off: nobody's working there.
    if (p.attention === 'muted' || p.quiet) return 0;
    const recent = p.lastActivityAt ? Math.max(0, 1 - (Date.now() - p.lastActivityAt) / (30 * 86400_000)) : 0;
    const base = p.attention === 'quiet' ? 0.15 : p.attention === 'active' ? 0.5 : 0.25;
    return Math.min(0.85, base + recent * 0.35 + Math.min(0.15, p.recentActivity * 0.03));
  }

  private addPlot(grid: Grid, p: CityPlot, rise = false, grewFrom: number | null = null): number {
    const seed = hash(p.channelId);
    const style = p.style ?? {};
    const themed = style.theme ? THEME_COLORS[style.theme] : null;
    const built = building(style.building ?? p.archetype, {
      size: p.size, seed, lit: this.litFor(p), muted: p.attention === 'muted',
      wall: style.walls ?? themed?.walls, roof: style.roof ?? themed?.roof,
    });
    if (style.theme) {
      // A theme's decorations go on before the building's placed, in its own coordinates.
      const tick = decorate(style.theme, built.group, built.top, seed);
      if (tick) {
        const prev = built.tick;
        built.tick = prev ? (t, dt) => { prev(t, dt); tick(t, dt); } : tick;
      }
    }
    if (grewFrom !== null && built.top > 0) {
      // It got bigger: build it up from where it was, with a pulse when it tops out.
      built.group.userData.dynamic = true;
      const g = built.group;
      const from = Math.min(1, Math.max(0.1, grewFrom / built.top));
      g.scale.set(1, from, 1);
      this.effects.push({ t: -0.2, life: 2.4, update: (k) => {
        const e = k <= 0 ? 0 : 1 - Math.pow(1 - k, 3);
        g.scale.set(1, from + (1 - from) * e, 1);
      } });
      setTimeout(() => this.pulse(p.channelId), 1800);
    }
    if (rise) {
      // Kept out of the merge so it can grow.
      built.group.userData.dynamic = true;
      built.group.scale.set(1, 0.02, 1);
      const g = built.group;
      this.effects.push({ t: -0.3, life: 1.8, update: (k) => {
        // Ease out with a little overshoot, like it popped up.
        const e = k <= 0 ? 0.02 : 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);
        g.scale.set(1, Math.max(0.02, e), 1);
      } });
      setTimeout(() => this.pulse(p.channelId, { kanGoes: true }), 700);
    }
    const c = grid.cellCenter(p.cx, p.cz);
    const d = grid.door(p.cx, p.cz);
    built.group.position.set(c.x, GROUND_Y, c.z);
    built.group.rotation.y = d.facing === -1 ? Math.PI : 0;
    this.addPickable(built.group, { kind: 'plot', id: p.channelId });
    this.city.add(built.group);
    this.tops.set(`${p.cx},${p.cz}`, built.top);
    if (built.tick) this.ticks.push(built.tick);

    // A beam of light over a building whose bot is at work.
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 1.6, 26, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: '#8b5cf6', transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    );
    beacon.position.set(c.x, GROUND_Y + built.top + 13, c.z);
    beacon.visible = false;
    this.city.add(beacon);

    const label = this.makeLabel(p.name, 'plot', () => this.cb.onPick({ kind: 'plot', id: p.channelId }));
    const importance = (p.recentActivity * 4) + Math.log2(1 + p.cards) + (p.apps ? 2 : 0) + (p.lastActivityAt ? Math.max(0, 6 - (Date.now() - p.lastActivityAt) / (5 * 86400_000)) : 0) - (p.attention === 'muted' ? 20 : 0);
    const view: PlotView = { plot: p, center: c, facing: d.facing, built, label, beacon, crane: null, shrooms: [], importance, yours: null };
    this.plots.set(p.channelId, view);
    return built.top;
  }

  /** Shrooms live in the front yard, a few steps from the street. */
  private placeShrooms(v: PlotView) {
    for (const s of v.shrooms) s.obj.removeFromParent();
    v.shrooms = [];
    const list = v.plot.shrooms.slice(0, 8);
    list.forEach((s, i) => {
      const obj = this.noShadows(shroomFigure(hash(s.id), s.automatic));
      const x = 1.6 + (i % 4) * 0.75;
      const z = 4.1 - Math.floor(i / 4) * 0.7;
      obj.position.set(v.facing === 1 ? x : -x, 0.02, v.facing === 1 ? z : -z);
      obj.scale.setScalar(1.25);
      v.built.group.parent?.add(obj);
      obj.position.add(new THREE.Vector3(v.center.x, GROUND_Y, v.center.z));
      const hop = Boolean(s.lastRanAt && Date.now() - s.lastRanAt < 6 * 3600_000);
      v.shrooms.push({ obj, hop, phase: i * 0.7 });
    });
  }

  private lightPlot(v: PlotView) {
    const L = LIGHT[this.sky];
    const busy = v.plot.bot.status === 'working' || Boolean(v.plot.building);
    for (const m of v.built.windows) m.emissiveIntensity = busy ? Math.max(L.windows, 0.9) * 1.6 : L.windows;
  }

  private syncPlots(data: CityData) {
    for (const p of data.plots) {
      const v = this.plots.get(p.channelId);
      if (!v) continue;
      const shroomsChanged = JSON.stringify(v.plot.shrooms) !== JSON.stringify(p.shrooms) || !v.shrooms.length;
      v.plot = p;
      if (shroomsChanged) this.placeShrooms(v);
      this.lightPlot(v);
      const working = p.bot.status === 'working';
      v.beacon.visible = working;
      // A crane while an app is being built here.
      if (p.building && !v.crane) {
        const c = crane(Math.max(10, v.built.top + 3), '#f2b632');
        c.group.position.set(v.center.x + 3.8, GROUND_Y, v.center.z - 3.8 * v.facing);
        this.city.add(c.group);
        v.crane = c;
      } else if (!p.building && v.crane) {
        v.crane.group.removeFromParent();
        v.crane = null;
      }
      // Where your own time went today (Kanwatch): a warm ring, brighter the longer you stayed.
      const mins = p.yourTime?.minutes ?? 0;
      if (mins && !v.yours) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(5.2, 6.4, 40),
          new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(v.center.x, GROUND_Y + 0.06, v.center.z);
        this.city.add(ring);
        v.yours = ring;
      } else if (!mins && v.yours) { v.yours.removeFromParent(); v.yours = null; }
      if (v.yours) (v.yours.material as THREE.MeshBasicMaterial).opacity = Math.min(0.75, 0.25 + mins / 120);
      const badge = p.waiting.length + p.bot.asks.length;
      v.label.querySelector('.kc-name')!.textContent = p.name;
      const b = v.label.querySelector('.kc-badge') as HTMLSpanElement;
      b.textContent = badge ? String(badge) : working ? '●' : p.building ? '◆' : p.isNew ? 'New' : '';
      b.dataset.tone = badge ? 'needs' : working ? 'working' : p.building ? 'building' : p.isNew ? 'new' : '';
      b.style.display = b.textContent ? '' : 'none';
      v.label.dataset.muted = p.attention === 'muted' || p.quiet ? '1' : '';
    }
  }

  private syncProposals(data: CityData) {
    if (!this.grid) return;
    const want = new Map(data.proposals.filter((p) => p.lot).map((p) => [p.name, p]));
    for (const [name, lot] of this.proposalLots) {
      if (!want.has(name)) { lot.group.removeFromParent(); lot.label.remove(); this.proposalLots.delete(name); }
    }
    for (const [name, p] of want) {
      if (this.proposalLots.has(name)) continue;
      const site = constructionSite();
      const c = this.grid.cellCenter(p.lot!.cx, p.lot!.cz);
      site.group.position.set(c.x, GROUND_Y, c.z);
      this.addPickable(site.group, { kind: 'proposal', name });
      this.city.add(site.group);
      if (site.tick) this.ticks.push(site.tick);
      const label = this.makeLabel(name, 'proposal', () => this.cb.onPick({ kind: 'proposal', name }));
      (label.querySelector('.kc-badge') as HTMLSpanElement).textContent = 'Kan wants to build';
      (label.querySelector('.kc-badge') as HTMLSpanElement).dataset.tone = 'proposal';
      this.fixedLabels.push({ el: label, pos: new THREE.Vector3(c.x, GROUND_Y + site.top, c.z), always: true });
      this.proposalLots.set(name, { group: site.group, label });
    }
  }

  // ---------- The Sprout Field ----------

  /** Swing over to the Game Park. */
  focusGames() {
    if (!this.games || this.mode !== 'map') return;
    const b = this.games.bounds;
    this.focus({ x: (b.x0 + b.x1) / 2, z: 0 }, 1.8);
  }

  /** Swing over to the field. */
  focusField() {
    if (!this.field || this.mode !== 'map') return;
    const b = this.field.bounds;
    this.focus({ x: (b.x0 + b.x1) / 2, z: 0 }, 1.6);
  }

  private releaseSprouts(data: CityData) {
    const want = new Set((data.field ?? []).map((s) => s.id));
    for (const [id, v] of this.sproutViews) {
      if (want.has(id)) continue;
      // Gone from the field: off to the city, or pulled. Either way it pops out and goes.
      v.label.remove();
      this.fixedLabels = this.fixedLabels.filter((l) => l.el !== v.label);
      this.pickables = this.pickables.filter((x) => x !== v.proxy);
      v.proxy.removeFromParent();
      v.proxy.geometry.dispose();
      v.leaving = this.elapsed;
      this.leavingSprouts.push(v);
      this.sproutViews.delete(id);
      this.sproutLeftAt = performance.now();
    }
  }

  private syncField(data: CityData) {
    const f = this.field;
    if (!f) return;
    const want = new Map((data.field ?? []).map((s) => [s.id, s]));
    this.releaseSprouts(data);
    const taken = new Set([...this.sproutViews.values()].map((v) => v.slot));
    const fresh = [...want.values()].filter((s) => !this.sproutViews.has(s.id)).sort((a, b) => a.plantedAt - b.plantedAt);
    for (const s of fresh) {
      const slot = f.slots.findIndex((_, i) => !taken.has(i));
      if (slot < 0) break;
      taken.add(slot);
      const at = f.slots[slot];
      const v = sproutView(s, at, GROUND_Y);
      this.fieldLayer.add(v.group);
      const proxy = this.addPickable(new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, 2.6)), { kind: 'sprout', id: s.id }, { x: at.x, y: GROUND_Y + 1.4, z: at.z });
      const label = this.makeLabel(s.title, 'sprout', () => this.cb.onPick({ kind: 'sprout', id: s.id }));
      this.fixedLabels.push({ el: label, pos: new THREE.Vector3(at.x, GROUND_Y + 2.4, at.z) });
      this.sproutViews.set(s.id, { ...v, label, proxy, slot });
    }
    for (const [id, v] of this.sproutViews) {
      const s = want.get(id)!;
      v.sprout = s;
      v.depth = Math.max(0.3, 2.25 - 1.95 * Math.min(1, s.growth / 100));
      const b = v.label.querySelector('.kc-badge') as HTMLSpanElement;
      b.textContent = s.ready ? 'Ready for the city' : s.raining ? 'Growing' : '';
      b.dataset.tone = s.ready ? 'ready' : s.raining ? 'rain' : '';
      b.style.display = b.textContent ? '' : 'none';
    }
  }

  private stepField(t: number, dt: number) {
    for (const v of this.sproutViews.values()) stepSprout(v, t, dt, GROUND_Y);
    if (!this.leavingSprouts.length) return;
    this.leavingSprouts = this.leavingSprouts.filter((v) => {
      const alive = stepSprout(v, t, dt, GROUND_Y);
      if (!alive) v.group.removeFromParent();
      return alive;
    });
  }

  // ---------- Citizens ----------

  private doorOf(plotId: string): (Vec & { m: number }) | null {
    const v = this.plots.get(plotId);
    if (!v || !this.grid) return null;
    return this.grid.door(v.plot.cx, v.plot.cz);
  }

  private townHallSpot(i: number): Vec & { m: number } {
    const L = this.data!.layout;
    const d = this.grid!.door(L.townHall.cx, L.townHall.cz + 1);
    // The queue runs along the street in front of Town Hall's steps.
    return { x: d.x + 5.6 - i * 2.8, z: d.z, m: d.m };
  }

  private parkSpot(r: () => number): Vec & { m: number } {
    const L = this.data!.layout;
    const d = this.grid!.door(L.park.cx + (r() < 0.5 ? 0 : 1), L.park.cz + 1);
    return { x: d.x + (r() - 0.5) * 6, z: d.z, m: d.m };
  }

  private syncCitizens(data: CityData, first: boolean) {
    if (!this.grid) return;
    const present = new Set<string>();
    const queue = data.plots.filter((p) => p.bot.status === 'needs');
    for (const p of data.plots) {
      // Every channel has a resident. One whose bot is off stays home, by the door, ready to chat.
      present.add(p.channelId);
      let c = this.citizens.get(p.channelId);
      if (!c) {
        const fig = botFigure(hash(p.channelId));
        fig.group.scale.setScalar(1.7);
        const home = this.doorOf(p.channelId)!;
        fig.group.position.set(home.x, GROUND_Y, home.z);
        this.city.add(fig.group);
        const label = this.makeLabel(p.resident.name, 'bot', () => this.cb.onPick({ kind: 'bot', id: p.channelId }));
        label.style.setProperty('--dot', fig.color);
        const bubble = document.createElement('div');
        bubble.className = 'kc-bubble';
        // What it's asking is between you and it: tapping opens its own conversation.
        bubble.addEventListener('click', () => this.cb.onPick({ kind: 'bot', id: p.channelId }));
        this.labels.appendChild(bubble);
        c = { plotId: p.channelId, status: p.bot.status, fig, label, bubble, goal: '', hold: 0, sayUntil: 0, walker: { obj: fig.group, pos: { x: home.x, z: home.z }, off: { x: 0, z: 0 }, path: [], speed: 4.2 + (hash(p.channelId) % 10) / 10, lateral: ((hash(p.channelId) % 7) - 3) * 0.45, wait: 0, phase: Math.random() * 6 } };
        this.citizens.set(p.channelId, c);
        // A bot that just joined arrives by cab.
        if (!first && !this.seenCitizens.has(p.channelId)) this.arriveByCab(c, home);
        this.seenCitizens.add(p.channelId);
      }
      c.status = p.bot.status;
      // On duty, it wears its sweatband.
      c.fig.band.visible = p.bot.status !== 'off';
      const nameEl = c.label.querySelector('.kc-name');
      if (nameEl && nameEl.textContent !== p.resident.name) nameEl.textContent = p.resident.name;
      this.route(c, p, queue.findIndex((q) => q.channelId === p.channelId));
      if (performance.now() < c.sayUntil) continue;
      c.bubble.innerHTML = '';
      // Only the bot at the front of the line speaks up; the rest wait their turn.
      if (p.bot.status === 'needs' && queue[0]?.channelId === p.channelId && this.workshop?.plotId !== p.channelId) {
        const t = document.createElement('div');
        t.className = 'kc-bubble-kicker';
        t.textContent = queue.length > 1 ? `Needs you · ${queue.length} in line` : 'Needs you';
        const b = document.createElement('div');
        const w = p.waiting[0];
        b.textContent = w ? (w.kind === 'use_app' ? `Want “${w.title}”?` : `Can I build “${w.title}”?`) : p.bot.asks[0] ?? '';
        c.bubble.append(t, b);
      } else if (p.made && this.workshop?.plotId !== p.channelId) {
        const t = document.createElement('div');
        t.className = 'kc-bubble-kicker';
        t.textContent = 'New for you';
        const b = document.createElement('div');
        b.textContent = `I made you “${p.made.title}”`;
        c.bubble.append(t, b);
      }
      c.made = Boolean(p.made);
    }
    for (const [id, c] of this.citizens) {
      if (present.has(id)) continue;
      c.fig.group.removeFromParent();
      c.label.remove();
      c.bubble.remove();
      this.citizens.delete(id);
    }
  }

  private route(c: Citizen, p: CityPlot, queueIndex: number) {
    const home = this.doorOf(p.channelId);
    if (!home || performance.now() < c.hold) return;
    let goal = '';
    let to: (Vec & { m: number }) | null = null;
    if (p.bot.status === 'working') { goal = 'work'; to = home; }
    else if (p.bot.status === 'needs') { goal = `hall:${queueIndex}`; to = this.townHallSpot(Math.max(0, queueIndex)); }
    else if (p.bot.status === 'paused' || p.bot.status === 'off') { goal = 'home'; to = home; }
    else { goal = c.goal.startsWith('wander') ? c.goal : 'wander'; }
    if (goal === c.goal) return;
    c.goal = goal;
    c.walker.inside = false;
    c.walker.obj.visible = true;
    if (to) this.walkTo(c.walker, to);
    else c.walker.path = [];
  }

  private walkTo(w: Walker, to: Vec & { m: number }) {
    if (!this.grid) return;
    // Snap to the nearest street first, in case it was set down off one.
    w.path = this.grid.route(this.snap(w.pos), to);
  }

  private snap(p: Vec): Vec {
    const g = this.grid!;
    const n = g.nearestNode(p);
    const node = g.node(n.k, n.m);
    // On whichever road line is closer.
    return Math.abs(p.z - node.z) < Math.abs(p.x - node.x) ? { x: p.x, z: node.z } : { x: node.x, z: p.z };
  }

  private arriveByCab(c: Citizen, home: Vec & { m: number }) {
    const g = this.grid!;
    const cab = this.noShadows(car(0, true));
    const start = g.node(0, home.m);
    // Born in the Sprout Field: the cab comes down the dirt road from its gate.
    const fromField = this.field && performance.now() - this.sproutLeftAt < 20_000 ? this.field : null;
    const from = fromField ? { x: fromField.gate.x + 2, z: 0 } : { x: start.x - 6, z: start.z };
    cab.position.set(from.x, 0.1, from.z);
    this.city.add(cab);
    c.walker.obj.visible = false;
    const route = fromField ? [{ x: start.x, z: 0 }, { x: start.x, z: start.z }, { x: home.x, z: home.z }] : [{ x: start.x, z: start.z }, { x: home.x, z: home.z }];
    const walker: Walker = { obj: cab, pos: { ...from }, off: { x: 0, z: 0 }, isCar: true, path: route, speed: 12, lateral: 1.25, wait: fromField ? 1.8 : 0.8, phase: 0 };
    const entry = { walker, leaving: false, onArrive: () => {
      c.walker.obj.visible = !c.walker.inside;
      // The cab drives on out of town.
      walker.path = [{ x: g.lineX(g.blocksX) + 10, z: home.z }];
      entry.leaving = true;
    } };
    this.cabs.push(entry);
  }

  private syncKan() {
    if (!this.grid) return;
    if (!this.kan) {
      // Kan gets around town in a flying saucer, low over the streets.
      const saucer = ufo();
      const obj = saucer.group;
      obj.scale.setScalar(1.5);
      obj.rotation.order = 'YXZ';
      const s = this.townHallSpot(-4);
      obj.position.set(s.x, KAN_HOVER, s.z);
      this.city.add(obj);
      this.kanUfo = saucer;
      this.kan = { obj, pos: { x: s.x, z: s.z }, off: { x: 0, z: 0 }, path: [], speed: 7, lateral: 0, wait: 2, phase: 0 };
      this.kanBubble = document.createElement('div');
      this.kanBubble.className = 'kc-bubble kc-bubble-kan';
      this.kanBubble.addEventListener('click', () => this.cb.onPick({ kind: 'kan' }));
      this.labels.appendChild(this.kanBubble);
      const lab = this.makeLabel('Kan', 'kan', () => this.cb.onPick({ kind: 'kan' }));
      this.fixedLabels.push({ el: lab, pos: obj.position, always: true });
      lab.dataset.follow = '1';
    }
    this.renderKanBubble();
  }

  /** What Kan's bubble says: what you just asked it to do, else what's waiting. */
  private renderKanBubble() {
    const b = this.kanBubble;
    const data = this.data;
    if (!b || !data) return;
    const note = this.kanNote && this.kanNote.until > performance.now() ? this.kanNote : null;
    const th = data.townHall;
    let kicker = 'Kan', text = '';
    if (note) { kicker = note.kicker; text = note.text; }
    else if (th.passRunning) { kicker = 'Kan is thinking'; text = 'Reading everything you gave me…'; }
    else if (data.kanThread?.unseen) { kicker = 'Kan found something'; text = data.kanThread.last ?? 'Tap me, I found something for you.'; }
    b.innerHTML = '';
    if (text) {
      const k = document.createElement('div');
      k.className = 'kc-bubble-kicker';
      k.textContent = kicker;
      const t = document.createElement('div');
      t.textContent = text;
      b.append(k, t);
    }
    // A bot in line at Town Hall speaks first; Kan waits, unless you're talking to it.
    this.kanSays = Boolean(text) && (Boolean(note) || !data.plots.some((p) => p.bot.status === 'needs'));
  }

  /**
   * Work in flight on the map. Over each building where something is being done for
   * you, a bubble says who's on it and the latest step; from Kan, who keeps track of
   * it all, a trail of light runs to it while it's in hand, following Kan around. When a job starts,
   * Kan flies the work over; when one finishes or needs you, the building lights up.
   */
  private syncJobs(data: CityData, first: boolean) {
    if (!this.grid) return;
    const L = data.layout;
    const now = Date.now();
    const shown = (data.jobs ?? []).filter((j) => j.state !== 'done' && j.state !== 'failed' || now - j.at < JOB_DONE_SHOWN_MS);
    const byPlace = new Map<string, CityJob[]>();
    for (const j of shown) {
      const place = j.channelId && this.plots.has(j.channelId) ? j.channelId : 'townhall';
      byPlace.set(place, [...(byPlace.get(place) ?? []), j]);
    }

    // What changed since last time: a job handed over, finished, or stuck on a question.
    const prev = this.jobStates;
    this.jobStates = new Map((data.jobs ?? []).map((j) => [j.id, j.state]));
    if (prev && !first) {
      for (const j of data.jobs ?? []) {
        const was = prev.get(j.id);
        if (was === j.state) continue;
        const where = j.channelId && this.plots.has(j.channelId) ? j.channelId : 'townhall';
        if (!was && j.worker === 'claude' && j.state === 'waiting') {
          this.pulse(where, { kanGoes: true });
          this.kanSay(`Taking “${j.title}” over to ${j.who}.`, 'Handing it off', 9000);
        } else if (j.state === 'done') {
          this.pulse(where, { tone: 'write' });
          if (j.worker === 'claude') this.kanSay(`${j.who} finished “${j.title}”.`, 'Done', 9000);
        } else if (j.state === 'asking') {
          this.pulse(where, { tone: 'read' });
          this.kanSay(`${j.who} has a question on “${j.title}”.`, 'Needs you', 9000);
        } else if (j.state === 'working' && was === 'waiting') {
          this.pulse(where, { tone: 'read' });
        }
      }
    }

    for (const [place, v] of this.jobViews) {
      if (byPlace.has(place)) continue;
      v.bubble.remove();
      this.dropTrail(v);
      this.dropRing(v);
      this.jobViews.delete(place);
    }
    const hall = this.grid.blockCenter(L.townHall.cx, L.townHall.cz);
    for (const [place, jobs] of byPlace) {
      const lead = jobs[0];
      const pv = this.plots.get(place);
      const center = pv ? pv.center : hall;
      const top = pv ? pv.built.top : 9;
      let v = this.jobViews.get(place);
      if (!v) {
        const bubble = document.createElement('div');
        bubble.className = 'kc-bubble kc-bubble-job';
        this.labels.appendChild(bubble);
        v = { bubble, at: new THREE.Vector3(center.x, GROUND_Y + top + 1.2, center.z), trail: null, ring: null, flow: 0, key: '' };
        this.jobViews.set(place, v);
      }
      const view = v;
      view.at.set(center.x, GROUND_Y + top + 1.2, center.z);
      view.bubble.onclick = () => this.cb.onPick(lead.worker === 'claude' ? { kind: 'kan' } : { kind: 'plot', id: place });

      const key = JSON.stringify(jobs.map((j) => [j.id, j.state, j.step, j.title]));
      if (key !== view.key) {
        view.key = key;
        view.bubble.dataset.state = lead.state;
        view.bubble.innerHTML = '';
        const k = document.createElement('div');
        k.className = 'kc-bubble-kicker';
        k.textContent = `${lead.who} · ${JOB_WORD[lead.state]}`;
        const t = document.createElement('div');
        t.className = 'kc-job-title';
        t.textContent = lead.title;
        view.bubble.append(k, t);
        if (lead.step) {
          const st = document.createElement('div');
          st.className = 'kc-job-step';
          st.textContent = lead.step;
          view.bubble.append(st);
        }
        const more = jobs.length - 1;
        if (more > 0) {
          const m = document.createElement('div');
          m.className = 'kc-job-more';
          m.textContent = `+${more} more ${more === 1 ? 'job' : 'jobs'}`;
          view.bubble.append(m);
        }
      }

      if (pv) {
        if (!view.ring) {
          view.ring = new THREE.Mesh(
            new THREE.RingGeometry(3.2, 3.8, 56),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          view.ring.rotation.x = -Math.PI / 2;
          this.city.add(view.ring);
        }
        view.ring.position.set(center.x, GROUND_Y + 0.12, center.z);
        view.ring.scale.setScalar(1);
        view.ring.userData.base = view.ring.scale.x;
        view.ring.userData.state = lead.state;
        (view.ring.material as THREE.MeshBasicMaterial).color.set(JOB_COLOR[lead.state]);
      } else this.dropRing(view);

      // The trail runs only while the work is in hand, and only when there's somewhere to run to.
      const live = lead.state === 'waiting' || lead.state === 'working' || lead.state === 'asking';
      if (!live || !pv) { this.dropTrail(view); continue; }
      view.flow = lead.state === 'working' ? 0.32 : lead.state === 'asking' ? -0.22 : 0.07;
      if (!view.trail) {
        const to = new THREE.Vector3(center.x, GROUND_Y + top + 0.4, center.z);
        const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(hall.x, GROUND_Y + 10, hall.z), new THREE.Vector3(), to);
        const group = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ color: JOB_COLOR[lead.state], transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
        const dg = new THREE.SphereGeometry(0.42, 10, 8);
        const dots: THREE.Mesh[] = [];
        for (let i = 0; i < 16; i++) {
          const d = new THREE.Mesh(dg, mat);
          d.userData.off = i / 16;
          group.add(d);
          dots.push(d);
        }
        this.city.add(group);
        view.trail = { group, curve, dots, mat };
      }
      view.trail.curve.v2.set(center.x, GROUND_Y + top + 0.4, center.z);
      view.trail.mat.color.set(JOB_COLOR[lead.state]);
    }
  }

  private dropRing(v: JobView) {
    if (!v.ring) return;
    v.ring.removeFromParent();
    v.ring.geometry.dispose();
    (v.ring.material as THREE.Material).dispose();
    v.ring = null;
  }

  private dropTrail(v: JobView) {
    if (!v.trail) return;
    v.trail.group.removeFromParent();
    v.trail.group.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
    v.trail.mat.dispose();
    v.trail = null;
  }

  /** Light running along each trail: steady toward the building while it works, back toward Kan when it needs you. */
  private animateJobs(t: number) {
    for (const v of this.jobViews.values()) {
      if (v.ring) {
        // Breathing while it works, a slow glow while it waits, a quick blink when it needs you.
        const st = v.ring.userData.state as string;
        const speed = st === 'working' ? 3 : st === 'asking' ? 6 : 1.2;
        const k = 0.5 + Math.sin(t * speed) * 0.5;
        (v.ring.material as THREE.MeshBasicMaterial).opacity = st === 'waiting' ? 0.25 + k * 0.2 : 0.4 + k * 0.45;
        v.ring.scale.setScalar((v.ring.userData.base as number) * (1 + (st === 'working' ? k * 0.08 : 0)));
      }
      if (!v.trail) continue;
      const c = v.trail.curve;
      if (this.kan) c.v0.copy(this.kan.obj.position);
      c.v1.copy(c.v0).lerp(c.v2, 0.5);
      // Kept low, so it runs under the bubbles rather than behind them.
      c.v1.y = Math.max(c.v0.y, c.v2.y) + 1.5 + c.v0.distanceTo(c.v2) * 0.1;
      for (const d of v.trail.dots) {
        let k = (d.userData.off as number) + t * v.flow;
        k -= Math.floor(k);
        v.trail.curve.getPoint(k, d.position);
        d.scale.setScalar(0.55 + Math.sin(k * Math.PI) * 0.65);
      }
    }
  }

  /**
   * What came in since Kan last looked waits in a pile of parcels by Town Hall. When
   * more arrives, a van brings it.
   */
  private syncArrivals(data: CityData, first: boolean) {
    if (!this.grid) return;
    const n = data.arrivals.count;
    if (this.parcels?.count === n) return;
    const prev = this.parcels?.count ?? n;
    const L = data.layout;
    const o = this.grid.blockOrigin(Math.floor(L.townHall.cx / 2), Math.floor(L.townHall.cz / 2));
    const spot = { x: o.x + 1.6, z: o.z + BLOCK - 1.6 };
    const draw = () => {
      if (this.parcels) {
        const old = this.parcels;
        old.group.removeFromParent();
        old.label.remove();
        this.fixedLabels = this.fixedLabels.filter((f) => f.el !== old.label);
        this.parcels = null;
      }
      if (!n) return;
      const g = new THREE.Group();
      g.userData.dynamic = true;
      const tones = ['#c89b63', '#d9ae73', '#b98a55'];
      const shown = Math.min(n, 9);
      for (let i = 0; i < shown; i++) {
        const sz = 0.9 + ((i * 37) % 5) * 0.12;
        const box = new THREE.Mesh(new THREE.BoxGeometry(sz, sz * 0.8, sz), mat(tones[i % 3]));
        const layer = i < 4 ? 0 : i < 7 ? 1 : 2;
        const j = layer === 0 ? i : layer === 1 ? i - 4 : i - 7;
        box.position.set((j % 2) * 1.05 - 0.5 + layer * 0.25, 0.4 + layer * 0.78, Math.floor(j / 2) * 1.05 - 0.5 + layer * 0.2);
        box.rotation.y = ((i * 53) % 7) * 0.12;
        box.castShadow = true;
        const tape = new THREE.Mesh(new THREE.BoxGeometry(sz * 1.02, 0.08, 0.18), mat('#f4e3c0'));
        tape.position.y = sz * 0.4;
        box.add(tape);
        g.add(box);
      }
      g.position.set(spot.x, GROUND_Y, spot.z);
      this.city.add(g);
      this.addPickable(g, { kind: 'arrivals' });
      const label = this.makeLabel(`${n} new for Kan`, 'arrivals', () => this.cb.onPick({ kind: 'arrivals' }));
      this.fixedLabels.push({ el: label, pos: new THREE.Vector3(spot.x, GROUND_Y + 3.2, spot.z), always: true });
      this.parcels = { group: g, label, count: n };
    };
    if (n > prev && !first && this.parcels) {
      // A van pulls up with the new things, then the pile grows.
      this.parcels.count = n;
      const g = this.grid;
      const van = this.noShadows(car(3));
      van.scale.setScalar(1.25);
      const near = g.nearestNode(spot);
      const start = g.node(0, near.m);
      const stop = { x: g.node(near.k, near.m).x, z: start.z };
      this.city.add(van);
      const walker: Walker = { obj: van, pos: { x: start.x - 14, z: start.z }, off: { x: 0, z: 0 }, isCar: true, path: [{ x: start.x, z: start.z }, stop], speed: 13, lateral: 1.25, wait: 0, phase: 0 };
      const entry = { walker, leaving: false, onArrive: () => {
        draw();
        this.pulse('townhall', { tone: 'read' });
        walker.path = [{ x: g.lineX(g.blocksX) + 14, z: stop.z }];
        entry.leaving = true;
      } };
      this.cabs.push(entry);
    } else draw();
  }

  /** Kan's rounds: Town Hall, then wherever things happened lately, then the post office. */
  private nextKanStop(r: () => number): Vec & { m: number } {
    const d = this.data!;
    if (d.townHall.pass || d.townHall.approvals.length || r() < 0.35) return this.townHallSpot(-4);
    const busy = d.plots.filter((p) => p.attention !== 'muted').sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)).slice(0, 8);
    const pick = busy[Math.floor(r() * busy.length)];
    return (pick && this.doorOf(pick.channelId)) || this.parkSpot(r);
  }

  // ---------- Frame loop ----------

  /**
   * Stop drawing the city while another scene (the Freeway) has the screen; it
   * picks up where it was.
   */
  setPaused(on: boolean) {
    if (on === this.paused) return;
    this.paused = on;
    cancelAnimationFrame(this.raf);
    this.keys.clear();
    this.renderer.domElement.style.visibility = on ? 'hidden' : '';
    this.labels.style.visibility = on ? 'hidden' : '';
    if (!on) { this.last = performance.now(); this.loop(); }
  }

  /** You, and everything you ride, for another scene (the Freeway) to move you around in. */
  playerKit(): PlayerKit {
    return {
      walker: () => this.makeWalker(false),
      car: () => this.makeDriver(),
      moped: () => this.makeMoped(),
      flyer: () => this.makeFlyer(),
      canopy: () => this.makeCanopy(),
      seat: (vehicle) => this.seatYou(vehicle, (vehicle.userData.seat as THREE.Object3D | undefined) ?? vehicle),
    };
  }

  private loop = () => {
    if (this.disposed || this.paused) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const raw = (now - this.last) / 1000;
    const dt = Math.min(0.05, raw);
    this.last = now;
    this.elapsed += dt;
    const t = this.elapsed;
    this.watchFps(raw);

    if (this.inside) {
      // Inside a building, only the building is drawn; the city waits as it was.
      this.inside.step(dt, this.input());
      this.renderer.render(this.inside.scene, this.inside.camera);
      this.inside.placeLabels(this.host.clientWidth, this.host.clientHeight);
      return;
    }

    const ws = this.workshop;
    if (ws?.follow && this.mode === 'map' && !this.focusAnim) {
      const c = this.citizens.get(ws.plotId);
      if (c) {
        const k = Math.min(1, dt * 2.2);
        const z = this.camera.zoom + (4.2 - this.camera.zoom) * k;
        const target = this.controls.target.clone().lerp(this.aimAt(c.walker.pos, z), k);
        const offset = this.camera.position.clone().sub(this.controls.target);
        this.controls.target.copy(target);
        this.camera.position.copy(target).add(offset);
        this.camera.zoom = z;
        this.camera.updateProjectionMatrix();
      }
    }
    if (this.focusAnim) {
      const f = this.focusAnim;
      f.t = Math.min(1, f.t + dt * 1.8);
      const e = 1 - Math.pow(1 - f.t, 3);
      const target = f.from.clone().lerp(f.to, e);
      const offset = this.camera.position.clone().sub(this.controls.target);
      this.controls.target.copy(target);
      this.camera.position.copy(target).add(offset);
      this.camera.zoom = f.z0 + (f.z1 - f.z0) * e;
      this.camera.updateProjectionMatrix();
      if (f.t >= 1) this.focusAnim = null;
    }
    if (this.mode === 'map') {
      this.controls.update();
      this.clampTarget();
    } else this.stepPlayer(dt);
    for (const f of this.ticks) f(t, dt);
    this.stepField(t, dt);
    this.workshop?.w.step(t, dt);

    const r = Math.random;
    this.keepApart(dt);
    // Bots.
    for (const c of this.citizens.values()) {
      const w = c.walker;
      const moving = this.step(w, dt, GROUND_Y);
      if (c.hold && performance.now() > c.hold) this.release(c);
      const atEasel = this.workshop?.plotId === c.plotId;
      // At its easel: facing the board, rocking a little with each stroke.
      if (atEasel && !moving) c.fig.group.rotation.z = Math.sin(t * 7) * 0.07;
      if ((this.talking === c.plotId || atEasel) && !moving) {
        // Turn to face you: your mushroom on foot, else the camera.
        const at = this.player && this.mode === 'walk' ? { x: this.player.x, z: this.player.z } : { x: this.view.position.x, z: this.view.position.z };
        const want = atEasel ? this.workshop!.w.facing : Math.atan2(at.x - w.pos.x, at.z - w.pos.z);
        let d = want - w.obj.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        w.obj.rotation.y += d * Math.min(1, dt * 5);
      }
      if (!moving && !w.path.length && performance.now() > c.hold) {
        if (c.goal === 'work' && !w.inside) { w.inside = true; w.obj.visible = false; }
        if (c.goal.startsWith('wander')) {
          w.wait -= dt;
          if (w.wait <= 0) {
            // Bots visit their own neighborhood, never another one. Downtown bots keep to home and the park.
            const own = this.plots.get(c.plotId)?.plot;
            const plots = own?.folderId ? [...this.plots.values()].filter((v) => v.plot.folderId === own.folderId && v.plot.attention !== 'muted') : [];
            const pick = r() < 0.4 ? this.parkSpot(r) : r() < 0.5 || !plots.length ? this.doorOf(c.plotId)! : this.doorOf(plots[Math.floor(r() * plots.length)].plot.channelId)!;
            this.walkTo(w, pick);
            w.wait = 3 + r() * 6;
          }
        }
      }
      // A waiting bot bounces, a little impatiently.
      const bounce = c.status === 'needs' && !moving ? Math.abs(Math.sin(t * 3 + w.phase)) * 0.35 : 0;
      c.fig.body.position.y = 0.8 + bounce + (moving ? Math.abs(Math.sin(t * 10 + w.phase)) * 0.12 : 0);
      if (c.fig.band.visible) {
        // The band's tails stream out behind a bot on the move and hang when it stops.
        const lift = moving ? -1.05 + Math.sin(t * 14 + w.phase) * 0.18 : -0.5 + Math.sin(t * 1.5 + w.phase) * 0.05;
        for (const [i, tail] of c.fig.tails.entries()) tail.rotation.x = lift + i * 0.08;
        // Working hard: a bead of sweat rolls down, over and over.
        const working = c.status === 'working';
        c.fig.sweat.visible = working;
        if (working) {
          const k = ((t * 0.6 + w.phase) % 1);
          c.fig.sweat.position.y = 0.9 - k * 0.3;
          (c.fig.sweat.material as THREE.MeshStandardMaterial).opacity = 0.9 * (1 - k);
        }
      }
      c.fig.body.scale.y = 0.95 - (moving ? 0 : Math.sin(t * 2 + w.phase) * 0.03);
    }
    // Kan.
    if (this.kan) {
      const w = this.kan;
      const heading = w.obj.rotation.y;
      const moving = this.step(w, dt, KAN_HOVER);
      if (!moving && !w.path.length) {
        w.wait -= dt;
        if (w.wait <= 0 && performance.now() > this.kanVisitUntil) { this.walkTo(w, this.nextKanStop(r)); w.wait = 4 + r() * 6; }
      }
      // A slow hover, a lean into the turns, and the saucer itself spinning gently under Kan.
      const u = this.kanUfo;
      w.obj.position.y = KAN_HOVER + Math.sin(t * 1.3) * 0.35;
      let turn = w.obj.rotation.y - heading;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      this.kanLean += ((moving ? 0.12 : 0) - this.kanLean) * Math.min(1, dt * 3);
      w.obj.rotation.x = this.kanLean;
      w.obj.rotation.z = THREE.MathUtils.clamp(-turn * 4, -0.3, 0.3);
      if (u) {
        u.kan.rotation.y = Math.sin(t * 0.7) * 0.4;
        const body = u.kan.userData.body as THREE.Object3D | undefined;
        if (body) body.position.y = 0.8 + Math.abs(Math.sin(t * 2.2)) * 0.05;
        u.lights.forEach((l, i) => { (l.material as THREE.MeshBasicMaterial).color.set(Math.floor(t * 4 + i) % 3 === 0 ? '#ffffff' : l.userData.color); });
        // The beam comes on when Kan's busy or stopped to look at something.
        const beamOn = this.kanSays || !moving;
        const bm = u.beam.material as THREE.MeshBasicMaterial;
        bm.opacity += ((beamOn ? 0.18 : 0) - bm.opacity) * Math.min(1, dt * 3);
        u.beam.visible = bm.opacity > 0.01;
      }
    }
    // Cars wander the grid, one intersection at a time.
    if (this.grid) {
      for (const c of this.cars) {
        if (!this.step(c, dt, 0.1)) {
          c.wait -= dt;
          if (c.wait <= 0) {
            // Onward to a neighboring corner, and not straight back unless it must.
            const nb = this.grid.neighbors(c.k, c.m);
            const ahead = nb.filter((n) => n.k !== c.pk || n.m !== c.pm);
            const n = (ahead.length ? ahead : nb)[Math.floor(r() * (ahead.length || nb.length))];
            c.pk = c.k; c.pm = c.m;
            c.k = n.k; c.m = n.m;
            c.path = [this.grid.node(n.k, n.m)];
            c.wait = r() < 0.15 ? 0.6 + r() * 1.5 : 0;
          }
        }
      }
      for (const cab of [...this.cabs]) {
        if (cab.walker.wait > 0) { cab.walker.wait -= dt; continue; }
        if (this.step(cab.walker, dt, 0.1) || cab.walker.path.length) continue;
        if (!cab.leaving) { cab.onArrive(); cab.walker.wait = 0.8; continue; }
        cab.walker.obj.removeFromParent();
        this.cabs = this.cabs.filter((x) => x !== cab);
      }
    }
    // Shrooms that ran lately hop.
    for (const v of this.plots.values()) {
      for (const s of v.shrooms) s.obj.position.y = GROUND_Y + (s.hop ? Math.abs(Math.sin(t * 4 + s.phase)) * 0.5 : 0);
      if (v.beacon.visible) (v.beacon.material as THREE.MeshBasicMaterial).opacity = 0.14 + Math.sin(t * 3) * 0.06;
    }
    this.selectRing.rotation.z = t * 0.3;
    this.animateJobs(t);
    if (this.effects.length) {
      for (const e of [...this.effects]) {
        e.t += dt / e.life;
        e.update(Math.min(1, e.t), dt);
        if (e.t >= 1) { e.done?.(); this.effects = this.effects.filter((x) => x !== e); }
      }
    }
    if (this.kanNote && this.kanNote.until < performance.now()) { this.kanNote = null; this.renderKanBubble(); }

    if (this.fx && this.mode === 'map' && !this.lowPower) this.fx.frame(this.camera.zoom);
    else this.renderer.render(this.scene, this.view);
    this.placeLabels();
  };

  /**
   * Bots never share a spot: any two closer than PERSONAL_SPACE ease apart, each
   * taking half. Measured on where they mean to be (their path and lane), so the
   * nudge never feeds back into itself, and it eases so nobody jumps.
   */
  private keepApart(dt: number) {
    const live = [...this.citizens.values()].filter((c) => c.walker.obj.visible && !c.walker.inside);
    const want = new Map<Citizen, Vec>(live.map((c) => [c, { x: 0, z: 0 }]));
    for (let i = 0; i < live.length; i++) {
      const a = live[i].walker;
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j].walker;
        const ax = a.pos.x + a.off.x, az = a.pos.z + a.off.z, bx = b.pos.x + b.off.x, bz = b.pos.z + b.off.z;
        let dx = ax - bx, dz = az - bz;
        let d = Math.hypot(dx, dz);
        if (d >= PERSONAL_SPACE) continue;
        // Exactly on top of each other: part along a direction their ids settle.
        if (d < 0.001) { const t = (hash(live[i].plotId + live[j].plotId) % 628) / 100; dx = Math.cos(t); dz = Math.sin(t); d = 1; }
        const push = (PERSONAL_SPACE - Math.min(d, PERSONAL_SPACE)) / 2;
        const wa = want.get(live[i])!, wb = want.get(live[j])!;
        wa.x += (dx / d) * push; wa.z += (dz / d) * push;
        wb.x -= (dx / d) * push; wb.z -= (dz / d) * push;
      }
    }
    const k = Math.min(1, dt * 4);
    for (const c of this.citizens.values()) {
      const w = c.walker;
      const t = want.get(c) ?? { x: 0, z: 0 };
      const len = Math.hypot(t.x, t.z);
      if (len > PERSONAL_SPACE) { t.x *= PERSONAL_SPACE / len; t.z *= PERSONAL_SPACE / len; }
      const sep = w.sep ?? (w.sep = { x: 0, z: 0 });
      sep.x += (t.x - sep.x) * k;
      sep.z += (t.z - sep.z) * k;
    }
  }

  /**
   * Move a walker along its path; returns whether it moved. Its place on the road
   * line is kept apart from its lane, so routes stay exact while people spread out
   * and cars keep to the right.
   */
  private step(w: Walker, dt: number, y: number) {
    let moving = false;
    let dirX = 0, dirZ = 0;
    if (w.path.length) {
      const target = w.path[0];
      const dx = target.x - w.pos.x, dz = target.z - w.pos.z;
      const dist = Math.hypot(dx, dz);
      const stepLen = w.speed * dt;
      if (dist > 0.0001) { dirX = dx / dist; dirZ = dz / dist; }
      if (dist <= stepLen) {
        w.pos.x = target.x; w.pos.z = target.z;
        w.path.shift();
      } else {
        w.pos.x += dirX * stepLen;
        w.pos.z += dirZ * stepLen;
      }
      moving = dist > 0.0001;
      if (moving) w.obj.rotation.y = Math.atan2(dirX, dirZ) - (w.isCar ? Math.PI / 2 : 0);
    }
    // Right-hand side of the direction of travel, eased so corners look natural.
    if (moving && w.lateral) {
      const wantX = -dirZ * w.lateral, wantZ = dirX * w.lateral;
      w.off.x += (wantX - w.off.x) * Math.min(1, dt * 6);
      w.off.z += (wantZ - w.off.z) * Math.min(1, dt * 6);
    }
    w.obj.position.set(w.pos.x + w.off.x + (w.sep?.x ?? 0), y, w.pos.z + w.off.z + (w.sep?.z ?? 0));
    return moving;
  }

  // ---------- Driving and flying ----------

  private get view(): THREE.Camera { return this.mode === 'map' ? this.camera : this.persp; }

  private forward(heading: number) { return { x: Math.sin(heading), z: Math.cos(heading) }; }

  /**
   * You, out for a walk: the mushroom (your own cap, a clay stump with fins), or one
   * of the girls as herself. In the city everything's built big, so she is too; the
   * zoo and the other places take her at her real size.
   */
  private makeWalker(city = true): THREE.Group {
    const kid = playing(loadPlayers());
    if (kid) {
      const k = kidFigure(kid).group;
      if (city) { k.scale.setScalar(1.45); k.userData.cam = 0.8; }
      return k;
    }
    const fig = botFigure(hash('you, the owner'));
    fig.group.scale.setScalar(1.9);
    fig.group.userData.body = fig.body;
    return fig.group;
  }

  /** Your convertible, with you (the mushroom) at the wheel, cap sticking out the top. */
  private makeDriver(): THREE.Group {
    const c = sportsCar();
    c.group.userData.wheels = c.wheels;
    c.group.userData.glow = c.glow;
    c.group.userData.seat = c.seat;
    this.seatYou(c.group, c.seat);
    c.group.scale.setScalar(1.6);
    return c.group;
  }

  /** Your moped, with you perched on it facing the road. */
  private makeMoped(): THREE.Group {
    const m = moped();
    m.group.userData.wheels = m.wheels;
    m.group.userData.pool = m.glow;
    m.group.userData.seat = m.seat;
    this.seatYou(m.group, m.seat);
    m.group.scale.setScalar(1.6);
    return m.group;
  }

  /** You (the mushroom, or one of the girls sitting down), in the seat of whatever you're riding. */
  private seatYou(vehicle: THREE.Object3D, seat: THREE.Object3D) {
    const kid = playing(loadPlayers());
    const me = kid ? kidFigure(kid, { sit: true }).group : botFigure(hash('you, the owner')).group;
    me.scale.setScalar(kid ? 1.15 : 0.78);
    me.rotation.y = Math.PI / 2;
    seat.add(me);
    vehicle.userData.driver = me;
  }

  /** Someone else is playing now (or changed her shirt): swap who's walking or driving, right where they are. */
  restyleYou() {
    this.inside?.restyleYou();
    const p = this.player;
    if (!p || this.chute) return;
    if (this.mode === 'walk') {
      p.obj.removeFromParent();
      p.obj = this.makeWalker();
      this.scene.add(p.obj);
    } else if (this.mode === 'drive' || this.mode === 'ride') {
      (p.obj.userData.driver as THREE.Object3D | undefined)?.removeFromParent();
      this.seatYou(p.obj, (p.obj.userData.seat as THREE.Object3D | undefined) ?? p.obj);
    }
  }

  /** A violet glider with Kan riding on top. */
  private makeFlyer(): THREE.Group {
    const g = new THREE.Group();
    g.userData.dynamic = true;
    const body = mat('#7c3aed', { rough: 0.45 });
    const wing = mat('#c4b5fd', { rough: 0.5 });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      g.add(mesh);
      return mesh;
    };
    const fuselage = add(new THREE.CapsuleGeometry(0.42, 2.6, 4, 10), body, 0, 0, 0);
    fuselage.rotation.x = Math.PI / 2;
    add(new THREE.BoxGeometry(7.2, 0.12, 1.3), wing, 0, 0.1, 0.25);
    add(new THREE.BoxGeometry(2.6, 0.1, 0.7), wing, 0, 0.15, -1.7);
    add(new THREE.BoxGeometry(0.1, 0.9, 0.7), body, 0, 0.55, -1.75);
    for (const x of [-3.5, 3.5]) add(new THREE.BoxGeometry(0.16, 0.5, 0.9), body, x, 0.3, 0.25);
    const k = kanFigure();
    k.scale.setScalar(0.5);
    k.position.set(0, 0.32, 0.55);
    g.add(k);
    g.scale.setScalar(1.3);
    return g;
  }

  /** A striped canopy, in the walker's own units, so it rides along above your cap. */
  private makeCanopy(): THREE.Group {
    const g = new THREE.Group();
    g.userData.dynamic = true;
    const r = 1.9, cut = Math.PI / 2.5, cy = 2.5;
    const colors = ['#a78bfa', '#fdf4ff', '#f472b6', '#fdf4ff'];
    const gores = 8;
    for (let i = 0; i < gores; i++) {
      const m = new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.7, side: THREE.DoubleSide, flatShading: true });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 3, 6, (i / gores) * Math.PI * 2, (Math.PI * 2) / gores, 0, cut), m);
      mesh.position.y = cy;
      mesh.castShadow = true;
      g.add(mesh);
    }
    // Lines from the rim down to your shoulders.
    const rimY = cy + r * Math.cos(cut), rimR = r * Math.sin(cut);
    const pts: number[] = [];
    for (let i = 0; i < gores; i++) {
      const a = (i / gores) * Math.PI * 2;
      pts.push(Math.cos(a) * rimR, rimY, Math.sin(a) * rimR, Math.cos(a) * 0.25, 1.3, Math.sin(a) * 0.25);
    }
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: '#f5f3ff', transparent: true, opacity: 0.8 })));
    return g;
  }

  /** Inside a block: lawns and buildings, off the road. */
  private onBlock(x: number, z: number, pad: number) {
    const g = this.grid!;
    const lx = x + g.width / 2 - ROAD, lz = z + g.depth / 2 - ROAD;
    const bx = Math.floor(lx / PITCH), bz = Math.floor(lz / PITCH);
    if (bx < 0 || bz < 0 || bx >= g.blocksX || bz >= g.blocksZ) return null;
    const ox = lx - bx * PITCH, oz = lz - bz * PITCH;
    if (ox < -pad || ox > BLOCK + pad || oz < -pad || oz > BLOCK + pad) return null;
    const cx = bx * 2 + (ox > CELL + GAP / 2 ? 1 : 0), cz = bz * 2 + (oz > CELL + GAP / 2 ? 1 : 0);
    return { cx, cz };
  }

  /** Driving: on a street in town, or a road on the Strip. */
  private drivable(x: number, z: number) {
    const g = this.grid!;
    if (this.field && inRect(this.field.road, x, z, -0.4)) return true;
    if (this.games && inRect(this.games.road, x, z, -0.4)) return true;
    if (this.strip && this.strip.roads.some((r) => inRect(r, x, z, -0.9))) return true;
    return Math.abs(x) <= g.width / 2 - 1.2 && Math.abs(z) <= g.depth / 2 - 1.2 && this.onBlock(x, z, 1.3) === null;
  }

  /** Walking: anywhere on the island or the Strip that isn't inside a building. */
  private walkable(x: number, z: number) {
    const g = this.grid!;
    if (this.field && (inRect(this.field.bounds, x, z, -1.4) || inRect(this.field.road, x, z, 0))) return true;
    if (this.games && (inRect(this.games.bounds, x, z, -1.4) || inRect(this.games.road, x, z, 0))) return true;
    if (this.strip && inRect(this.strip.bounds, x, z, -0.8)) return !this.strip.lots.some((l) => inRect(l.footprint, x, z, 0.4));
    if (this.strip && this.strip.roads.some((r) => inRect(r, x, z, -0.5))) return true;
    if (Math.abs(x) > g.width / 2 + 2.2 || Math.abs(z) > g.depth / 2 + 2.2) return false;
    const cell = this.onBlock(x, z, 0);
    if (!cell) return true;
    const L = this.data!.layout;
    // The park is for walking in; Town Hall and every building are solid.
    if (cell.cx >= L.park.cx && cell.cx <= L.park.cx + 1 && cell.cz >= L.park.cz && cell.cz <= L.park.cz + 1) return true;
    if (!this.tops.has(`${cell.cx},${cell.cz}`)) return true;
    const c = g.cellCenter(cell.cx, cell.cz);
    return Math.abs(x - c.x) > 3.9 || Math.abs(z - c.z) > 3.9;
  }

  /** Keys and the joystick together: steer is right +, push is forward +. */
  private input() {
    const k = this.keys;
    return {
      steer: THREE.MathUtils.clamp((k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0) + this.stick.x, -1, 1),
      push: THREE.MathUtils.clamp((k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0) + this.stick.y, -1, 1),
      boost: k.has('shift'),
    };
  }

  /** What you'd stand on here: the ground, or the roof of whatever is in the way. */
  private groundAt(x: number, z: number) {
    if (this.walkable(x, z)) return GROUND_Y;
    const lot = this.strip?.lots.find((l) => inRect(l.footprint, x, z, 0.4));
    if (lot) return lot.top;
    const cell = this.onBlock(x, z, 0);
    return (cell ? this.tops.get(`${cell.cx},${cell.cz}`) ?? 0 : 0) + GROUND_Y;
  }

  /** The closest spot you can stand on, rings out from here. */
  private nearestWalkable(x: number, z: number) {
    for (let r = 1; r <= 60; r += 0.75) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const nx = x + Math.cos(a) * r, nz = z + Math.sin(a) * r;
        if (this.walkable(nx, nz)) return { x: nx, z: nz };
      }
    }
    return this.townHallSpot(1);
  }

  /** Drifting down: A D turn, W glides farther, S spills air and drops faster. */
  private stepChute(dt: number) {
    const p = this.player!, c = this.chute!;
    const { steer, push } = this.input();
    c.t += dt;
    const gl = c.glider;
    if (gl) {
      // The glider flies on, climbing away, then it's gone.
      gl.t += dt;
      const gf = this.forward(gl.heading);
      gl.x += gf.x * gl.speed * dt;
      gl.z += gf.z * gl.speed * dt;
      gl.y += 5 * dt;
      gl.obj.position.set(gl.x, gl.y, gl.z);
      gl.obj.rotation.set(0, gl.heading, 0);
      gl.obj.rotateX(-0.25);
      if (gl.t > 4) { gl.obj.removeFromParent(); c.glider = null; }
    }
    c.canopy.scale.setScalar(Math.min(1, 0.15 + c.t * 2.2));

    p.heading -= steer * 1.7 * dt;
    const f = this.forward(p.heading);
    if (c.slide) {
      // Down off the roof to the nearest open ground.
      const dx = c.slide.x - p.x, dz = c.slide.z - p.z, d = Math.hypot(dx, dz);
      const stepLen = Math.min(d, 11 * dt);
      if (d > 0.01) { p.x += (dx / d) * stepLen; p.z += (dz / d) * stepLen; }
      if (d < 0.05) c.slide = null;
    } else {
      const drift = 6 + Math.max(0, push) * 7;
      p.x += f.x * drift * dt;
      p.z += f.z * drift * dt;
    }
    const fall = c.slide ? 6 : 4.5 + Math.max(0, -push) * 9;
    const floor = this.groundAt(p.x, p.z);
    p.y = Math.max(floor, p.y - fall * dt);
    if (p.y <= floor + 0.01) {
      if (floor <= GROUND_Y + 0.01 && this.walkable(p.x, p.z)) {
        // Touchdown: the canopy goes and you're walking.
        c.slide = null;
        this.endChute();
        p.y = GROUND_Y;
        p.speed = 0;
      } else if (!c.slide) c.slide = this.nearestWalkable(p.x, p.z);
    }

    // Swinging a little under the canopy.
    p.roll += (steer * 0.3 - p.roll) * Math.min(1, dt * 3);
    p.obj.position.set(p.x, p.y, p.z);
    p.obj.rotation.set(0, p.heading, 0);
    p.obj.rotateZ(-p.roll + Math.sin(c.t * 1.6) * 0.05);
    const body = p.obj.userData.body as THREE.Object3D | undefined;
    if (body) body.position.y = 0.8;
    const want = new THREE.Vector3(p.x - f.x * 15, p.y + 4, p.z - f.z * 15);
    this.persp.position.lerp(want, 1 - Math.exp(-dt * 4));
    this.persp.lookAt(p.x + f.x * 6, p.y + 1, p.z + f.z * 6);
  }

  private stepPlayer(dt: number) {
    if (this.chute) { this.stepChute(dt); return; }
    const p = this.player, g = this.grid;
    if (!p || !g) return;
    const { steer, push, boost } = this.input();
    const edge = Math.max(g.width, g.depth, (this.strip?.bounds.z1 ?? 0) * 2) / 2;

    if (this.mode === 'drive' || this.mode === 'ride' || this.mode === 'walk') {
      const walking = this.mode === 'walk', riding = this.mode === 'ride';
      // A moped goes anywhere a car can, and up on the sidewalks and plazas too.
      const ok = (x: number, z: number) => (walking ? this.walkable(x, z) : this.drivable(x, z) || (riding && this.walkable(x, z)));
      if (walking) {
        // Walking: no momentum to speak of, and turning on the spot.
        p.speed += ((boost ? 14 : 7.5) * push - p.speed) * Math.min(1, dt * 10);
        p.heading -= steer * 2.8 * dt;
      } else if (riding) {
        // Zippy off the line, a lower top speed, and it turns nearly on the spot.
        const top = boost ? 30 : 19;
        if (push > 0) p.speed = Math.min(top, p.speed + push * 34 * dt);
        else if (push < 0) p.speed = Math.max(-5, p.speed + push * (p.speed > 0 ? 44 : 12) * dt);
        else p.speed -= Math.sign(p.speed) * Math.min(Math.abs(p.speed), 11 * dt);
        p.heading -= steer * 3.1 * dt * THREE.MathUtils.clamp(Math.abs(p.speed) / 3.5, 0, 1) * Math.sign(p.speed || 1);
      } else {
        const top = boost ? 36 : 24;
        if (push > 0) p.speed = Math.min(top, p.speed + push * 26 * dt);
        else if (push < 0) p.speed = Math.max(-9, p.speed + push * (p.speed > 0 ? 40 : 16) * dt);
        else p.speed -= Math.sign(p.speed) * Math.min(Math.abs(p.speed), 9 * dt);
        p.heading -= steer * 2.3 * dt * THREE.MathUtils.clamp(Math.abs(p.speed) / 7, 0, 1) * Math.sign(p.speed || 1);
      }
      const f = this.forward(p.heading);
      const nx = p.x + f.x * p.speed * dt, nz = p.z + f.z * p.speed * dt;
      // Slide along a curb or a wall rather than stop dead.
      if (ok(nx, nz)) { p.x = nx; p.z = nz; }
      else if (ok(nx, p.z)) { p.x = nx; p.speed *= 1 - 2 * dt; }
      else if (ok(p.x, nz)) { p.z = nz; p.speed *= 1 - 2 * dt; }
      else p.speed *= walking ? 0 : -0.25;
      if (walking) {
        const moving = Math.abs(p.speed) > 0.3;
        this.elapsedWalk += dt * Math.abs(p.speed);
        const body = p.obj.userData.body as THREE.Object3D | undefined;
        if (body) {
          body.position.y = 0.8 + (moving ? Math.abs(Math.sin(this.elapsedWalk * 1.4)) * 0.18 : Math.sin(performance.now() / 600) * 0.03);
          body.rotation.z = moving ? Math.sin(this.elapsedWalk * 1.4) * 0.08 : 0;
        }
        p.obj.position.set(p.x, GROUND_Y, p.z);
        p.obj.rotation.set(0, p.heading, 0);
        // Over the shoulder, close enough to feel small in a big town (closer still for a girl).
        const k = (p.obj.userData.cam as number | undefined) ?? 1;
        const want = new THREE.Vector3(p.x - f.x * 8.5 * k, 4.6 * k, p.z - f.z * 8.5 * k);
        this.persp.position.lerp(want, 1 - Math.exp(-dt * 6));
        this.persp.lookAt(p.x + f.x * 5, 2.2 * k, p.z + f.z * 5);
      } else if (riding) {
        // Lean into the turns.
        p.roll += (-steer * Math.min(1, Math.abs(p.speed) / 12) * 0.38 - p.roll) * Math.min(1, dt * 5);
        for (const w of (p.obj.userData.wheels as THREE.Object3D[] | undefined) ?? []) w.rotation.y -= (p.speed * dt) / 0.38;
        const pool = p.obj.userData.pool as THREE.Mesh | undefined;
        if (pool) (pool.material as THREE.MeshBasicMaterial).opacity = this.sky === 'night' ? 0.5 : this.sky === 'day' ? 0.12 : 0.3;
        p.obj.position.set(p.x, 0.12, p.z);
        p.obj.rotation.set(0, p.heading - Math.PI / 2, 0);
        p.obj.rotateX(p.roll);
        const want = new THREE.Vector3(p.x - f.x * 9.5, 4.4, p.z - f.z * 9.5);
        this.persp.position.lerp(want, 1 - Math.exp(-dt * 5.5));
        this.persp.lookAt(p.x + f.x * 6, 1.8, p.z + f.z * 6);
      } else {
        p.roll += (-steer * Math.min(1, Math.abs(p.speed) / 20) * 0.08 - p.roll) * Math.min(1, dt * 6);
        for (const w of (p.obj.userData.wheels as THREE.Object3D[] | undefined) ?? []) w.rotation.y -= (p.speed * dt) / 0.48;
        const glowMesh = p.obj.userData.glow as THREE.Mesh | undefined;
        if (glowMesh) (glowMesh.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(performance.now() / 260) * 0.12 + Math.min(0.2, Math.abs(p.speed) / 120);
        p.obj.position.set(p.x, 0.12, p.z);
        p.obj.rotation.set(0, p.heading - Math.PI / 2, 0);
        p.obj.rotateX(p.roll);
        const want = new THREE.Vector3(p.x - f.x * 13, 6.2, p.z - f.z * 13);
        this.persp.position.lerp(want, 1 - Math.exp(-dt * 5));
        this.persp.lookAt(p.x + f.x * 8, 1.6, p.z + f.z * 8);
      }
    } else {
      // Always flying forward; up on the stick (or W) climbs, A and D bank and turn.
      const target = boost ? 46 : 22;
      p.speed += (target - p.speed) * Math.min(1, dt * 1.5);
      p.heading -= steer * 1.35 * dt;
      p.y += push * 15 * dt;
      const cell = this.onBlock(p.x, p.z, 0);
      let floor = (cell ? this.tops.get(`${cell.cx},${cell.cz}`) ?? 0.5 : 0.5) + GROUND_Y + 3;
      const lot = this.strip?.lots.find((l) => inRect(l.footprint, p.x, p.z, 1));
      if (lot) floor = Math.max(floor, lot.top + 3);
      p.y = THREE.MathUtils.clamp(p.y, floor, 150);
      const f = this.forward(p.heading);
      p.x += f.x * p.speed * dt;
      p.z += f.z * p.speed * dt;
      // Past the edge of town, it banks you back toward the middle.
      const out = Math.hypot(p.x, p.z) - (edge + 70);
      if (out > 0) {
        const home = Math.atan2(-p.x, -p.z);
        let d = home - p.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        p.heading += Math.sign(d) * Math.min(Math.abs(d), dt * 1.2);
      }
      p.roll += (steer * 0.55 - p.roll) * Math.min(1, dt * 4);
      p.obj.position.set(p.x, p.y, p.z);
      p.obj.rotation.set(0, p.heading, 0);
      p.obj.rotateZ(p.roll);
      p.obj.rotateX(-push * 0.18);
      const want = new THREE.Vector3(p.x - f.x * 15, p.y + 5.5, p.z - f.z * 15);
      this.persp.position.lerp(want, 1 - Math.exp(-dt * 4));
      this.persp.lookAt(p.x + f.x * 10, p.y - 1, p.z + f.z * 10);
    }

    // What you're next to: a door on foot or in the car, a rooftop on the wing.
    let best: Near | null = null, bestD = Infinity;
    const flying = this.mode === 'fly';
    for (const v of this.plots.values()) {
      const d = Math.hypot(v.center.x - p.x, v.center.z - p.z);
      const reach = this.mode === 'walk' ? 8.5 : this.mode === 'drive' ? 11 : this.mode === 'ride' ? 9.5 : 13 + Math.max(0, p.y - v.built.top) * 0.15;
      if (d < reach && d < bestD && (!flying || p.y < v.built.top + 30)) { best = { kind: 'plot', id: v.plot.channelId, name: v.plot.name }; bestD = d; }
    }
    if (this.mode === 'walk' && this.parked && Math.hypot(this.parked.x - p.x, this.parked.z - p.z) < 5) {
      best = { kind: 'car', id: 'car', name: this.parked.kind === 'ride' ? 'your moped' : 'your car' };
      bestD = -10;
    }
    if (this.mode === 'walk') {
      for (const c of this.citizens.values()) {
        if (!c.walker.obj.visible || c.walker.inside) continue;
        const d = Math.hypot(c.walker.pos.x - p.x, c.walker.pos.z - p.z);
        // Someone right in front of you comes before the building behind them.
        if (d < 4.5 && d - 4 < bestD) { best = { kind: 'bot', id: c.plotId, name: this.plots.get(c.plotId)?.plot.resident.name ?? 'Bot' }; bestD = d - 4; }
      }
    }
    if (this.mode === 'walk') {
      for (const v of this.sproutViews.values()) {
        const d = Math.hypot(v.at.x - p.x, v.at.z - p.z);
        if (d < 3.6 && d - 3 < bestD) { best = { kind: 'sprout', id: v.sprout.id, name: v.sprout.title }; bestD = d - 3; }
      }
    }
    if (this.portalAt && !flying) {
      const d = Math.hypot(this.portalAt.x - p.x, this.portalAt.z - p.z);
      if (d < (this.mode === 'walk' ? 5 : 8) && d < bestD) { best = { kind: 'portal', id: 'portal', name: 'the Kanwatch Freeway' }; bestD = d; }
    }
    if (this.zooAt && !flying) {
      const d = Math.hypot(this.zooAt.x - p.x, this.zooAt.z - p.z);
      if (d < (this.mode === 'walk' ? 5 : 8) && d < bestD) { best = { kind: 'zoo', id: 'zoo', name: 'the Omaha Zoo' }; bestD = d; }
    }
    if (this.theaterAt && !flying) {
      const d = Math.hypot(this.theaterAt.x - p.x, this.theaterAt.z - p.z);
      if (d < (this.mode === 'walk' ? 5 : 8) && d < bestD) { best = { kind: 'theater', id: 'theater', name: 'the Theater' }; bestD = d; }
    }
    for (const l of this.games?.lots ?? []) {
      if (flying) break;
      const d = Math.min(Math.hypot(l.door.x - p.x, l.door.z - p.z), Math.hypot(l.center.x - p.x, l.center.z - p.z) + 2);
      const reach = this.mode === 'walk' ? 6 : 9;
      if (d < reach && d < bestD) { best = { kind: 'game', id: l.id, name: GAMES[l.id].name }; bestD = d; }
    }
    for (const l of this.strip?.lots ?? []) {
      const d = Math.min(Math.hypot(l.door.x - p.x, l.door.z - p.z), Math.hypot(l.center.x - p.x, l.center.z - p.z) + 2);
      const reach = this.mode === 'walk' ? 5.5 : this.mode === 'drive' || this.mode === 'ride' ? 8 : 12;
      if (d < reach && d < bestD && (!flying || p.y < l.top + 30)) { best = { kind: 'app', id: l.app.id, name: l.app.title }; bestD = d; }
    }
    if (best?.id !== this.near?.id) {
      this.near = best;
      this.cb.onNear?.(best);
    }
  }

  private elapsedWalk = 0;

  private onKey = (e: KeyboardEvent) => {
    if (this.paused) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const key = e.key.toLowerCase();
    if (this.inside) {
      if (e.type === 'keydown') {
        if (key === 'escape') { this.cb.onLeave?.(); return; }
        if (key === 'q' || key === '[') { this.inside.turn(Math.PI / 4); return; }
        if (key === ']') { this.inside.turn(-Math.PI / 4); return; }
        if (key === 't') { this.inside.throwBall(); return; }
        this.keys.add(key);
        if (key.startsWith('arrow') || key === ' ') e.preventDefault();
      } else this.keys.delete(key);
      return;
    }
    if (this.mode === 'map') return;
    if (e.type === 'keydown') {
      if (key === 'escape') { this.cb.onExitMode?.(); return; }
      if (key === ' ' && this.mode === 'fly') { e.preventDefault(); this.jump(); return; }
      if (key === 'f' && (this.mode === 'drive' || this.mode === 'ride')) { this.getOut(); return; }
      if ((key === 'f' || key === 'e') && this.near?.kind === 'car') { this.getIn(); return; }
      if ((key === 'e' || key === 'enter') && this.near && !this.chute) {
        this.cb.onPick({ kind: this.near.kind, id: this.near.id } as Pick);
        return;
      }
      this.keys.add(key);
      if (key.startsWith('arrow') || key === ' ') e.preventDefault();
    } else this.keys.delete(key);
  };

  private onBlur = () => { this.keys.clear(); };

  // ---------- Labels ----------

  private makeLabel(text: string, kind: 'plot' | 'townhall' | 'park' | 'bot' | 'kan' | 'proposal' | 'arrivals' | 'app' | 'strip' | 'zoo' | 'sprout' | 'field' | 'games' | 'game', onClick: () => void) {
    const el = document.createElement('div');
    el.className = `kc-label kc-${kind}`;
    const dot = document.createElement('span');
    dot.className = 'kc-dot';
    const name = document.createElement('span');
    name.className = 'kc-name';
    name.textContent = text;
    const badge = document.createElement('span');
    badge.className = 'kc-badge';
    badge.style.display = 'none';
    el.append(dot, name, badge);
    el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    el.addEventListener('pointerenter', () => { if (kind === 'plot') this.setHover(text); });
    this.labels.appendChild(el);
    return el;
  }

  /** Each label's size on screen, re-measured now and then since badges come and go. */
  private labelSizes = new WeakMap<HTMLElement, { w: number; h: number; at: number }>();

  /**
   * Labels are placed most important first, and one that would land on a label
   * already placed waits until you zoom in and there's room. From up high you see
   * the neighborhoods and whatever has something to say; names come in as you zoom.
   */
  private placeLabels() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const fpv = this.mode !== 'map';
    // Up close in first person, everything nearby says its name.
    const zoom = fpv ? 3 : this.camera.zoom;
    // Zoomed out you read the neighborhoods; zoomed in, the buildings.
    const close = fpv || zoom >= 1.6;
    type Ask = { el: HTMLElement; pos: THREE.Vector3; show: boolean; prio: number; dy: number; force: boolean };
    const asks: Ask[] = [];
    const ask = (el: HTMLElement, pos: THREE.Vector3, show: boolean, prio: number, dy = 0, force = false) => asks.push({ el, pos, show, prio, dy, force });

    const ranked = [...this.plots.values()].sort((a, b) => b.importance - a.importance);
    // A phone has room for far fewer names than a desktop.
    const room = Math.max(0.3, Math.min(1, w / 1100));
    const shown = Math.round(7 * zoom * zoom * room);
    const sel = this.selected?.kind === 'plot' ? this.selected.id : null;
    ranked.forEach((pv, i) => {
      const p = pv.plot;
      const marked = this.marked.has(p.channelId);
      const picked = sel === p.channelId || marked || this.hovered === p.name;
      // Loud: something going on that you'd want to see from anywhere.
      const loud = picked || p.isNew || p.bot.status === 'working' || p.waiting.length > 0 || Boolean(p.building);
      const near = fpv && Math.hypot(pv.center.x - this.persp.position.x, pv.center.z - this.persp.position.z) < 95;
      const show = fpv ? near : loud || (close && i < shown && (p.attention !== 'muted' || zoom > 2.2));
      pv.label.dataset.selected = sel === p.channelId || marked ? '1' : '';
      // A building with nothing to say is just its name on the map, not a pill.
      pv.label.dataset.quiet = loud ? '' : '1';
      ask(pv.label, new THREE.Vector3(pv.center.x, GROUND_Y + pv.built.top + 0.6, pv.center.z), show, picked ? 1 : loud ? 2 + i / 1000 : 4 + i / 1000, 0, picked);
    });
    for (const f of this.fixedLabels) {
      const isKan = f.el.dataset.follow === '1';
      const district = f.el.classList.contains('kc-district');
      const pos = isKan ? f.pos.clone().setY(GROUND_Y + 4.4) : f.pos;
      if (district) ask(f.el, pos, !close, 3.5);
      else ask(f.el, pos, f.always || zoom > 1, 3);
    }
    if (this.strip) {
      for (const lot of this.strip.lots) {
        const el = this.appLabels.get(lot.app.id);
        if (!el) continue;
        const pos = new THREE.Vector3(lot.center.x, lot.top + 1, lot.center.z);
        const picked = sel === lot.app.id || (this.selected?.kind === 'app' && this.selected.id === lot.app.id);
        const fresh = el.dataset.fresh === '1';
        const show = fpv ? pos.distanceTo(this.persp.position) < (this.mode === 'walk' ? 32 : 55) : picked || (lot.app.tier !== 'free' || fresh ? zoom > 0.9 : zoom > 1.9 * (w < 640 ? 1.3 : 1));
        el.dataset.selected = this.selected?.kind === 'app' && this.selected.id === lot.app.id ? '1' : '';
        ask(el, pos, show, picked ? 1 : lot.app.tier !== 'free' ? 5 : 6, 0, picked);
      }
    }
    for (const c of this.citizens.values()) {
      const visible = c.walker.obj.visible && !c.walker.inside;
      const pos = c.walker.obj.position.clone().setY(GROUND_Y + 3.4);
      ask(c.label, pos, visible && (fpv ? pos.distanceTo(this.persp.position) < 45 : zoom > (w < 640 ? 2.4 : 1.25)), 7);
      const saying = performance.now() < c.sayUntil;
      ask(c.bubble, pos.clone().setY(GROUND_Y + 2.4), visible && (saying || c.status === 'needs' || Boolean(c.made)) && c.bubble.childElementCount > 0, 0, -4, true);
    }
    for (const j of this.jobViews.values()) ask(j.bubble, j.at, j.bubble.childElementCount > 0 && this.mode === 'map', 0, -2, true);
    if (this.kan && this.kanBubble) ask(this.kanBubble, this.kan.obj.position.clone().setY(this.kan.obj.position.y + 4.2), this.kanSays, 0, -30, true);

    asks.sort((a, b) => a.prio - b.prio);
    const placed: [number, number, number, number][] = [];
    const v = new THREE.Vector3();
    const now = performance.now();
    for (const a of asks) {
      const el = a.el;
      const hide = () => { if (el.style.display !== 'none') el.style.display = 'none'; };
      if (!a.show) { hide(); continue; }
      v.copy(a.pos).project(this.view);
      const x = (v.x * 0.5 + 0.5) * w;
      let y = (-v.y * 0.5 + 0.5) * h + a.dy;
      // Behind a first-person camera counts as off screen; so does too far to read.
      const far = fpv && (v.z > 1 || a.pos.distanceTo(this.persp.position) > 150);
      if (far || x < -80 || x > w + 80 || y < -40 || y > h + 40) { hide(); continue; }
      if (el.style.display === 'none') el.style.display = '';
      let size = this.labelSizes.get(el);
      if (!size || now - size.at > 1500) { size = { w: el.offsetWidth, h: el.offsetHeight, at: now }; this.labelSizes.set(el, size); }
      let r: [number, number, number, number] = [x - size.w / 2 - 3, y - size.h - 2, x + size.w / 2 + 3, y + 2];
      const hit = () => placed.find((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      if (!a.force && hit()) { hide(); continue; }
      // Bubbles always show, so they stack: one that would cover another sits just above it.
      for (let i = 0, q = a.force ? hit() : undefined; q && i < 6; i++, q = hit()) {
        y = q[1] - 6;
        r = [x - size.w / 2 - 3, y - size.h - 2, x + size.w / 2 + 3, y + 2];
      }
      placed.push(r);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  // ---------- Input ----------

  /**
   * What you can tap is an invisible box the size of the thing, since the thing
   * itself gets merged into the rest of the city.
   */
  /** Small moving things don't cast shadows: each would be another draw call. */
  private noShadows(o: THREE.Object3D) {
    o.traverse((x) => { x.castShadow = false; });
    return o;
  }

  private addPickable(o: THREE.Object3D, p: Pick, at?: { x: number; y: number; z: number }) {
    if (at) o.position.set(at.x, at.y, at.z);
    o.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(o);
    const size = box.getSize(new THREE.Vector3());
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(Math.max(size.x, 1), Math.max(size.y, 1), Math.max(size.z, 1)), this.pickMat);
    box.getCenter(proxy.position);
    proxy.userData.pick = p;
    this.pickGroup.add(proxy);
    this.pickables.push(proxy);
    return proxy;
  }

  private pickAt(clientX: number, clientY: number): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.view);
    // Residents first: they're small and in front of the buildings they live in.
    const bots = [...this.citizens.values()].filter((c) => c.walker.obj.visible && !c.walker.inside);
    const botHit = ray.intersectObjects(bots.map((c) => c.fig.group), true)[0];
    if (botHit) {
      const c = bots.find((b) => { let o: THREE.Object3D | null = botHit.object; while (o) { if (o === b.fig.group) return true; o = o.parent; } return false; });
      if (c) return { kind: 'bot', id: c.plotId };
    }
    const hits = ray.intersectObjects(this.pickables, false);
    // The Freeway's door and the zoo's gate stand inside the park; they win over the park around them.
    const door = hits.find((h) => { const k = (h.object.userData.pick as Pick | undefined)?.kind; return k === 'portal' || k === 'zoo' || k === 'theater'; });
    return ((door ?? hits[0])?.object.userData.pick as Pick | undefined) ?? null;
  }

  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY }; this.dragX = e.clientX; this.focusAnim = null; if (this.workshop) this.workshop.follow = false; };
  private ndc(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }
  private onUp = (e: PointerEvent) => {
    if (!this.down) return;
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
    this.down = null;
    if (moved > 6) return;
    if (this.inside) {
      const p = this.inside.tap(this.ndc(e.clientX, e.clientY));
      if (p) this.cb.onInsidePick?.(p);
      return;
    }
    if (this.placing) {
      const c = this.cellAt(e.clientX, e.clientY);
      if (c) this.cb.onCell?.(c);
      return;
    }
    this.cb.onPick(this.pickAt(e.clientX, e.clientY));
  };
  private hoverQueued = false;
  private onMove = (e: PointerEvent) => {
    if (this.inside && this.down) {
      // Dragging inside turns the camera around you.
      this.inside.turn(-(e.clientX - this.dragX) * 0.008);
      this.dragX = e.clientX;
      return;
    }
    if (this.down || this.hoverQueued || e.pointerType !== 'mouse') return;
    this.hoverQueued = true;
    requestAnimationFrame(() => {
      this.hoverQueued = false;
      if (this.inside) { this.renderer.domElement.style.cursor = this.inside.hover(this.ndc(e.clientX, e.clientY)) ? 'pointer' : 'grab'; return; }
      if (this.placing) { this.showPlacing(this.cellAt(e.clientX, e.clientY)); return; }
      const p = this.pickAt(e.clientX, e.clientY);
      const name = p?.kind === 'plot' ? this.plots.get(p.id)?.plot.name ?? null : null;
      this.setHover(name);
      this.renderer.domElement.style.cursor = p ? 'pointer' : 'grab';
    });
  };
  private setHover(name: string | null) { this.hovered = name; }

  private onVisibility = () => {
    if (this.paused) return;
    if (document.hidden) cancelAnimationFrame(this.raf);
    else { this.last = performance.now(); this.loop(); }
  };

  // ---------- Camera ----------

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.fx?.setSize(w, h, this.renderer.getPixelRatio());
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    const span = this.grid ? Math.max(this.grid.width, this.grid.depth) * 0.8 : 100;
    // (The Strip hangs off the edge; framing the town is what matters, and you can pan to it.)
    const aspect = w / h;
    // Fit the whole island whichever way the screen is shaped.
    const halfH = aspect > 1.2 ? span * 0.5 : (span * 0.62) / aspect;
    this.camera.left = -halfH * aspect;
    this.camera.right = halfH * aspect;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
    this.persp.aspect = aspect;
    this.persp.updateProjectionMatrix();
    this.inside?.resize(aspect);
  }

  private placeCamera() {
    this.resize();
    const d = 220;
    this.camera.position.set(d * 0.66, d * 0.68, d * 0.66).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  private clampTarget() {
    if (!this.grid) return;
    const t = this.controls.target;
    const lx = Math.max(this.grid.width / 2 + 30, this.games ? this.games.bounds.x1 + 10 : 0), lz = Math.max(this.grid.depth / 2, this.strip?.bounds.z1 ?? 0) + 30;
    const west = Math.max(lx, this.field ? -this.field.bounds.x0 + 10 : 0);
    const cx = THREE.MathUtils.clamp(t.x, -west, lx), cz = THREE.MathUtils.clamp(t.z, -lz, lz);
    if (cx !== t.x || cz !== t.z) {
      const dx = cx - t.x, dz = cz - t.z;
      t.x = cx; t.z = cz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }
    t.y = 0;
  }

  private focus(p: Vec, zoom: number) {
    const z1 = Math.max(this.camera.zoom, zoom);
    this.focusAnim = { from: this.controls.target.clone(), to: this.aimAt(p, z1), z0: this.camera.zoom, z1, t: 0 };
  }

  /** Where to point the map camera so p sits in the part of the screen you can see. */
  private aimAt(p: Vec, z1: number) {
    // Aim off-center so what you picked sits in the part of the screen you can see.
    const w = this.host.clientWidth || 1;
    const perPx = (this.camera.right - this.camera.left) / z1 / w;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const fwd = this.controls.target.clone().sub(this.camera.position).setY(0).normalize();
    return new THREE.Vector3(p.x, 0, p.z)
      .addScaledVector(right, (this.insets.right / 2) * perPx)
      .addScaledVector(fwd, -((this.insets.bottom / 2) * perPx) / Math.cos(0.96));
  }

  private pickPosition(p: Pick): Vec | null {
    if (!this.grid || !this.data) return null;
    const L = this.data.layout;
    if (p.kind === 'plot') { const v = this.plots.get(p.id); return v ? v.center : null; }
    if (p.kind === 'bot') { const c = this.citizens.get(p.id); return c ? { ...c.walker.pos } : null; }
    if (p.kind === 'townhall' || p.kind === 'arrivals') return this.grid.blockCenter(L.townHall.cx, L.townHall.cz);
    if (p.kind === 'app') { const lot = this.strip?.lots.find((l) => l.app.id === p.id); return lot ? lot.center : null; }
    if (p.kind === 'park') return this.grid.blockCenter(L.park.cx, L.park.cz);
    if (p.kind === 'sprout') { const v = this.sproutViews.get(p.id); return v ? v.at : null; }
    if (p.kind === 'field') { const b = this.field?.bounds; return b ? { x: (b.x0 + b.x1) / 2, z: 0 } : null; }
    if (p.kind === 'game') { const lot = this.games?.lots.find((l) => l.id === p.id); return lot ? lot.center : null; }
    if (p.kind === 'proposal') {
      const lot = this.data.proposals.find((x) => x.name === p.name)?.lot;
      return lot ? this.grid.cellCenter(lot.cx, lot.cz) : null;
    }
    return null;
  }

  /** On a slow GPU, drop to plain resolution and skip shadows rather than stutter. */
  private watchFps(dt: number) {
    if (this.lowPower || this.fpsSamples.length > 240) return;
    // A throttled tab (hidden, or its window covered) isn't a slow GPU.
    if (dt > 0.25) return;
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length === 240) {
      const avg = this.fpsSamples.slice(60).reduce((a, b) => a + b, 0) / 180;
      if (avg > 1 / 38) {
        this.lowPower = true;
        this.renderer.setPixelRatio(1);
        this.renderer.shadowMap.enabled = false;
        this.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
        this.resize();
      }
    }
  }
}

export { PITCH, GAP };
