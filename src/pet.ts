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
  | "burrowIn" | "hidden" | "burrowOut" | "dizzy";

// Madriguera (hoja de 50 frames, burrow_0..burrow_49 = frames 1..50 de la hoja):
// entrar = frames 1-26 (acercarse, lanzarse, bajar, portal), escondido = frame 28
// (cráter vacío), salir = frame 27 ("!") y 29-50 (asomarse, saltar, celebrar).
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `burrow_${a + i}`);
const BURROW_IN = range(0, 25);
const BURROW_HIDDEN = ["burrow_27"];
const BURROW_OUT = ["burrow_26", ...range(28, 49)];
const BURROW_FPS = 14;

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

// Lanzamiento con impulso: sacudirlo rápido mientras lo arrastras acumula carga
// (0..1), y al soltarlo sale disparado con más fuerza.
const CHARGE_SPEED = 900; // px/s de ratón a partir de los cuales se empieza a cargar
const CHARGE_RATE = 2.2; // cuánto carga por segundo a velocidad alta
const CHARGE_DECAY = 0.7; // cuánto se descarga por segundo si lo mueves lento
const CHARGE_BOOST = 1.6; // con la carga llena, la velocidad de lanzamiento se multiplica por 1 + esto
const CHARGE_MIN_THROW = 2600; // con la carga llena, sale al menos a esta velocidad
const MAX_THROW = 5200; // px/s
const THROW_WINDOW = 90; // ms de movimiento del ratón que cuentan para la velocidad al soltar
const WALL_BOUNCE = 0.6; // fracción de velocidad que conserva al rebotar en un borde
const HARD_HIT = 1700; // px/s: un choque más fuerte que esto lo deja mareado
const FLOOR_BOUNCE_MIN = 1500; // px/s: si cae más rápido que esto, rebota en el suelo

