import { AnimatedSprite, Assets, Container, Graphics, Texture } from "pixi.js";

type Manifest = {
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, string[]>;
};

/** Actividades que se pueden pedir desde el menú o que salen al azar. */
export type Activity = "jump" | "attack" | "climb" | "jetpack" | "crouch" | "crawl" | "celebrate" | "burrow";

export const ACTIVITIES: { id: Activity; label: string }[] = [
  { id: "jump", label: "Saltar" },
  { id: "attack", label: "Disparar el láser" },
  { id: "climb", label: "Subir una escalera" },
  { id: "jetpack", label: "Volar con el jetpack" },
  { id: "crouch", label: "Agacharse" },
  { id: "crawl", label: "Caminar agachado" },
  { id: "celebrate", label: "Celebrar" },
  { id: "burrow", label: "Esconderse en la madriguera" },
];

/** Probabilidad de que, al terminar un descanso, haga una actividad al azar. */
export type Frequency = "off" | "low" | "medium" | "high";
export const FREQUENCIES: { id: Frequency; label: string; chance: number }[] = [
  { id: "off", label: "Nunca", chance: 0 },
  { id: "low", label: "Baja", chance: 0.15 },
  { id: "medium", label: "Media", chance: 0.35 },
  { id: "high", label: "Alta", chance: 0.7 },
];

type State =
  | "idle" | "wave" | "walk" | "drag" | "fall" | "land" | "react"
  | "jump" | "attack" | "climb" | "jetpack" | "crouch" | "crawl"
  | "burrowIn" | "hidden" | "burrowOut";

// Madriguera: cada paso es un frame (burrowin_N / burrowout_N) y cuánto dura.
// Entre paso y paso hay un fundido cruzado para que no salte.
const BURROW_IN = [["burrowin_0", 0.4], ["burrowin_1", 0.32], ["burrowin_2", 0.32], ["burrowin_3", 0.4], ["burrowin_4", 0.3]] as const;
const BURROW_OUT = [["burrowout_0", 0.35], ["burrowout_1", 0.3], ["burrowout_2", 0.3], ["burrowout_3", 0.35], ["burrowout_4", 0.55]] as const;
const BURROW_FADE = 0.12;

const SCALE = 1;
const WALK_SPEED = 70; // px/s
const CRAWL_SPEED = 35; // px/s
const CLIMB_SPEED = 70; // px/s
const JET_SPEED = 170; // px/s
const LASER_SPEED = 950; // px/s
const GRAVITY = 2200; // px/s²
const CLICK_SLOP = 5; // px que se puede mover el ratón y que siga contando como clic
const CROSSFADE = 0.14; // s de fundido entre una animación y la siguiente
const TURN_TIME = 0.16; // s que tarda en darse la vuelta
const EASE_TIME = 0.45; // s para arrancar / frenar al caminar

// Animación inicial de cada estado: qué frames usa (nombre_índice) y a cuántos fps.
// Las actividades con fases cambian de frames sobre la marcha (ver update()).
const ANIMS: Record<State, { frames: string[]; fps: number }> = {
  idle: { frames: ["idle_0", "idle_1"], fps: 2 },
  wave: { frames: ["idle_2"], fps: 1 },
  walk: { frames: ["walk_0", "walk_1", "walk_2", "walk_3"], fps: 8 },
  drag: { frames: ["jump_1", "jump_2"], fps: 4 },
  fall: { frames: ["fall_0"], fps: 1 },
  land: { frames: ["fall_1"], fps: 1 },
  react: { frames: ["celebrate_0", "celebrate_1", "celebrate_2", "celebrate_1"], fps: 5 },
  jump: { frames: ["jump_0"], fps: 1 },
  attack: { frames: ["attack_0"], fps: 1 },
  climb: { frames: ["climb_0", "climb_1"], fps: 5 },
  jetpack: { frames: ["jetpack_0", "jetpack_1", "jetpack_2"], fps: 10 },
  crouch: { frames: ["crouch_0"], fps: 1 },
  crawl: { frames: ["crouch_0"], fps: 1 },
  burrowIn: { frames: ["burrowin_0"], fps: 1 },
  hidden: { frames: ["burrowin_4"], fps: 1 },
  burrowOut: { frames: ["burrowout_0"], fps: 1 },
};

