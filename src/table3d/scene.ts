/**
 * The table, in real 3D, as the phone's own table view shows it.
 *
 * It draws, and it moves chips. It knows nothing about money, rebuys or React: it is told
 * who sits where with which piles (`setTable`), and what has just travelled from whom to
 * whom (`flows`), and it is the one that has the chips in the air. Everything with letters
 * or for fingers is ordinary HTML on top (components/LiveTable), placed by the same camera
 * numbers (lib/tableFit).
 *
 * A frame is drawn only while something moves. A phone lying on the table for ten minutes
 * draws nothing at all in that time.
 */
import * as THREE from 'three';
import { loadChipModel } from '../lib/chip3d';
import type { ChipCount } from '../lib/chipPiles';
import { pileSpots } from '../lib/chipPiles';
import { BANK, type Flow } from '../lib/chipFlows';
import { follow, landsAfter, pose, slidePose, throwPose, throwTo, type Pose, type Throw } from '../lib/chipMotion';
import { CASE_D, CASE_GAP, CASE_Y, HAND_Y, printZ, project, railPath, RAIL_H, RAIL_W, TOKEN_R, unproject, type Seat, type TableFit } from '../lib/tableFit';
import { TablePace } from '../lib/tablePace';
import type { Look } from './looks';
import { CHIP_H, chipBody, pipeProfile, plate, railProfile, skirtProfile, sweep, tokenBody, tokenRing } from './parts';
import { makeSurfaces, type Surfaces } from './textures';

export interface TablePlayer {
  id: string;
  emoji: string;
  out: boolean;
  leader: boolean;
  piles: ChipCount[];
  /** the middle of their chips; `flat`: in one row, where there is width and no depth */
  at: { x: number; z: number; flat?: boolean };
}

export interface ChipKind {
  value: number;
  color: string;
  accent: string;
}

export interface FeltPrint {
  top: string;
  main: string;
  sub: string;
  foot: string;
}

/** Where the case with the chips stands, in chip radii. */
export interface CaseSpot {
  x: number;
  /** half its width */
  half: number;
}

const MAX_CHIPS = 520;
/** ...and as many in the case */
const IN_CASE = 210;
/** at most this many travel at once: more is a cloud, not a gesture */
const MAX_FLYING = 12;
const GAP_S = 0.052;
const SLIDE_S = 0.3;
const THICK = CHIP_H;

interface Chip {
  id: number;
  value: number;
  /** whose pile it belongs to (a player, the case), or `hand` while a finger has it */
  owner: string;
  pile: number;
  level: number;
  at: Pose;
  /** what it is doing; null = lying still */
  move: Move | null;
  /** nothing on top of it: its face is drawn */
  open: boolean;
  /** gone once it has arrived (it has been changed into other chips) */
  sink: boolean;
}

type Move =
  | { kind: 'throw'; t0: number; way: Throw; landed: boolean }
  | { kind: 'slide'; t0: number; dur: number; from: Pose; to: Pose }
  | { kind: 'held'; order: number };

interface Token {
  id: string;
  group: THREE.Group;
  body: THREE.Mesh;
  ring: THREE.Mesh;
  face: THREE.Mesh;
  emoji: string;
  out: boolean;
  leader: boolean;
  home: Pose;
  at: Pose;
  move: { t0: number; dur: number; from: Pose; to: Pose; hop: number } | null;
  /** 0 = face up, 1 = turned over */
  flip: number;
  flipTo: number;
  lift: number;
  liftTo: number;
}

export interface SceneOptions extends SceneEvents {
  /** the big screen, where the picture ends nearly where the table does (components/TvTableLive) */
  wall?: boolean;
}

/** What is left of the level: the light along the edge of the cloth. */
export interface TimeLeft {
  /** 1 = all of it, 0 = over */
  share: number;
  tone: 'run' | 'warn' | 'urgent' | 'break';
}

export interface SceneEvents {
  /** a chip has touched down (for the phone to tick) */
  onLand?: () => void;
  /** nothing moves any more */
  onRest?: () => void;
  /** drawing has failed half way: somebody has to show the table another way */
  onError?: (e: unknown) => void;
}

const UP = new THREE.Vector3(0, 1, 0);
/** picked up means nearer to the eye: what a finger holds is this much bigger */
const IN_HAND = 1.32;
/** the picture is made sharp again this long after the last movement, not in every pause of one */
const REST_MS = 220;
/** the light along the edge, in so many steps */
const TIME_STEPS = 400;