type Burst = { x: number; y: number; nx: number; ny: number; t: number; power: number };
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
  burrowIn: { frames: BURROW_IN, fps: BURROW_FPS },
  hidden: { frames: BURROW_HIDDEN, fps: 1 },
  burrowOut: { frames: BURROW_OUT, fps: BURROW_FPS },
  dizzy: { frames: ["fall_1"], fps: 1 },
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
  private pointerVy = 0;
  private pointerSpeed = 0; // rapidez del recorrido del ratón, para cargar el impulso
  private moved = false;
  private trail: { x: number; y: number; t: number }[] = []; // últimas posiciones del ratón
  private charge = 0; // impulso acumulado al sacudirlo (0..1)
  private thrown = false; // vuela porque lo lanzaron (rebota en los bordes)
  private hardestHit = 0; // choque más fuerte de este vuelo, para marearse al caer
  private bursts: Burst[] = []; // destellos de los choques
  private shake = 0; // temblor tras un golpe fuerte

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
      case "fall": if (!this.thrown) this.vy = 0; break; // lanzado: conserva la velocidad
      case "dizzy": this.timer = 2.2; this.squash.kick(-0.25); break;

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
        this.sprite.loop = false;
        this.timer = BURROW_IN.length / BURROW_FPS;
        break;
      }
      case "hidden":
        this.timer = rand(5, 10);
        break;
      case "burrowOut":
        this.sprite.loop = false;
        this.timer = BURROW_OUT.length / BURROW_FPS + 0.25; // se queda un instante celebrando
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
      case "dizzy":
        // Tambaleo de mareo que se va calmando.
        this.tilt = Math.sin(this.clock * 7) * 0.16 * clamp(this.timer / 1.2, 0.3, 1);
        if ((this.timer -= dt) <= 0) {
          this.tilt = 0;
          this.setState("idle");
        }
        break;
      case "walk": {
        // Acelera al empezar y frena al terminar, en vez de arrancar en seco.
        const ease = smooth(clamp(this.stateTime / EASE_TIME, 0, 1)) * smooth(clamp(this.timer / EASE_TIME, 0, 1));
        this.x += this.dir * WALK_SPEED * ease * dt;
        turnAtEdges();
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
      }
      case "fall": {
        this.vy += GRAVITY * dt;
        this.y += this.vy * dt;
        this.x += this.vx * dt;
        this.vx *= Math.pow(this.thrown ? 0.75 : 0.4, dt); // rozamiento con el aire
        // Rebota en los bordes de la pantalla; si va rápido, se estampa.
        if (this.x <= minX || this.x >= maxX) {
          const side = this.x <= minX ? -1 : 1;
          this.x = clamp(this.x, minX, maxX);
          if (this.vx * side > 0) {
            this.hitWall(Math.abs(this.vx), side, 0, this.x + side * this.frameW * 0.35, this.y - this.frameH * 0.5);
            this.vx = -this.vx * (this.thrown ? WALL_BOUNCE : 0.5);
          }
        }
        // Techo: la cabeza no puede salir por arriba.
        const top = this.frameH;
        if (this.y < top) {
          this.y = top;
          if (this.vy < 0) {
            this.hitWall(-this.vy, 0, -1, this.x, 0);
            this.vy = -this.vy * WALL_BOUNCE;
          }
        }
        if (this.y >= ground) this.landed(ground);
        break;
      }
      case "drag": {
        // Sacudirlo rápido carga el impulso; moverlo lento lo va descargando.
        const speed = this.pointerSpeed;
        if (speed > CHARGE_SPEED) this.charge = Math.min(1, this.charge + ((speed - CHARGE_SPEED) / 2000) * CHARGE_RATE * dt);
        else this.charge = Math.max(0, this.charge - CHARGE_DECAY * dt);
        break;
      }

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
        // Los frames ya traen el movimiento: solo hay que esperar a que terminen.
        if ((this.timer -= dt) <= 0) {
          if (this.state === "burrowIn") {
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
    this.drawFx(dt);
    this.drawLadder(dt, ground);
    this.animate(dt);
  }

  private landed(ground: number) {
    this.y = ground;
    const impact = this.vy;
    // Lanzado con fuerza: rebota en el suelo en vez de quedarse.
    if (this.thrown && impact > FLOOR_BOUNCE_MIN) {
      this.hitWall(impact, 0, 1, this.x, ground);
      this.vy = -impact * 0.38;
      this.vx *= 0.7;
      return;
    }
    this.vx = 0;
    // Se aplasta al tocar el suelo, más cuanto más rápido cae.
    this.squash.kick(-clamp(impact / 4000, 0.08, 0.3));
    const dizzy = this.thrown && this.hardestHit > HARD_HIT;
    this.thrown = false;
    this.hardestHit = 0;
    this.setState(dizzy ? "dizzy" : impact > 900 ? "land" : "idle");
  }

  /** Choque contra un borde de la pantalla. (nx, ny) apunta hacia la pared. */
  private hitWall(speed: number, nx: number, ny: number, x: number, y: number) {
    if (speed < 250) return;
    const power = clamp(speed / 3500, 0, 1);
    this.hardestHit = Math.max(this.hardestHit, speed);
    // Se aplasta contra la pared y se sacude, más cuanto más fuerte el golpe.
    this.squash.kick(nx !== 0 ? 0.12 + power * 0.35 : -(0.12 + power * 0.35));
    this.sway.kick(0, -nx * (1.5 + power * 6) + (Math.random() - 0.5) * power * 4);
    this.shake = Math.max(this.shake, power * 0.35);
    if (speed > 600) this.bursts.push({ x, y, nx, ny, t: 0, power });
  }

  /** Destellos de los choques, estelas de velocidad y estrellitas de mareo. */
  private drawFx(dt: number) {
    const g = this.fx;
    // Destello: rayitas que salen de la pared hacia fuera y se desvanecen.
    this.bursts = this.bursts.filter((b) => (b.t += dt) < 0.35);
    for (const b of this.bursts) {
      const k = b.t / 0.35;
      const n = 5 + Math.round(b.power * 5);
      const base = Math.atan2(-b.ny, -b.nx); // hacia fuera de la pared
      for (let i = 0; i < n; i++) {
        const a = base + ((i / (n - 1)) - 0.5) * Math.PI * 0.9;
        const r0 = 10 + k * 40 * (0.6 + b.power), r1 = r0 + 14 + b.power * 22 * (1 - k);
        g.moveTo(b.x + Math.cos(a) * r0, b.y + Math.sin(a) * r0)
          .lineTo(b.x + Math.cos(a) * r1, b.y + Math.sin(a) * r1)
          .stroke({ width: 3 + b.power * 3, color: 0xfff1a8, alpha: (1 - k) * 0.95, cap: "round" });
      }
    }
    // Estela de velocidad cuando va volando rápido.
    const speed = Math.hypot(this.vx, this.vy);
    if (this.state === "fall" && this.thrown && speed > 1100) {
      const ux = this.vx / speed, uy = this.vy / speed;
      const len = clamp(speed / 30, 30, 140);
      const cy = this.y - this.frameH * 0.5;
      for (const off of [-22, 0, 22]) {
        const px = -uy * off, py = ux * off;
        const x0 = this.x + px - ux * 30, y0 = cy + py - uy * 30;
        g.moveTo(x0, y0).lineTo(x0 - ux * len * (off === 0 ? 1 : 0.7), y0 - uy * len * (off === 0 ? 1 : 0.7))
          .stroke({ width: 3, color: 0xffffff, alpha: 0.35, cap: "round" });
      }
    }
    // Carga del impulso mientras lo sacudes: un aro que crece y brilla.
    if (this.state === "drag" && this.charge > 0.05) {
      const cy = this.y - this.frameH * 0.5;
      const r = this.frameW * (0.42 + this.charge * 0.12) + Math.sin(this.clock * 30) * 2 * this.charge;
      g.circle(this.x, cy, r).stroke({ width: 2 + this.charge * 4, color: 0x7fd8ff, alpha: 0.25 + this.charge * 0.5 });
    }
    // Estrellitas girando sobre la cabeza al marearse.
    if (this.state === "dizzy") {
      const hx = this.x - this.dir * this.frameW * 0.05, hy = this.y - this.frameH * 0.66; // sobre la cabeza (tumbado)
      for (let i = 0; i < 3; i++) {
        const a = this.clock * 5 + (i * Math.PI * 2) / 3;
        const sx = hx + Math.cos(a) * 30, sy = hy + Math.sin(a) * 8;
        this.star(sx, sy, 7, Math.sin(a) > 0 ? 1 : 0.55);
      }
    }
  }

  private star(x: number, y: number, r: number, alpha: number) {
    const pts: number[] = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      pts.push(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    this.fx.poly(pts).fill({ color: 0xffe066, alpha }).stroke({ width: 1.5, color: 0x2a2840, alpha });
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

    // Temblor: tras un golpe fuerte, o mientras acumula impulso.
    this.shake = Math.max(0, this.shake - dt);
    const tremble = this.shake * 40 + (this.state === "drag" ? this.charge * 3 : 0);
    const jx = tremble ? (Math.random() - 0.5) * tremble : 0;
    const jy = tremble ? (Math.random() - 0.5) * tremble : 0;

    // Posición en píxeles enteros para que el sprite no se vea borroso.
    this.root.position.set(Math.round(this.x + jx), Math.round(this.y - this.hop - bob + this.root.pivot.y + jy));
    // La velocidad del ratón se apaga si deja de moverse.
    this.pointerVx *= Math.pow(0.02, dt);
    this.pointerVy *= Math.pow(0.02, dt);
    this.pointerSpeed *= Math.pow(0.02, dt);
  }

  private onDown(x: number, y: number) {
    // En la madriguera no se puede agarrar: un clic estando escondido lo hace salir.
    if (this.state === "hidden") { this.setState("burrowOut"); return; }
    if (this.state === "burrowIn" || this.state === "burrowOut") return;
    this.downAt = { x, y };
    this.lastPointer = { x, y, t: performance.now() };
    this.trail = [{ ...this.lastPointer }];
    this.pointerVx = 0;
    this.pointerVy = 0;
    this.pointerSpeed = 0;
    this.charge = 0;
    this.thrown = false;
    this.hardestHit = 0;
    this.tilt = 0;
    this.moved = false;
    this.dragOffset = { x: this.x - x, y: this.y - y };
    this.setState("drag");
    this.sprite.cursor = "grabbing";
  }

  private onMove(x: number, y: number) {
    if (this.state !== "drag") return;
    const now = performance.now();
    this.lastPointer = { x, y, t: now };
    this.trail.push({ x, y, t: now });
    while (this.trail.length > 2 && now - this.trail[0].t > THROW_WINDOW) this.trail.shift();
    // Velocidad del ratón medida sobre los últimos ms (no evento a evento, que da picos).
    const first = this.trail[0];
    const span = Math.max(now - first.t, 16) / 1000;
    this.pointerVx = (x - first.x) / span;
    this.pointerVy = (y - first.y) / span;
    // Rapidez del recorrido (cuenta también el ir y volver al sacudirlo): carga el impulso.
    let path = 0;
    for (let i = 1; i < this.trail.length; i++)
      path += Math.hypot(this.trail[i].x - this.trail[i - 1].x, this.trail[i].y - this.trail[i - 1].y);
    this.pointerSpeed = path / span;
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
    // Velocidad del gesto al soltar: lo que recorrió el ratón en los últimos ms.
    const now = performance.now();
    const first = this.trail[0];
    const span = (now - first.t) / 1000;
    let vx = 0, vy = 0;
    if (span > 0 && now - this.lastPointer.t < 120) { // si se quedó quieto antes de soltar, no hay lanzamiento
      vx = (this.lastPointer.x - first.x) / Math.max(span, 0.016);
      vy = (this.lastPointer.y - first.y) / Math.max(span, 0.016);
    }
    // El impulso acumulado multiplica la fuerza del lanzamiento.
    let speed = Math.hypot(vx, vy);
    if (speed > 1) {
      let boosted = speed * (1 + CHARGE_BOOST * this.charge);
      if (speed > 400) boosted = Math.max(boosted, CHARGE_MIN_THROW * this.charge);
      boosted = Math.min(boosted, MAX_THROW);
      vx *= boosted / speed;
      vy *= boosted / speed;
      speed = boosted;
    }
    this.vx = vx;
    this.vy = vy;
    this.thrown = speed > 300;
    this.charge = 0;
    // Lanzado a ras de suelo: que salga en un arco bajo en vez de quedarse pegado.
    if (this.thrown && this.y >= this.bounds().height - 40 && this.vy > -300)
      this.vy = -Math.max(350, Math.abs(this.vx) * 0.25);
    if (this.thrown) this.squash.kick(0.12 + clamp(speed / MAX_THROW, 0, 1) * 0.2); // se estira al salir disparado
    this.setState("fall");
  }
}