// Escalera: posición de los largueros respecto al centro del sprite de escalar
// (medida en los frames climb_*), para que la escalera dibujada coincida.
const RAIL_L = -34;
const RAIL_R = 36;
const RUNG_GAP = 26;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t); // ease in-out
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

/** Muelle amortiguado: valor que vuelve a su reposo rebotando un poco. */
class Spring {
  v = 0;
  constructor(public x: number, public rest: number, private k = 260, private c = 14) {}
  kick(dx: number, dv = 0) { this.x += dx; this.v += dv; }
  step(dt: number) {
    this.v += (-this.k * (this.x - this.rest) - this.c * this.v) * dt;
    this.x += this.v * dt;
  }
}

type Bolt = { x: number; y: number; dir: number };

export class Pet {
  readonly view = new Container();
  // Jerarquía: root (posición y balanceo) > body (aplastar/estirar) > facing (mirar izq/der) > sprites
  private root = new Container();
  private body = new Container();
  private facing = new Container();
  private ladder = new Graphics(); // detrás del conejo
  private fx = new Graphics(); // rayos láser, delante
  private sprite!: AnimatedSprite;
  private ghost!: AnimatedSprite; // frame anterior, para el fundido
  private textures: Record<string, Texture> = {};
  private frameW = 0;
  private frameH = 0;