export class TableScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 1, 400);
  private look: Look;
  private events: SceneOptions;
  private surf!: Surfaces;
  private env: THREE.Texture | null = null;
  private lamp = new THREE.SpotLight(0xffffff, 1);

  private fit: TableFit | null = null;
  private seats = new Map<string, Seat>();
  /** where everybody's chips stand */
  private spots = new Map<string, TablePlayer['at']>();
  private caseAt: CaseSpot = { x: 0, half: 7 };

  private furniture = new THREE.Group();
  private print!: THREE.Mesh;
  private printText: FeltPrint | null = null;
  private printKey = '';

  private bodies!: THREE.InstancedMesh;
  private lattice!: THREE.InstancedMesh;
  private plaque!: THREE.InstancedMesh;
  private shades!: THREE.InstancedMesh;
  private caseChips!: THREE.InstancedMesh;
  private numbers = new Map<number, THREE.InstancedMesh>();
  private numberKeys = '';
  private kinds = new Map<number, { color: THREE.Color; accent: THREE.Color; dark: THREE.Color; light: boolean }>();

  private chips: Chip[] = [];
  private nextId = 1;
  private tokens = new Map<string, Token>();
  private tokenGeo!: { body: THREE.BufferGeometry; ring: THREE.BufferGeometry; face: THREE.BufferGeometry };

  private held: {
    from: string;
    chips: Chip[];
    vel: { x: number; y: number; z: number }[];
    goal: { x: number; y: number; z: number };
    /** a hand somewhere else: where it is comes in steps, and is walked in between */
    glide: { t0: number; dur: number; from: { x: number; z: number }; to: { x: number; z: number } } | null;
  } | null = null;
  private quietly = false;
  private raf = 0;
  private last = 0;
  private dead = false;
  private tilt = { x: 0, y: 0, gx: 0, gy: 0, vx: 0, vy: 0 };
  private time: TimeLeft | null = null;
  private timeLine: THREE.Mesh | null = null;
  private trim: THREE.MeshStandardMaterial | null = null;
  /** what is moving now is the table being laid, not something somebody did */
  private quiet = true;
  /** dots per CSS pixel right now, and what this device can do (lib/tablePace) */
  private ratio = 0;
  private pace = new TablePace(1, 1, false);
  private rest: ReturnType<typeof setTimeout> | null = null;

  /** one picture per change, nothing in between: asked for, or all this device can do */
  private get calm() {
    return this.quietly || this.pace.stills;
  }

  /** Everything that takes time (the model, the surfaces) happens here, before the first
   *  picture: the table appears finished, not in pieces. */
  static async open(canvas: HTMLCanvasElement, look: Look, events: SceneOptions = {}): Promise<TableScene> {
    const model = await loadChipModel();
    return new TableScene(canvas, look, model, events);
  }

  private constructor(canvas: HTMLCanvasElement, look: Look, model: THREE.Object3D, events: SceneOptions) {
    this.look = look;
    this.events = events;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    // the same curve the chips are drawn with everywhere else: a green chip stays green
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = look.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.surf = makeSurfaces(look.pattern);
    this.env = this.makeRoom();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = look.roomPower;
    this.scene.add(this.furniture);

    this.lamp.color.set(look.lamp);
    this.lamp.castShadow = true;
    this.lamp.penumbra = 1;
    this.lamp.decay = 0;
    this.lamp.shadow.mapSize.set(2048, 2048);
    this.lamp.shadow.bias = -0.0006;
    this.lamp.shadow.normalBias = 0.03;
    this.lamp.shadow.radius = 3.2;
    this.scene.add(this.lamp, this.lamp.target);

    this.makeChipMeshes(model);
    this.tokenGeo = {
      body: tokenBody(TOKEN_R, 0.62),
      ring: tokenRing(TOKEN_R, 0.62),
      face: new THREE.CircleGeometry(TOKEN_R * 0.76, 48).rotateX(-Math.PI / 2),
    };
  }

  /* ---------------- the room ---------------- */

  /** What the metal and the leather reflect: a dark room with one warm window above the
   *  table, a long strip of light on the left and a cold one behind. */
  private makeRoom(): THREE.Texture {
    const room = new THREE.Scene();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(60, 30, 60),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(this.look.room).multiplyScalar(0.16), side: THREE.BackSide }),
    );
    room.add(box);
    const panel = (w: number, h: number, x: number, y: number, z: number, color: string, power: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(26, 18, 2, 14, -6, this.look.lamp, 7);
    panel(5, 30, -26, 6, 4, this.look.lamp, 5);
    panel(34, 4, 6, 7, -28, this.look.room, 4);
    panel(10, 5, 24, 9, 12, this.look.room, 2.2);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const tex = pm.fromScene(room, 0.035).texture;
    pm.dispose();
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    return tex;
  }

  /* ---------------- the chips ---------------- */

  private makeChipMeshes(model: THREE.Object3D) {
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const mesh = new THREE.InstancedMesh(g, m, n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.frustumCulled = false;
      mesh.count = 0;
      return mesh;
    };
    const clay = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, vertexColors: true, envMapIntensity: 0.3 });
    const body = chipBody();
    this.bodies = inst(body, clay, MAX_CHIPS);
    this.bodies.castShadow = true;
    this.bodies.receiveShadow = true;
    this.caseChips = inst(body, clay, IN_CASE);
    this.caseChips.castShadow = true;
    this.caseChips.receiveShadow = true;

    // the gold lattice and the plate for the number: the real model, the upper face only
    model.updateMatrixWorld(true);
    const k = 1 / 0.0195;
    const parts: Record<string, THREE.BufferGeometry[]> = { gold: [], plaque: [] };
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material)?.name ?? '';
      const kind = mat.startsWith('gold') ? 'gold' : mat.includes('plaque') ? 'plaque' : '';
      if (!kind) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld).scale(k, k, k);
      g.computeBoundingBox();
      if (g.boundingBox!.max.y < THICK * 0.6) return;
      // sits on our own chip, which is a hair thinner at the rim
      g.translate(0, THICK + 0.004 - g.boundingBox!.min.y, 0);
      parts[kind].push(g);
    });
    const gold = new THREE.MeshStandardMaterial({ metalness: 0.8, roughness: 0.34, envMapIntensity: 1.05 });
    const dark = new THREE.MeshStandardMaterial({ metalness: 0.04, roughness: 0.5, envMapIntensity: 0.4 });
    this.lattice = inst(join(parts.gold), gold, 160);
    this.plaque = inst(join(parts.plaque), dark, 160);
    this.lattice.receiveShadow = true;
    this.plaque.receiveShadow = true;

    // the soft dark round everything that stands on the cloth
    const shade = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.shades = inst(shade, new THREE.MeshBasicMaterial({ map: this.surf.blob, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false }), 120);
    this.shades.renderOrder = 1;
    this.scene.add(this.shades, this.bodies, this.lattice, this.plaque, this.caseChips);
  }

  setChips(kinds: ChipKind[]) {
    const key = kinds.map((k) => `${k.value}${k.color}${k.accent}`).join('|');
    if (key === this.numberKeys) return;
    this.numberKeys = key;
    this.kinds.clear();
    for (const m of this.numbers.values()) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.MeshStandardMaterial).map?.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.numbers.clear();
    for (const k of kinds) {
      const color = new THREE.Color(k.color);
      const l = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;
      // the lattice is a line on the chip, not a second chip: most of the way to its colour
      this.kinds.set(k.value, { color: color.clone().multiplyScalar(0.94), accent: new THREE.Color(k.accent).lerp(color, 0.3), dark: color.clone().multiplyScalar(0.34), light: l > 0.42 });
      const map = this.numberTexture(String(k.value), l > 0.42, color);
      const g = new THREE.PlaneGeometry(1.5, 0.75).rotateX(-Math.PI / 2);
      const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 60);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 3;
      this.numbers.set(k.value, m);
      this.scene.add(m);
    }
    this.layCase();
  }

  /** The number on its plate: the plate is the chip's own colour, darker, as on the real one,
   *  and keeps the gold lines out of the figures. */
  private numberTexture(text: string, onLight: boolean, body: THREE.Color): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    const x = c.getContext('2d')!;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillStyle = `#${body.clone().multiplyScalar(onLight ? 0.82 : 0.42).getHexString()}`;
    x.beginPath();
    x.ellipse(64, 32, text.length <= 2 ? 40 : text.length === 3 ? 50 : 58, 30, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = onLight ? '#241c04' : '#ffffff';
    x.font = `800 ${text.length <= 2 ? 52 : text.length === 3 ? 44 : 36}px 'Inter', system-ui, sans-serif`;
    x.fillText(text, 64, 35);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  /* ---------------- the table ---------------- */

  /** The window has another shape, or somebody has come or gone: table, eye and places.
   *  `least`: as coarse as a moving picture may get; `mayStop`: rather none than a stuttering one. */
  setFit(fit: TableFit, seats: Map<string, Seat>, caseAt: CaseSpot, dpr: number, { least = 1.25, mayStop = false } = {}) {
    const old = this.fit;
    const full = Math.min(dpr, 2.5);
    if (this.pace.full !== full || !old || old.w !== fit.w || old.h !== fit.h) {
      const known = this.pace;
      this.pace = new TablePace(full, least, mayStop);
      // what this device can do has been measured, and it is still the same device
      if (old && known.ratio < known.full) this.pace.ratio = Math.max(this.pace.least, Math.min(full, known.ratio * Math.sqrt((old.w * old.h) / (fit.w * fit.h))));
      this.pace.stills = known.stills && mayStop;
      this.ratio = 0;
    }
    const same = this.fit && this.fit.a === fit.a && this.fit.b === fit.b && this.fit.w === fit.w && this.fit.h === fit.h && this.caseAt.x === caseAt.x && this.caseAt.half === caseAt.half;
    this.fit = fit;
    this.seats = seats;
    this.caseAt = caseAt;
    if (!same) {
      this.camera.fov = fit.fov;
      this.camera.aspect = fit.w / fit.h;
      this.camera.near = fit.dist * 0.4;
      this.camera.far = fit.dist * 2.2;
      this.camera.updateProjectionMatrix();
      this.placeCamera();
      this.buildFurniture();
      this.layCase();
      this.printKey = '';
      if (this.printText) this.setPrint(this.printText);
      // the piles go with the table, without a show
      for (const t of this.tokens.values()) {
        const s = seats.get(t.id);
        if (s) {
          t.home = tokenPose(s);
          t.at = { ...t.home };
          t.move = null;
        }
      }
      for (const c of this.chips) {
        if (c.owner === 'hand') continue;
        const p = this.slotPose(c.owner, c.pile, c.level, this.pileCount(c.owner));
        if (p) c.at = p;
        c.move = null;
      }
    }
    this.wake();
  }

  private placeCamera() {
    const f = this.fit!;
    // tilting the phone looks a hair round the piles: a window, not a picture
    const az = this.tilt.x * 0.06;
    const el = f.elev + this.tilt.y * 0.045;
    this.camera.position.set(f.target.x + Math.sin(az) * Math.cos(el) * f.dist, f.target.y + Math.sin(el) * f.dist, f.target.z + Math.cos(az) * Math.cos(el) * f.dist);
    this.camera.lookAt(f.target.x, f.target.y, f.target.z);
    this.camera.updateMatrixWorld();
  }

  private buildFurniture() {
    const f = this.fit!;
    const L = this.look;
    this.furniture.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    this.furniture.clear();
    const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = false, receive = true) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      this.furniture.add(mesh);
      return mesh;
    };
    const path = railPath(f.a, f.b, f.r, 0, 200);

    // on the floor: a pool of light under the table, or its shadow
    // (on the big screen the picture ends where the table does, and so must this)
    const big = !!this.events.wall;
    const floor = add(
      new THREE.PlaneGeometry((f.a + RAIL_W) * (big ? 2.12 : 2.5), (f.b + RAIL_W) * (big ? 2.16 : 2.34)).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.surf.blob, color: L.floor, transparent: true, opacity: L.floorAlpha, depthWrite: false, toneMapped: false }),
      false,
      false,
    );
    floor.position.set(0, -2.6, 1.5);

    const cloth = new THREE.MeshStandardMaterial({ color: L.felt, map: this.surf.felt, normalMap: this.surf.feltBump, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.94, metalness: 0, envMapIntensity: 0.35 });
    if (L.trimGlow > 0) {
      // glass over a grid that shines through a little
      cloth.roughness = 0.7;
      cloth.envMapIntensity = 0.12;
      cloth.normalScale.setScalar(0.12);
    }
    add(plate(path, 0, 1 / 6.5), cloth);

    const leather = new THREE.MeshPhysicalMaterial({ color: L.rail, normalMap: this.surf.leather, normalScale: new THREE.Vector2(0.55, 0.55), roughness: L.railRough, metalness: 0, clearcoat: L.railShine * 0.4, clearcoatRoughness: 0.36, vertexColors: true, envMapIntensity: 0.5 });
    add(sweep(path, railProfile(RAIL_W, RAIL_H), 0.26), leather, true);

    const wood = new THREE.MeshStandardMaterial({ color: L.wood, map: this.surf.wood, roughness: 0.42, vertexColors: true, envMapIntensity: 0.8 });
    add(sweep(path, skirtProfile(RAIL_W), 0.05), wood);

    const metal = new THREE.MeshStandardMaterial({ color: L.trim, metalness: 0.95, roughness: 0.24, envMapIntensity: 1.7, emissive: L.trim, emissiveIntensity: L.trimGlow });
    this.trim = metal.clone();
    add(sweep(path, pipeProfile(-0.05, 0.02, 0.13)), this.trim);
    // what is left of the level: from the far end clockwise, like the ring of the usual view
    const round = railPath(f.a, f.b, f.r, 0, TIME_STEPS);
    const glow = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0, envMapIntensity: 0.2 });
    this.timeLine = add(sweep([...round.slice(TIME_STEPS / 2), ...round.slice(0, TIME_STEPS / 2)], pipeProfile(-0.14, 0.05, 0.2)), glow, false, false);
    this.paintTime();

    // the betting line, printed
    const ink = new THREE.MeshStandardMaterial({ color: L.print, roughness: 0.9, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, emissive: L.print, emissiveIntensity: L.trimGlow * 0.4 });
    const inset = Math.min(f.a, f.b) * 0.13 + 0.6;
    const line = railPath(f.a, f.b, f.r, -inset, 200);
    add(sweep(line, [{ u: -0.05, v: 0.012 }, { u: 0.05, v: 0.012 }]), ink);

    // stitches along the rail: the little thing that gives the cushion its size
    const around = 2 * Math.PI * f.r + 4 * (f.a - f.r + f.b - f.r);
    const n = Math.round(around / 0.62);
    const stitch = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.05, 0.26, 2, 6).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: L.stitch, roughness: 0.6, emissive: L.stitch, emissiveIntensity: L.trimGlow * 0.55 }), n);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    railPath(f.a, f.b, f.r, RAIL_W * 0.17, n).forEach((p, i) => {
      q.setFromAxisAngle(UP, Math.atan2(-p.nz, p.nx));
      m4.compose(new THREE.Vector3(p.x, RAIL_H * 0.86, p.z), q, new THREE.Vector3(1, 1, 1));
      stitch.setMatrixAt(i, m4);
    });
    stitch.receiveShadow = true;
    this.furniture.add(stitch);

    this.buildCase(add, wood, metal);

    // print
    this.print = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.92, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, envMapIntensity: 0.3 }),
    );
    this.print.receiveShadow = true;
    this.print.position.y = 0.014;
    this.print.renderOrder = 1;
    this.print.visible = false; // nothing written yet
    this.furniture.add(this.print);

    /* The lamp hangs over the far left corner: shadows fall towards the eye and to the
       right, where the piles have room for them. */
    const reach = Math.max(f.a, f.b) + RAIL_W;
    this.lamp.position.set(-reach * 0.42, reach * 2.1, -reach * 0.62);
    this.lamp.target.position.set(0, 0, f.b * 0.05);
    this.lamp.intensity = 2.35 * L.lampPower;
    this.lamp.angle = Math.atan((reach * 1.16) / (reach * 2.1));
    this.lamp.distance = 0;
    const cam = this.lamp.shadow.camera as THREE.PerspectiveCamera;
    cam.near = reach * 1.1;
    cam.far = reach * 3.8;
    cam.updateProjectionMatrix();
    this.lamp.shadow.needsUpdate = true;
  }

  /** The open case the chips come out of, on a side table in front. */
  private buildCase(add: (g: THREE.BufferGeometry, m: THREE.Material, cast?: boolean, receive?: boolean) => THREE.Mesh, wood: THREE.Material, metal: THREE.Material) {
    const { x, half } = this.caseAt;
    if (!(half > 0)) return;
    const z = this.caseZ();
    const path = railPath(half, CASE_D / 2, 0.7, 0, 80);
    const put = (m: THREE.Mesh) => {
      m.position.set(x, CASE_Y, z);
      return m;
    };
    const shade = put(add(new THREE.PlaneGeometry(half * 2.5, CASE_D * 1.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.surf.blob, color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false }), false, false));
    shade.position.y -= 0.75;
    put(add(sweep(path, [{ u: -0.28, v: -0.6, ao: 0.3 }, { u: -0.28, v: 0.42, sharp: true }, { u: -0.2, v: 0.5 }, { u: 0.0, v: 0.5 }, { u: 0.08, v: 0.42 }, { u: 0.08, v: -0.7, ao: 0.4 }], 0.09), wood, true));
    put(add(sweep(path, pipeProfile(-0.1, 0.5, 0.055)), metal));
    const lining = new THREE.MeshStandardMaterial({ color: new THREE.Color(this.look.felt).multiplyScalar(0.35), roughness: 1, map: this.surf.felt, envMapIntensity: 0.1 });
    put(add(plate(railPath(half - 0.2, CASE_D / 2 - 0.2, 0.55, 0, 60), -0.58, 1 / 9), lining));
  }

  private caseZ() {
    return this.fit!.b + RAIL_W + CASE_GAP + CASE_D / 2;
  }

  /** The chips in the case, on edge, a run of each colour. */
  private layCase() {
    if (!this.fit) return;
    const kinds = [...this.kinds];
    const { x, half } = this.caseAt;
    let i = 0;
    if (half > 0 && kinds.length) {
      const room = half * 2 - 0.9;
      const gap = 0.34;
      const show = kinds.slice(0, 6);
      const each = Math.max(3, Math.min(Math.floor(IN_CASE / show.length), Math.floor((room - gap * (show.length - 1)) / show.length / THICK)));
      const used = show.length * each * THICK + gap * (show.length - 1);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      let at = x - used / 2;
      const lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
      for (const [, k] of show) {
        for (let j = 0; j < each; j++) {
          q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (i * 2.399) % 6.283).multiply(lie);
          m.compose(new THREE.Vector3(at + j * THICK, CASE_Y + 0.5, this.caseZ()), q, new THREE.Vector3(1, 1, 1));
          this.caseChips.setMatrixAt(i, m);
          this.caseChips.setColorAt(i, k.color);
          i++;
        }
        at += each * THICK + gap;
      }
    }
    this.caseChips.count = i;
    this.caseChips.instanceMatrix.needsUpdate = true;
    if (this.caseChips.instanceColor) this.caseChips.instanceColor.needsUpdate = true;
    this.lamp.shadow.needsUpdate = true;
    this.wake();
  }

  /* ---------------- what is printed on the cloth ---------------- */

  setPrint(p: FeltPrint) {
    this.printText = p;
    if (!this.fit || !this.print) return;
    const key = JSON.stringify([p, this.fit.w, this.fit.h]);
    if (key === this.printKey) return;
    this.printKey = key;
    const L = this.look;
    const W = 1024;
    const H = 640;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d')!;
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    const write = (text: string, y: number, size: number, soft: boolean, wide = 0, max = W * 0.98) => {
      if (!text) return;
      let s = size;
      const set = () => {
        x.font = (soft ? L.fontSoft : L.font).replace('{s}', String(s));
        (x as unknown as { letterSpacing?: string }).letterSpacing = `${Math.round(wide * s)}px`;
      };
      set();
      while (s > 12 && x.measureText(text).width > max) {
        s *= 0.94;
        set();
      }
      x.fillText(text, W / 2 + (wide * s) / 2, y);
    };
    x.fillStyle = L.printSoft;
    x.globalAlpha = 0.86;
    write(p.top, 92, 96, true, 0.1);
    x.globalAlpha = 1;
    x.fillStyle = L.print;
    write(p.main, 330, 282, false);
    x.fillStyle = L.printSoft;
    x.globalAlpha = 0.9;
    write(p.sub, 446, 92, true, 0.01);
    if (p.foot) {
      x.globalAlpha = 0.95;
      write(p.foot, 590, 100, true, 0.01);
    }
    const mat = this.print.material as THREE.MeshStandardMaterial;
    mat.map?.dispose();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    mat.map = t;
    if (L.trimGlow > 0) {
      mat.emissive = new THREE.Color(0xffffff);
      mat.emissiveMap = t;
      mat.emissiveIntensity = 0.45;
    }
    mat.needsUpdate = true;
    this.print.visible = true;
    const w = Math.min(this.fit.a * 1.04, this.fit.b * 0.8);
    this.print.scale.set(w, 1, w * (H / W) * 1.18);
    this.print.position.z = printZ(this.fit);
    this.wake();
  }

  /** How much of the level is left; null: nobody plays by a clock. */
  setTime(time: TimeLeft | null) {
    const step = (t: TimeLeft | null) => (t ? `${Math.round(t.share * TIME_STEPS)}${t.tone}` : '');
    if (step(time) === step(this.time)) return;
    this.time = time;
    this.paintTime();
    this.wake();
  }

  private paintTime() {
    const line = this.timeLine;
    if (!line || !this.trim) return;
    const t = this.time;
    // the light has gone out where the time has: what is left of the trim there is dark metal
    this.trim.color.set(this.look.trim).multiplyScalar(t ? 0.3 : 1);
    this.trim.emissiveIntensity = t ? 0 : this.look.trimGlow;
    line.visible = !!t && t.share > 0;
    if (!t) return;
    const each = (line.geometry.index?.count ?? 0) / TIME_STEPS;
    const left = Math.round(Math.max(0, Math.min(1, t.share)) * TIME_STEPS);
    line.geometry.setDrawRange(0, left * each);
    const m = line.material as THREE.MeshStandardMaterial;
    const color = t.tone === 'urgent' ? '#ff4a36' : t.tone === 'warn' ? '#ff9a3c' : t.tone === 'break' ? '#8fd6ff' : this.look.trimGlow > 0 ? this.look.trim : '#ffcf6b';
    m.color.set(color);
    m.emissive.set(color);
    m.emissiveIntensity = 0.85;
  }

  /* ---------------- who sits there, with what ---------------- */

  /**
   * The table as it is now. `flows`: what has travelled since the last time; everything
   * else that is different just is so. `hold`: somebody is still carrying chips, and this has
   * nothing to do with them.
   */
  setTable(players: TablePlayer[], flows: Flow[], opts: { still?: boolean; intro?: boolean; hold?: boolean } = {}) {
    const now = performance.now() / 1000;
    const still = opts.still || this.calm;
    this.quiet = !!opts.intro;
    this.setTokens(players, still, now);
    this.spots = new Map(players.map((p) => [p.id, p.at]));

    /* The chips a finger has put down belong to what happens next. */
    const hand = opts.hold ? [] : (this.held?.chips ?? []);
    if (!opts.hold) this.held = null;

    // 1. everybody who gives: the chips that go are taken off their piles
    const want = new Map(players.map((p) => [p.id, p.out ? [] : p.piles]));
    const leaving = new Map<string, Chip[]>();
    const missing = new Map<string, { value: number; pile: number; level: number }[]>();
    const owners = new Set([...want.keys(), ...this.chips.filter((c) => c.owner !== 'hand').map((c) => c.owner)]);
    for (const id of owners) {
      const { gone, open } = this.match(id, want.get(id) ?? []);
      leaving.set(id, mixed(gone));
      missing.set(id, open);
    }

    // 2. what travels, chip by chip
    let start = now + 0.02;
    for (const f of flows) {
      const couriers: Chip[] = [];
      // whatever is in the hand goes along, all of it
      const n = Math.max(hand.length, Math.min(MAX_FLYING, this.flightSize(f)));
      const spare = leaving.get(f.from) ?? [];
      while (couriers.length < n && hand.length) couriers.push(hand.shift()!);
      while (couriers.length < n && spare.length) couriers.push(spare.pop()!);
      const open = missing.get(f.to) ?? [];
      while (couriers.length < n) {
        const v = open[couriers.length % Math.max(1, open.length)]?.value ?? this.anyValue();
        if (v === undefined) break;
        const from = f.from === BANK ? this.casePose(v) : this.overPile(f.from);
        const c = this.chip(v, f.from, from);
        c.at.scale = 0.4;
        couriers.push(c);
      }
      couriers.forEach((c, i) => {
        const slot = this.takeSlot(open, c.value);
        const to = f.to === BANK ? this.casePose(c.value) : slot ? this.slotPose(f.to, slot.pile, slot.level, want.get(f.to)!.length) : this.overPile(f.to, 0.4);
        c.owner = f.to;
        c.pile = slot?.pile ?? -1;
        c.level = slot?.level ?? -1;
        c.sink = !slot;
        if (!to) return;
        if (still) {
          c.at = to;
          c.move = null;
        } else {
          c.move = { kind: 'throw', t0: start + i * GAP_S, way: throwTo({ ...c.at }, to, c.id), landed: false };
        }
      });
      start += Math.min(0.5, couriers.length * GAP_S * 0.6);
    }
    if (still) this.chips = this.chips.filter((c) => !c.sink);
    // taken up, but nothing came of it: put away
    for (const c of hand) this.fade(c, still, now);

    // 3. whoever has less than drawn, or other chips: changed on the spot
    const settle = flows.length && !still ? start + 0.28 : now;
    for (const [, gone] of leaving) for (const c of gone) this.fade(c, still, now);
    for (const [id, open] of missing) {
      open.forEach((s, i) => {
        const to = this.slotPose(id, s.pile, s.level, want.get(id)!.length);
        if (!to) return;
        if (still) {
          this.chip(s.value, id, to, s.pile, s.level);
          return;
        }
        if (opts.intro) {
          const c = this.chip(s.value, id, { ...to, y: to.y + 7 + s.level * 0.5, scale: 0.2 }, s.pile, s.level);
          c.move = { kind: 'throw', t0: now + s.level * 0.035 + s.pile * 0.05 + (this.seatNo(id) % 12) * 0.06, way: { from: { ...c.at }, to, up: 0.4, air: 0.3, spin: 1.2, dir: i }, landed: false };
          return;
        }
        const c = this.chip(s.value, id, { ...to, y: to.y + 1.6, scale: 0.05 }, s.pile, s.level);
        c.move = { kind: 'throw', t0: settle + i * 0.03, way: { from: { ...c.at }, to, up: 0.35, air: 0.24, spin: 0.6, dir: i * 2.4 }, landed: false };
      });
    }
    this.markOpen();
    this.lamp.shadow.needsUpdate = true;
    this.wake();
  }

  private seatNo(id: string) {
    return [...this.seats.keys()].indexOf(id);
  }

  /** how many chips show an amount in the air */
  private flightSize(f: Flow): number {
    const vals = [...this.kinds.keys()].sort((a, b) => b - a);
    let rest = f.units;
    let n = 0;
    for (const v of vals) {
      n += Math.floor(rest / v);
      rest %= v;
    }
    return Math.max(3, Math.min(MAX_FLYING, n + 2));
  }

  private anyValue(): number | undefined {
    const v = [...this.kinds.keys()];
    return v[Math.floor(v.length / 2)];
  }

  private takeSlot(open: { value: number; pile: number; level: number }[], value: number) {
    const i = open.findIndex((s) => s.value === value);
    return i >= 0 ? open.splice(i, 1)[0] : undefined;
  }

  /** Lay the chips somebody has onto the piles they should have. What is over is handed
   *  back, and what is missing. */
  private match(id: string, piles: ChipCount[]) {
    const slots: { value: number; pile: number; level: number }[] = [];
    piles.forEach((p, i) => {
      for (let l = 0; l < p.n; l++) slots.push({ value: p.value, pile: i, level: l });
    });
    // what somebody is carrying off their pile right now still has its place on it
    const carried = this.held?.from === id && id !== BANK ? this.held : null;
    const mine = this.chips.filter((c) => (c.owner === id || (carried && c.owner === 'hand')) && !c.sink);
    const byValue = new Map<number, Chip[]>();
    for (const c of mine) byValue.set(c.value, [...(byValue.get(c.value) ?? []), c]);
    const open: typeof slots = [];
    const now = performance.now() / 1000;
    // same value, lowest first: a pile that only grows is never touched
    for (const v of new Set(slots.map((s) => s.value))) {
      const have = (byValue.get(v) ?? []).sort((a, b) => a.pile - b.pile || a.level - b.level);
      const need = slots.filter((s) => s.value === v);
      const left: typeof slots = [];
      const free = new Set(have);
      for (const s of need) {
        const c = have.find((h) => free.has(h) && h.pile === s.pile && h.level === s.level);
        if (c) free.delete(c);
        else left.push(s);
      }
      const spare = [...free];
      for (const s of left) {
        const c = spare.shift();
        if (!c) {
          open.push(s);
          continue;
        }
        free.delete(c);
        c.pile = s.pile;
        c.level = s.level;
      }
      byValue.set(v, [...free]);
    }
    const gone = [...byValue.values()].flat().sort((a, b) => b.level - a.level);
    const leaving = new Set(gone);
    if (carried) {
      const kept = carried.chips.filter((c) => !leaving.has(c));
      carried.vel = carried.vel.slice(0, kept.length);
      carried.chips = kept;
      kept.forEach((c, i) => c.move?.kind === 'held' && (c.move.order = i));
    }
    for (const c of mine) {
      if (leaving.has(c) || c.owner === 'hand') continue;
      const to = this.slotPose(id, c.pile, c.level, piles.length);
      if (!to) continue;
      if (c.move?.kind === 'throw') {
        // still in the air: it lands where it belongs now
        c.move.way.to = to;
        continue;
      }
      if (Math.hypot(c.at.x - to.x, c.at.y - to.y, c.at.z - to.z) < 0.004) continue;
      if (this.calm) c.at = to;
      else c.move = { kind: 'slide', t0: now, dur: SLIDE_S, from: { ...c.at }, to };
    }
    return { gone: gone.sort((a, b) => a.level - b.level), open };
  }

  private fade(c: Chip, still: boolean, now: number) {
    if (still) {
      this.chips = this.chips.filter((x) => x !== c);
      return;
    }
    c.sink = true;
    c.move = { kind: 'slide', t0: now, dur: 0.18, from: { ...c.at }, to: { ...c.at, y: c.at.y + 0.5, scale: 0.02 } };
  }

  private chip(value: number, owner: string, at: Pose, pile = -1, level = -1): Chip {
    const c: Chip = { id: this.nextId++, value, owner, pile, level, at: { ...at }, move: null, open: true, sink: false };
    this.chips.push(c);
    return c;
  }

  private pileCount(id: string) {
    return this.chips.reduce((m, c) => (c.owner === id && !c.sink ? Math.max(m, c.pile + 1) : m), 0);
  }

  /** Where a chip lies in somebody's piles: never dead straight, always the same way. */
  private slotPose(id: string, pile: number, level: number, piles: number): Pose | null {
    const s = this.spots.get(id);
    if (!s || pile < 0) return null;
    const spot = pileSpots(piles, s.flat)[pile];
    if (!spot) return null;
    const j = (k: number) => ((Math.sin((pile * 7 + level * 13 + k) * 78.233) * 43758.5453) % 1) * 0.055;
    return pose(s.x + spot.x + j(1), level * THICK, s.z + spot.z + j(2), (((level * 53 + pile * 17) % 28) - 14) * 0.017);
  }

  /** just above somebody's chips */
  private overPile(id: string, up = 1.5): Pose {
    const s = this.spots.get(id);
    const own = this.chips.filter((c) => c.owner === id && !c.sink && c.level >= 0);
    const top = own.reduce((m, c) => Math.max(m, c.level), 0) * THICK;
    return pose((s?.x ?? 0) + Math.sin(this.nextId * 2.4) * 0.7, top + up, (s?.z ?? 0) + 0.6 + Math.cos(this.nextId * 2.4) * 0.5, this.nextId);
  }

  private casePose(value: number): Pose {
    const vals = [...this.kinds.keys()].slice(0, 6);
    const i = Math.max(0, vals.indexOf(value));
    const { x, half } = this.caseAt;
    const step = (half * 2 - 0.9) / Math.max(1, vals.length);
    const p = pose(x - half + 0.45 + step * (i + 0.5), CASE_Y + 1.3, this.caseZ(), 0);
    p.scale = 0.5;
    return p;
  }

  private markOpen() {
    const top = new Map<string, Chip>();
    for (const c of this.chips) {
      c.open = true;
      if (c.move && c.move.kind !== 'slide') continue;
      if (c.pile < 0) continue;
      const k = `${c.owner}/${c.pile}`;
      const t = top.get(k);
      if (!t || c.level > t.level) {
        if (t) t.open = false;
        top.set(k, c);
      } else c.open = false;
    }
  }

  /* ---------------- the players' tokens ---------------- */

  private setTokens(players: TablePlayer[], still: boolean, now: number) {
    const seen = new Set<string>();
    for (const p of players) {
      const seat = this.seats.get(p.id);
      if (!seat) continue;
      seen.add(p.id);
      let t = this.tokens.get(p.id);
      const home = tokenPose(seat);
      if (!t) {
        t = this.makeToken(p, home);
        this.tokens.set(p.id, t);
        if (!still) {
          // comes in from outside the picture, one after the other
          const from = { ...home, x: home.x + seat.nx * 9, z: home.z + seat.nz * 9, y: home.y + 5 };
          t.at = from;
          t.move = { t0: now + this.seatNo(p.id) * 0.05, dur: 0.46, from, to: home, hop: 1.2 };
        }
      } else if (Math.hypot(t.home.x - home.x, t.home.z - home.z) > 0.01) {
        t.home = home;
        if (still) t.at = { ...home };
        else t.move = { t0: now, dur: 0.42, from: { ...t.at }, to: home, hop: 1.6 };
      }
      if (t.emoji !== p.emoji) {
        t.emoji = p.emoji;
        const m = t.face.material as THREE.MeshStandardMaterial;
        m.map?.dispose();
        m.map = this.emojiTexture(p.emoji);
        m.needsUpdate = true;
      }
      if (t.out !== p.out || t.leader !== p.leader) {
        t.out = p.out;
        t.leader = p.leader;
        this.paintToken(t);
      }
      t.flipTo = 0;
      if (still) t.flip = t.flipTo;
    }
    for (const [id, t] of this.tokens) {
      if (seen.has(id)) continue;
      this.scene.remove(t.group);
      (t.face.material as THREE.MeshStandardMaterial).map?.dispose();
      for (const m of [t.body, t.ring, t.face]) (m.material as THREE.Material).dispose();
      this.tokens.delete(id);
    }
  }

  private makeToken(p: TablePlayer, home: Pose): Token {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.tokenGeo.body, new THREE.MeshPhysicalMaterial({ roughness: 0.6, clearcoat: 0.18, clearcoatRoughness: 0.3, vertexColors: true, envMapIntensity: 0.4 }));
    const ring = new THREE.Mesh(this.tokenGeo.ring, new THREE.MeshStandardMaterial({ metalness: 0.95, roughness: 0.22, envMapIntensity: 1.9 }));
    const face = new THREE.Mesh(this.tokenGeo.face, new THREE.MeshStandardMaterial({ map: this.emojiTexture(p.emoji), transparent: true, roughness: 0.7, envMapIntensity: 0.4 }));
    face.position.y = 0.62 * 0.86 + 0.012;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body, ring, face);
    this.scene.add(group);
    const t: Token = { id: p.id, group, body, ring, face, emoji: p.emoji, out: p.out, leader: p.leader, home, at: { ...home }, move: null, flip: 0, flipTo: 0, lift: 0, liftTo: 0 };
    this.paintToken(t);
    return t;
  }

  private paintToken(t: Token) {
    const L = this.look;
    const b = t.body.material as THREE.MeshPhysicalMaterial;
    const r = t.ring.material as THREE.MeshStandardMaterial;
    const f = t.face.material as THREE.MeshStandardMaterial;
    b.color.set(L.token);
    r.color.set(t.leader ? L.ringLeader : L.ring);
    r.emissive.set(t.leader ? L.ringLeader : L.trimGlow ? L.ring : '#000000');
    r.emissiveIntensity = t.leader ? 0.4 : L.trimGlow ? 0.35 : 0;
    // whoever has left the table: there, but not in play
    f.color.setScalar(t.out ? 0.34 : 1);
    f.opacity = t.out ? 0.75 : 1;
    if (t.out) r.color.multiplyScalar(0.4);
  }

  private emojiTexture(emoji: string): THREE.Texture {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const x = c.getContext('2d')!;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const fam = getComputedStyle(document.documentElement).getPropertyValue('--font-emoji-family') || 'sans-serif';
    x.font = `${Math.round(S * 0.72)}px ${fam}`;
    x.fillStyle = '#ffffff';
    x.fillText(emoji || '🙂', S / 2, S * 0.545);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  /** the one a finger is on, or could let go over */
  highlight(id: string | null) {
    for (const t of this.tokens.values()) t.liftTo = t.id === id ? 1 : 0;
    this.wake();
  }

  /* ---------------- a finger takes chips ---------------- */

  /** Take a handful off somebody's piles, or out of the case. It hangs right above them. */
  grab(from: string, values: number[]) {
    this.drop(null);
    const own = this.chips.filter((c) => c.owner === from && !c.sink && c.pile >= 0);
    const taken: Chip[] = [];
    for (const v of values) {
      const i = own.reduce((best, c, k) => (c.value === v && (best < 0 || c.level > own[best].level) ? k : best), -1);
      if (i >= 0) taken.push(own.splice(i, 1)[0]);
      else if (from === BANK) taken.push(this.chip(v, BANK, this.casePose(v)));
    }
    taken.forEach((c, i) => {
      c.owner = 'hand';
      c.move = { kind: 'held', order: i };
    });
    const at = from === BANK ? { x: this.caseAt.x, z: this.caseZ() } : (this.spots.get(from) ?? { x: 0, z: 0 });
    this.held = { from, chips: taken, vel: taken.map(() => ({ x: 0, y: 0, z: 0 })), goal: { x: 0, y: 0, z: 0 }, glide: null };
    this.carry(at);
    this.markOpen();
  }

  /** The finger is at this pixel. */
  drag(px: number, py: number) {
    if (this.fit) this.carry(unproject(this.fit, px, py, HAND_Y));
  }

  /** The hand is over this point of the table; `ms`: it takes that long to get there, because
   *  it is somebody else's hand and is only heard of now and then. */
  carry(to: { x: number; z: number }, ms = 0) {
    const h = this.held;
    if (!h) return;
    h.glide = ms > 0 ? { t0: performance.now() / 1000, dur: ms / 1000, from: { x: h.goal.x, z: h.goal.z }, to } : null;
    h.goal = ms > 0 ? { ...h.goal, y: HAND_Y } : { x: to.x, y: HAND_Y, z: to.z };
    this.wake();
  }

  /** Put down in front of somebody (they wait there), or let go: back where they were. */
  drop(over: string | null) {
    const h = this.held;
    if (!h) return;
    h.glide = null;
    if (over === BANK) {
      // over the open case, until somebody says that this is what they want
      h.goal = { x: this.caseAt.x, y: CASE_Y + 3, z: this.caseZ() - 0.3 };
      this.wake();
      return;
    }
    if (over) {
      const s = this.spots.get(over);
      if (s) {
        const top = this.chips.filter((c) => c.owner === over && !c.sink).reduce((m, c) => Math.max(m, c.level + 1), 0) * THICK;
        h.goal = { x: s.x, y: top + 1.1, z: s.z + 0.4 };
        this.wake();
      }
      return;
    }
    const now = performance.now() / 1000;
    this.held = null;
    h.chips.forEach((c, i) => {
      c.owner = h.from;
      const to = h.from === BANK ? this.casePose(c.value) : this.slotPose(h.from, c.pile, c.level, this.pileCount(h.from));
      c.sink = h.from === BANK;
      if (!to || this.calm) {
        if (to) c.at = to;
        c.move = null;
        return;
      }
      c.move = { kind: 'throw', t0: now + (h.chips.length - 1 - i) * 0.02, way: { ...throwTo({ ...c.at }, to, c.id), up: 0.9, air: 0.26 }, landed: true };
    });
    if (this.calm) this.chips = this.chips.filter((c) => !c.sink);
    this.markOpen();
    this.wake();
  }

  get holding() {
    return !!this.held;
  }

  /* ---------------- the phone is tilted ---------------- */

  lean(x: number, y: number) {
    if (this.calm) return;
    const t = this.tilt;
    if (Math.abs(x - t.gx) < 0.035 && Math.abs(y - t.gy) < 0.035) return;
    t.gx = x;
    t.gy = y;
    this.wake();
  }

  setCalm(calm: boolean) {
    this.quietly = calm;
  }

  /** Too slow for this device: whatever is on its way is there now. */
  private finish() {
    for (const c of this.chips) {
      const m = c.move;
      if (m?.kind === 'throw') Object.assign(c.at, m.way.to);
      else if (m?.kind === 'slide') Object.assign(c.at, m.to);
      if (m?.kind !== 'held') c.move = null;
    }
    this.chips = this.chips.filter((c) => !c.sink || c.move);
    for (const t of this.tokens.values()) {
      if (t.move) t.at = { ...t.move.to };
      t.move = null;
      t.lift = t.liftTo;
    }
    this.drop(null);
    this.markOpen();
  }

  /** So many dots per CSS pixel from now on. */
  private sharpness(ratio: number) {
    if (Math.abs(this.ratio - ratio) < 0.01) return;
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.fit!.w, this.fit!.h, false);
  }

  /* ---------------- drawing ---------------- */

  private wake() {
    if (this.raf || this.dead || !this.fit) return;
    if (this.rest) clearTimeout(this.rest);
    this.rest = null;
    this.last = 0;
    this.pace.start();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (ms: number) => {
    this.raf = 0;
    if (this.dead || !this.fit) return;
    const now = performance.now() / 1000;
    const dt = this.last ? Math.min(0.05, (ms - this.last) / 1000) : 1 / 60;
    // whoever cannot keep up gets fewer dots while it moves, not fewer chips
    if (this.last) this.pace.tick(ms - this.last);
    this.last = ms;
    let busy = false;
    try {
      if (this.pace.stills && !this.quietly) this.finish();
      busy = this.step(now, dt);
      // the first picture of all is a sharp one, and so is every single one
      this.sharpness(busy && this.ratio ? this.pace.ratio : this.ratio && this.ratio < this.pace.full && !this.calm ? this.ratio : this.pace.full);
      this.write();
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
    } catch (e) {
      // nobody waits for this frame, so nobody would hear about it
      this.dead = true;
      this.events.onError?.(e);
      return;
    }
    if (busy) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    this.events.onRest?.();
    if (this.ratio >= this.pace.full - 0.01) return;
    this.rest = setTimeout(() => {
      this.rest = null;
      if (this.dead || this.raf || !this.fit) return;
      this.ratio = 0;
      this.wake();
    }, REST_MS);
  };

  /** Move everything on by one frame. True while something is still on its way. */
  private step(now: number, dt: number): boolean {
    let busy = false;
    let reopen = false;
    const glide = this.held?.glide;
    if (glide) {
      const k = Math.min(1, (now - glide.t0) / glide.dur);
      this.held!.goal.x = glide.from.x + (glide.to.x - glide.from.x) * k;
      this.held!.goal.z = glide.from.z + (glide.to.z - glide.from.z) * k;
      if (k >= 1) this.held!.glide = null;
      else busy = true;
    }
    for (const c of this.chips) {
      const m = c.move;
      if (!m) continue;
      if (m.kind === 'held') {
        busy = this.hang(c, m.order, dt) || busy;
        continue;
      }
      if (now < m.t0) {
        busy = true;
        continue;
      }
      let done = false;
      if (m.kind === 'throw') {
        done = throwPose(m.way, now - m.t0, c.at);
        if (!m.landed && now - m.t0 >= landsAfter(m.way)) {
          m.landed = true;
          reopen = true;
          if (!this.quiet) this.events.onLand?.();
          if (c.sink) done = true;
        }
      } else done = slidePose(m.from, m.to, (now - m.t0) / m.dur, c.at);
      if (done) {
        c.move = null;
        reopen = true;
      } else busy = true;
    }
    if (reopen) {
      this.chips = this.chips.filter((c) => !(c.sink && !c.move));
      this.markOpen();
    }
    for (const t of this.tokens.values()) {
      if (t.move) {
        const k = Math.max(0, (now - t.move.t0) / t.move.dur);
        const e = 1 - (1 - Math.min(1, k)) ** 3;
        const { from, to, hop } = t.move;
        t.at.x = from.x + (to.x - from.x) * e;
        t.at.z = from.z + (to.z - from.z) * e;
        t.at.y = from.y + (to.y - from.y) * e + Math.sin(Math.PI * Math.min(1, k)) * hop;
        if (k >= 1) {
          t.at = { ...to };
          t.move = null;
        } else busy = true;
      }
      const l = t.lift + (t.liftTo - t.lift) * (1 - Math.exp(-dt * 18));
      t.lift = this.calm || Math.abs(l - t.liftTo) < 0.004 ? t.liftTo : l;
      if (t.lift !== t.liftTo) busy = true;
    }
    const g = this.tilt;
    [g.x, g.vx] = follow(g.x, g.vx, g.gx, 7, dt);
    [g.y, g.vy] = follow(g.y, g.vy, g.gy, 7, dt);
    if (Math.abs(g.x - g.gx) + Math.abs(g.y - g.gy) > 0.002) {
      busy = true;
      this.placeCamera();
    }
    return busy;
  }

  /** What hangs on the finger: the lowest chip follows it, every other one the chip below,
   *  a little later. Move fast and the stack bends. */
  private hang(c: Chip, order: number, dt: number): boolean {
    const h = this.held;
    if (!h) return false;
    const v = h.vel[order];
    /* The stack stays in the hand: the lowest chip is a thirtieth of a second behind the
       finger, the top one twice that, so a quick hand bends it and does not lose it. */
    const goal = { x: h.goal.x, y: h.goal.y + order * THICK * IN_HAND, z: h.goal.z };
    const rate = 60 - Math.min(order, 14) * 2.1;
    [c.at.x, v.x] = follow(c.at.x, v.x, goal.x, rate, dt);
    [c.at.y, v.y] = follow(c.at.y, v.y, goal.y, 26, dt);
    [c.at.z, v.z] = follow(c.at.z, v.z, goal.z, rate, dt);
    const speed = Math.hypot(v.x, v.z);
    c.at.lean = Math.min(0.5, speed * 0.009);
    if (speed > 0.5) c.at.dir = Math.atan2(v.z, v.x);
    c.at.scale += (IN_HAND - c.at.scale) * (1 - Math.exp(-dt * 16));
    c.at.yaw += (order * 0.09 - c.at.yaw) * (1 - Math.exp(-dt * 10));
    return speed > 0.02 || Math.abs(c.at.x - goal.x) + Math.abs(c.at.y - goal.y) + Math.abs(c.at.z - goal.z) > 0.01 || Math.abs(c.at.scale - IN_HAND) > 0.005;
  }

  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private axis = new THREE.Vector3();

  private matrixOf(at: Pose): THREE.Matrix4 {
    this.q.setFromAxisAngle(UP, at.yaw);
    if (at.lean > 1e-4) {
      this.axis.set(-Math.sin(at.dir), 0, Math.cos(at.dir)).negate();
      this.q2.setFromAxisAngle(this.axis, at.lean);
      this.q.premultiply(this.q2);
    }
    this.p.set(at.x, at.y, at.z);
    this.s.setScalar(Math.max(0.001, at.scale));
    return this.m4.compose(this.p, this.q, this.s);
  }

  private write() {
    let n = 0;
    let top = 0;
    let sh = 0;
    const nums = new Map<number, number>();
    for (const c of this.chips) {
      const k = this.kinds.get(c.value);
      if (!k || n >= MAX_CHIPS) continue;
      const m = this.matrixOf(c.at);
      this.bodies.setMatrixAt(n, m);
      this.bodies.setColorAt(n, k.color);
      n++;
      if (c.open && top < 160) {
        this.lattice.setMatrixAt(top, m);
        this.lattice.setColorAt(top, k.accent);
        this.plaque.setMatrixAt(top, m);
        this.plaque.setColorAt(top, k.dark);
        top++;
        const mesh = this.numbers.get(c.value);
        const i = nums.get(c.value) ?? 0;
        if (mesh && i < 60) {
          // the number lies on the chip, but never upside down
          this.p.set(0, THICK + 0.034, 0);
          mesh.setMatrixAt(i, this.m4.multiply(this.up.setPosition(this.p)));
          nums.set(c.value, i + 1);
        }
      }
      if (c.level === 0 && sh < 119 && !c.move) sh = this.shade(sh, c.at.x + 0.12, 0.018, c.at.z + 0.14, 1.5);
    }
    for (const t of this.tokens.values()) {
      const y = t.at.y + t.lift * 0.75;
      t.group.position.set(t.at.x, y, t.at.z);
      t.group.rotation.set(TOKEN_TILT, 0, 0);
      const s = 1 + t.lift * 0.1;
      t.group.scale.setScalar(s);
    }
    this.shades.count = sh;
    this.bodies.count = n;
    this.lattice.count = this.plaque.count = top;
    for (const [v, mesh] of this.numbers) {
      mesh.count = nums.get(v) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const mesh of [this.bodies, this.lattice, this.plaque, this.shades]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private up = new THREE.Matrix4();

  private shade(i: number, x: number, y: number, z: number, r: number): number {
    this.m4.makeScale(r, 1, r).setPosition(x, y, z);
    this.shades.setMatrixAt(i, this.m4);
    return i + 1;
  }

  /** Where a point of the table is in the window right now (the tilt included). */
  seen(x: number, y: number, z: number) {
    return project(this.fit!, { x, y, z });
  }

  dispose() {
    this.dead = true;
    if (this.rest) clearTimeout(this.rest);
    cancelAnimationFrame(this.raf);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        (mat as THREE.MeshStandardMaterial).map?.dispose();
        mat.dispose();
      }
    });
    this.env?.dispose();
    this.surf.dispose();
    this.renderer.dispose();
    // a browser hands out sixteen of these, and takes one back when it gets round to it
    this.renderer.forceContextLoss();
  }
}

/** leaning towards the eye: a face, not an ellipse */
const TOKEN_TILT = 0.2;

function tokenPose(s: Seat): Pose {
  return pose(s.x, RAIL_H - 0.18, s.z);
}

/** Several shapes as one, so a chip's gold is one thing to draw. */
function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nor.push(...(g.getAttribute('normal').array as Float32Array));
    g0.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

/** A handful as it is grabbed: one off every pile in turn, not one pile after the other.
 *  The last one in the list is the first to go. */
function mixed(chips: Chip[]): Chip[] {
  const piles = new Map<number, Chip[]>();
  for (const c of chips) piles.set(c.pile, [...(piles.get(c.pile) ?? []), c]);
  const rows = [...piles.values()].map((p) => p.sort((a, b) => a.level - b.level)).sort((a, b) => a[0].value - b[0].value);
  const out: Chip[] = [];
  while (rows.some((r) => r.length)) for (const r of rows) if (r.length) out.push(r.pop()!);
  return out.reverse();
}