  private state: State = "fall";
  private stateTime = 0;
  private timer = 0;
  private phase = 0; // fase dentro de una actividad
  private fade = 1;
  private dir = 1;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private hop = 0; // altura extra del saltito al hacer clic
  private hopV = 0;
  private clock = 0;
  private tilt = 0; // inclinación propia de la actividad (jetpack, caminar agachado)
  private squash = new Spring(1, 1); // 1 = normal, <1 aplastado, >1 estirado
  private sway = new Spring(0, 0, 90, 9); // rotación al arrastrar
  private dragOffset = { x: 0, y: 0 };
  private downAt = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0, t: 0 };
  private pointerVx = 0;
  private moved = false;

  // Actividades
  private chance = 0.35;
  private ladderTop = 0; // y de la parte de arriba de la escalera
  private ladderX = 0;
  private ladderAlpha = 0;
  private ladderVisible = false;
  private shots = 0;
  private bolts: Bolt[] = [];
  private jetAltitude = 0;
  private jetEnd = 0;
  private burrowOffsetIn = -52; // dónde está el conejo respecto al cráter (px)
  private burrowOffsetOut = -51;
  private step = 0; // paso actual de la secuencia de la madriguera

  constructor(private bounds: () => { width: number; height: number }) {}

  async load() {
    const manifest: Manifest & { burrow?: { bunnyOffsetIn: number; bunnyOffsetOut: number } } =
      await (await fetch("sprites/manifest.json")).json();
    if (manifest.burrow) {
      this.burrowOffsetIn = manifest.burrow.bunnyOffsetIn * SCALE;
      this.burrowOffsetOut = manifest.burrow.bunnyOffsetOut * SCALE;
    }
    this.frameW = manifest.frameWidth * SCALE;
    this.frameH = manifest.frameHeight * SCALE;
    const byName: Record<string, string> = {};
    for (const [name, files] of Object.entries(manifest.animations))
      files.forEach((f, i) => (byName[`${name}_${i}`] = f));
    await Assets.load(Object.values(byName));
    for (const [n, url] of Object.entries(byName)) this.textures[n] = Texture.from(url);

    this.ghost = new AnimatedSprite([this.textures.idle_0]);
    this.sprite = new AnimatedSprite([this.textures.idle_0]);
    for (const s of [this.ghost, this.sprite]) s.anchor.set(0.5, 1); // pies abajo, centrado
    this.ghost.visible = false;
    this.facing.addChild(this.ghost, this.sprite);
    this.body.addChild(this.facing);
    this.root.addChild(this.body);
    this.root.scale.set(SCALE);
    this.view.addChild(this.ladder, this.root, this.fx);

    this.sprite.eventMode = "static";
    this.sprite.cursor = "grab";

    // Empieza cayendo desde arriba en un punto al azar.
    const { width } = this.bounds();
    this.x = rand(this.frameW, width - this.frameW);
    this.y = this.frameH;
    this.setState("fall", false);

    this.sprite.on("pointerdown", (e) => {
      if (e.button === 0) this.onDown(e.global.x, e.global.y); // el clic derecho abre el menú
    });
    window.addEventListener("pointermove", (e) => this.onMove(e.clientX, e.clientY));
    window.addEventListener("pointerup", (e) => { if (e.button === 0) this.onUp(); });
  }

  /** ¿Está el punto (en px de la ventana) sobre el conejo? Usado para el click-through. */
  hitTest(x: number, y: number): boolean {
    if (!this.sprite) return false;
    if (this.state === "drag") return true;
    const py = this.y - this.hop;
    const halfW = this.frameW * 0.38;
    return x >= this.x - halfW && x <= this.x + halfW && y >= py - this.frameH * 0.92 && y <= py;
  }

  isHidden() {
    return this.state === "hidden";
  }

  setFrequency(f: Frequency) {
    this.chance = FREQUENCIES.find((q) => q.id === f)?.chance ?? 0.35;
  }

  /** Empieza una actividad ya mismo (desde el menú de clic derecho). */
  doActivity(a: Activity) {
    if (!this.sprite || this.state === "drag") return;
    if (this.state === "burrowIn" || this.state === "burrowOut") return; // que termine primero
    if (this.state === "hidden") {
      // Ya está escondido: cualquier actividad lo hace salir primero.
      this.setState("burrowOut");
      return;
    }
    if (a === "burrow") {
      if (this.state === "fall" || this.state === "jetpack" || this.state === "climb" || this.state === "jump") return;
      this.setState("burrowIn");
      return;
    }
    // En el aire no tiene sentido empezar otra cosa: primero cae.
    if (this.state === "fall" || this.state === "jetpack" || this.state === "climb") this.cleanup();
    this.setState(a === "celebrate" ? "react" : a);
  }

  private frames(names: string[], fps: number, crossfade = false) {
    if (crossfade) this.startFade();
    this.sprite.textures = names.map((n) => this.textures[n]);
    this.sprite.animationSpeed = fps / 60;
    this.sprite.loop = true;
    this.sprite.gotoAndPlay(0);
  }

  private startFade() {
    this.ghost.textures = [this.sprite.texture];
    this.ghost.visible = true;
    this.fade = 0;
  }

  /** Quita lo que haya dejado una actividad (escalera, inclinación...). */
  private cleanup() {
    this.ladderVisible = false;
    this.tilt = 0;
  }

  private setState(s: State, crossfade = true) {
    const prev = this.state;
    if (prev === "climb" || prev === "jetpack" || prev === "crawl") this.cleanup();
    this.state = s;
    this.stateTime = 0;
    this.phase = 0;

    if (crossfade && prev !== s) this.startFade();
    const a = ANIMS[s];
    this.frames(a.frames, a.fps);

    const { width, height } = this.bounds();
    switch (s) {
      case "idle": this.timer = rand(2, 5); break;
      case "wave": this.timer = 1.2; this.squash.kick(0.06); break;
      case "walk":
        this.timer = rand(2.5, 6);
        this.dir = Math.random() < 0.5 ? -1 : 1;
        break;
      case "land": this.timer = 0.8; break;
      case "react":
        this.timer = 1.6;
        this.hopV = 260; // saltito de alegría
        this.squash.kick(-0.18);
        break;
      case "drag": this.squash.kick(0.15); this.cleanup(); break; // se estira al levantarlo
      case "fall": this.vy = 0; break;

      // Saltar: se agacha un instante (jump_0) y luego sale disparado hacia arriba.
      case "jump":
        this.timer = 0.18;
        this.squash.kick(-0.12);
        break;

      // Láser: apunta, dispara 3 veces y baja el arma.
      case "attack":
        this.timer = 0.45;
        this.shots = 3;
        break;

      // Escalera: aparece una escalera, sube, mira un momento y baja.
      case "climb": {
        const h = rand(180, 340);
        this.ladderX = this.x;
        this.ladderTop = Math.max(this.frameH + 10, height - this.frameH - h);
        this.ladderVisible = true;
        this.dir = 1; // los frames de escalar son de espaldas
        this.facing.scale.x = 1;
        this.sprite.stop();
        break;
      }

      // Jetpack: despega, vuela un rato ondulando y aterriza.
      case "jetpack":
        this.jetAltitude = rand(140, Math.min(420, height * 0.5));
        this.jetEnd = rand(4, 7);
        if (this.x < width * 0.25) this.dir = 1;
        else if (this.x > width * 0.75) this.dir = -1;
        break;

      // Madriguera: a partir de aquí x es el centro del cráter, no el del conejo.
      // Se coloca para que el conejo del primer frame quede donde estaba.
      case "burrowIn": {
        // Si el cráter quedaría fuera de la pantalla, mira hacia el otro lado.
        const cx = this.x - this.burrowOffsetIn * this.dir;
        if (cx < this.frameW * 0.75 || cx > width - this.frameW * 0.75) this.dir *= -1;
        this.facing.scale.x = this.dir;
        this.x -= this.burrowOffsetIn * this.dir;
        this.step = 0;
        this.timer = BURROW_IN[0][1];
        break;
      }
      case "hidden":
        this.timer = rand(5, 10);
        this.squash.kick(-0.08);
        break;
      case "burrowOut":
        this.step = 0;
        this.timer = BURROW_OUT[0][1];
        this.squash.kick(0.08);
        break;

      case "crouch": this.timer = rand(2, 3.5); this.squash.kick(-0.1); break;
      case "crawl":
        this.timer = rand(3, 5);
        if (Math.random() < 0.5) this.dir *= -1;
        this.squash.kick(-0.1);
        break;
    }
  }

  update(dt: number) {
    if (!this.sprite) return;
    this.clock += dt;
    this.stateTime += dt;
    const { width, height } = this.bounds();
    const ground = height;
    const minX = this.frameW / 2;
    const maxX = width - this.frameW / 2;
    const turnAtEdges = () => {
      if (this.x <= minX || this.x >= maxX) {
        this.x = clamp(this.x, minX, maxX);
        this.dir *= -1;
      }
    };

    switch (this.state) {
      case "idle":
        if ((this.timer -= dt) <= 0) {
          if (Math.random() < this.chance) {
            this.doActivity(pick(ACTIVITIES).id);
          } else {
            const r = Math.random();
            this.setState(r < 0.6 ? "walk" : r < 0.8 ? "wave" : "idle");
          }
        }
        break;
      case "wave":
      case "land":
      case "react":
      case "crouch":
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
      case "walk": {
        // Acelera al empezar y frena al terminar, en vez de arrancar en seco.
        const ease = smooth(clamp(this.stateTime / EASE_TIME, 0, 1)) * smooth(clamp(this.timer / EASE_TIME, 0, 1));
        this.x += this.dir * WALK_SPEED * ease * dt;
        turnAtEdges();
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
      }
      case "fall":
        this.vy += GRAVITY * dt;
        this.y += this.vy * dt;
        this.x += this.vx * dt;
        this.vx *= Math.pow(0.4, dt); // rozamiento con el aire
        if (this.x <= minX || this.x >= maxX) {
          this.x = clamp(this.x, minX, maxX);
          this.vx *= -0.5; // rebota en los bordes de la pantalla
        }
        if (this.y >= ground) this.landed(ground);
        break;
      case "drag":
        break;

      case "jump":
        if (this.phase === 0) {
          if ((this.timer -= dt) <= 0) {
            this.phase = 1;
            this.vy = -820;
            this.vx = this.dir * 110;
            this.squash.kick(0.2); // se estira al despegar
            this.frames(["jump_1"], 1, true);
          }
        } else {
          this.vy += GRAVITY * dt;
          this.y += this.vy * dt;
          this.x += this.vx * dt;
          turnAtEdges();
          if (this.phase === 1 && this.vy > 0) {
            this.phase = 2;
            this.frames(["jump_2"], 1, true);
          }
          if (this.y >= ground) {
            this.y = ground;
            this.vx = 0;
            this.squash.kick(-0.2);
            this.setState("idle");
          }
        }
        break;

      case "attack":
        // Fases: 0 apunta, 1 fogonazo (dispara), 2 retroceso; se repite por cada disparo.
        if ((this.timer -= dt) <= 0) {
          if (this.phase === 0 || this.phase === 2) {
            if (this.shots-- > 0) {
              this.phase = 1;
              this.timer = 0.12;
              this.frames(["attack_1"], 1);
              this.bolts.push({ x: this.x + this.dir * 50, y: this.y - 64, dir: this.dir });
              this.sway.kick(-this.dir * 0.05); // pequeño retroceso
            } else {
              this.setState("idle");
            }
          } else {
            this.phase = 2;
            this.timer = 0.3;
            this.frames(["attack_2"], 1);
          }
        }
        break;

      case "climb": {
        // Fases: 0 aparece la escalera, 1 sube, 2 mira arriba, 3 baja, 4 desaparece.
        const climbing = this.phase === 1 || this.phase === 3;
        if (climbing && !this.sprite.playing) this.sprite.play();
        if (!climbing && this.sprite.playing) this.sprite.stop();
        if (this.phase === 0 && this.ladderAlpha >= 0.99) this.phase = 1;
        else if (this.phase === 1) {
          this.y -= CLIMB_SPEED * dt;
          if (this.y <= this.ladderTop + this.frameH) {
            this.y = this.ladderTop + this.frameH;
            this.phase = 2;
            this.timer = 1.2;
          }
        } else if (this.phase === 2) {
          if ((this.timer -= dt) <= 0) this.phase = 3;
        } else if (this.phase === 3) {
          this.y += CLIMB_SPEED * 1.3 * dt;
          if (this.y >= ground) {
            this.y = ground;
            this.phase = 4;
            this.ladderVisible = false;
            this.setState("idle");
          }
        }
        break;
      }

      case "jetpack": {
        const t = this.stateTime;
        const landing = t > this.jetEnd;
        // Altura objetivo: sube suave, ondula mientras vuela y baja al final.
        const up = smooth(clamp(t / 1.2, 0, 1));
        const target = landing ? 0 : this.jetAltitude * up + Math.sin(t * 2.2) * 18;
        const alt = ground - this.y;
        const newAlt = landing ? Math.max(0, alt - 140 * dt) : alt + (target - alt) * Math.min(1, dt * 3);
        this.y = ground - newAlt;
        const speed = JET_SPEED * smooth(clamp(t / 0.8, 0, 1)) * (landing ? 0.5 : 1);
        this.x += this.dir * speed * dt;
        turnAtEdges();
        this.tilt = this.dir * 0.12 * (landing ? 0.3 : 1);
        if (landing && newAlt <= 0) {
          this.y = ground;
          this.squash.kick(-0.15);
          this.setState("idle");
        }
        break;
      }

      case "burrowIn":
      case "burrowOut": {
        const seq = this.state === "burrowIn" ? BURROW_IN : BURROW_OUT;
        if ((this.timer -= dt) <= 0) {
          this.step++;
          if (this.step < seq.length) {
            this.timer = seq[this.step][1];
            this.frames([seq[this.step][0]], 1, true);
            this.squash.kick(this.state === "burrowIn" ? -0.06 : 0.06);
          } else if (this.state === "burrowIn") {
            this.setState("hidden");
          } else {
            // Vuelve a ser el conejo normal, donde estaba en el último frame.
            this.x += this.burrowOffsetOut * this.dir;
            this.setState("idle");
          }
        }
        break;
      }
      case "hidden":
        if ((this.timer -= dt) <= 0) this.setState("burrowOut");
        break;

      case "crawl":
        this.x += this.dir * CRAWL_SPEED * smooth(clamp(this.stateTime / 0.3, 0, 1)) * dt;
        turnAtEdges();
        this.tilt = Math.sin(this.clock * 9) * 0.07; // contoneo
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
    }

    // Por si cambia el tamaño de la ventana, o algo lo deja flotando.
    const airborne = this.state === "drag" || this.state === "fall" || this.state === "jump" ||
      this.state === "climb" || this.state === "jetpack";
    const inBurrow = this.state === "burrowIn" || this.state === "hidden" || this.state === "burrowOut";
    if (this.state !== "drag") {
      if (!inBurrow) this.x = clamp(this.x, minX, maxX); // en la madriguera x es el cráter
      if (!airborne && this.y !== ground) {
        if (this.y < ground) this.setState("fall");
        else this.y = ground;
      }
    }

    this.updateBolts(dt, width);
    this.drawLadder(dt, ground);
    this.animate(dt);
  }

  private landed(ground: number) {
    this.y = ground;
    const impact = this.vy;
    this.vx = 0;
    // Se aplasta al tocar el suelo, más cuanto más rápido cae.
    this.squash.kick(-clamp(impact / 4000, 0.08, 0.3));
    this.setState(impact > 900 ? "land" : "idle");
  }

  private updateBolts(dt: number, width: number) {
    this.fx.clear();
    this.bolts = this.bolts.filter((b) => b.x > -60 && b.x < width + 60);
    for (const b of this.bolts) {
      b.x += b.dir * LASER_SPEED * dt;
      const len = 34;
      const x0 = Math.round(b.x - b.dir * len), x1 = Math.round(b.x);
      // Brillo exterior + núcleo claro.
      this.fx.moveTo(x0, b.y).lineTo(x1, b.y).stroke({ width: 9, color: 0xff3b6b, alpha: 0.25, cap: "round" });
      this.fx.moveTo(x0, b.y).lineTo(x1, b.y).stroke({ width: 4, color: 0xff5a7a, alpha: 0.9, cap: "round" });
      this.fx.moveTo(x0 + b.dir * 6, b.y).lineTo(x1, b.y).stroke({ width: 1.5, color: 0xffffff, cap: "round" });
    }
  }

  private drawLadder(dt: number, ground: number) {
    this.ladderAlpha = clamp(this.ladderAlpha + (this.ladderVisible ? dt : -dt) / 0.3, 0, 1);
    this.ladder.clear();
    if (this.ladderAlpha <= 0) return;
    const g = this.ladder;
    const xl = Math.round(this.ladderX + RAIL_L), xr = Math.round(this.ladderX + RAIL_R);
    const top = Math.round(this.ladderTop), bot = Math.round(ground);
    g.alpha = this.ladderAlpha;
    for (let y = bot - 12; y > top + 6; y -= RUNG_GAP)
      g.rect(xl, y - 3, xr - xl, 6).fill(0x9aa0ab).stroke({ width: 1.5, color: 0x2a2840 });
    for (const x of [xl, xr])
      g.roundRect(x - 3, top, 6, bot - top, 3).fill(0xb3b8c2).stroke({ width: 1.5, color: 0x2a2840 });
  }

  /** Movimiento secundario: fundidos, giro, aplastar/estirar, respiración y balanceo. */
  private animate(dt: number) {
    // Fundido cruzado.
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / CROSSFADE);
      const t = smooth(this.fade);
      this.sprite.alpha = t;
      this.ghost.alpha = 1 - t;
      if (this.fade >= 1) this.ghost.visible = false;
    } else {
      this.sprite.alpha = 1;
    }

    // Girarse: la escala horizontal pasa suavemente de 1 a -1 (o al revés).
    const target = this.dir;
    const fx = this.facing.scale.x;
    const stepTurn = (2 / TURN_TIME) * dt;
    this.facing.scale.x = Math.abs(target - fx) <= stepTurn ? target : fx + Math.sign(target - fx) * stepTurn;
    if (Math.abs(this.facing.scale.x) < 0.05) this.facing.scale.x = 0.05 * Math.sign(target);

    // Saltito.
    if (this.hop > 0 || this.hopV > 0) {
      this.hopV -= GRAVITY * 0.6 * dt;
      this.hop += this.hopV * dt;
      if (this.hop <= 0) {
        this.hop = 0;
        this.hopV = 0;
        this.squash.kick(-0.1);
      }
    }

    // Aplastar/estirar conservando volumen, más respiración suave en reposo.
    this.squash.step(dt);
    const breathe = this.state === "idle" || this.state === "crouch" ? Math.sin(this.clock * 2.4) * 0.012 : 0;
    const sy = this.squash.x + breathe;
    this.body.scale.set(1 / Math.sqrt(Math.max(sy, 0.3)), sy);

    // Balanceo como péndulo al arrastrar, según la velocidad del ratón.
    this.sway.rest = this.state === "drag" ? clamp(-this.pointerVx * 0.0006, -0.45, 0.45) : this.tilt;
    this.sway.step(dt);
    this.root.rotation = this.sway.x;
    // Al arrastrar, gira alrededor de la cabeza (donde lo agarras) en vez de los pies.
    const pivotY = this.state === "drag" ? -this.frameH * 0.75 : 0;
    this.root.pivot.y += (pivotY - this.root.pivot.y) * Math.min(1, dt * 12);

    // Pequeño rebote al caminar.
    const bob = this.state === "walk" ? Math.abs(Math.sin(this.clock * Math.PI * 4)) * 1.5
      : this.state === "crawl" ? Math.abs(Math.sin(this.clock * 9)) * 2 : 0;

    // Posición en píxeles enteros para que el sprite no se vea borroso.
    this.root.position.set(Math.round(this.x), Math.round(this.y - this.hop - bob + this.root.pivot.y));
    this.pointerVx *= Math.pow(0.02, dt); // la velocidad del ratón se apaga si deja de moverse
  }

  private onDown(x: number, y: number) {
    // En la madriguera no se puede agarrar: un clic estando escondido lo hace salir.
    if (this.state === "hidden") { this.setState("burrowOut"); return; }
    if (this.state === "burrowIn" || this.state === "burrowOut") return;
    this.downAt = { x, y };
    this.lastPointer = { x, y, t: performance.now() };
    this.pointerVx = 0;
    this.moved = false;
    this.dragOffset = { x: this.x - x, y: this.y - y };
    this.setState("drag");
    this.sprite.cursor = "grabbing";
  }

  private onMove(x: number, y: number) {
    if (this.state !== "drag") return;
    const now = performance.now();
    const dtm = Math.max(1, now - this.lastPointer.t) / 1000;
    this.pointerVx = this.pointerVx * 0.7 + ((x - this.lastPointer.x) / dtm) * 0.3;
    this.lastPointer = { x, y, t: now };
    if (Math.abs(x - this.downAt.x) > CLICK_SLOP || Math.abs(y - this.downAt.y) > CLICK_SLOP) this.moved = true;
    if (!this.moved) return;
    const { width, height } = this.bounds();
    this.x = clamp(x + this.dragOffset.x, 0, width);
    this.y = clamp(y + this.dragOffset.y, this.frameH, height);
  }

  private onUp() {
    if (this.state !== "drag") return;
    this.sprite.cursor = "grab";
    if (!this.moved) {
      this.setState("react"); // clic: celebra
      return;
    }
    // Al soltarlo conserva la inercia horizontal: se puede "lanzar".
    this.vx = clamp(this.pointerVx, -1200, 1200);
    this.setState("fall");
  }
}
