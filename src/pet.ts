import { AnimatedSprite, Assets, Container, Texture } from "pixi.js";

type Manifest = {
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, string[]>;
};

type State = "idle" | "wave" | "walk" | "drag" | "fall" | "land" | "react";

const SCALE = 1;
const WALK_SPEED = 70; // px/s
const GRAVITY = 2200; // px/s²
const CLICK_SLOP = 5; // px que se puede mover el ratón y que siga contando como clic
const CROSSFADE = 0.14; // s de fundido entre una animación y la siguiente
const TURN_TIME = 0.16; // s que tarda en darse la vuelta
const EASE_TIME = 0.45; // s para arrancar / frenar al caminar

// Animación: qué frames usa (nombre_índice) y a cuántos fps.
const ANIMS: Record<State, { frames: string[]; fps: number }> = {
  idle: { frames: ["idle_0", "idle_1"], fps: 2 },
  wave: { frames: ["idle_2"], fps: 1 },
  walk: { frames: ["walk_0", "walk_1", "walk_2", "walk_3"], fps: 8 },
  drag: { frames: ["jump_1", "jump_2"], fps: 4 },
  fall: { frames: ["fall_0"], fps: 1 },
  land: { frames: ["fall_1"], fps: 1 },
  react: { frames: ["celebrate_0", "celebrate_1", "celebrate_2", "celebrate_1"], fps: 5 },
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t); // ease in-out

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

export class Pet {
  readonly view = new Container();
  // Jerarquía: root (posición y balanceo) > body (aplastar/estirar) > facing (mirar izq/der) > sprites
  private root = new Container();
  private body = new Container();
  private facing = new Container();
  private sprite!: AnimatedSprite;
  private ghost!: AnimatedSprite; // frame anterior, para el fundido
  private textures: Record<State, Texture[]> = {} as never;
  private frameW = 0;
  private frameH = 0;

  private state: State = "fall";
  private stateTime = 0;
  private timer = 0;
  private fade = 1;
  private dir = 1;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private hop = 0; // altura extra del saltito al hacer clic
  private hopV = 0;
  private clock = 0;
  private squash = new Spring(1, 1); // 1 = normal, <1 aplastado, >1 estirado
  private sway = new Spring(0, 0, 90, 9); // rotación al arrastrar
  private dragOffset = { x: 0, y: 0 };
  private downAt = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0, t: 0 };
  private pointerVx = 0;
  private moved = false;

  constructor(private bounds: () => { width: number; height: number }) {}

  async load() {
    const manifest: Manifest = await (await fetch("sprites/manifest.json")).json();
    this.frameW = manifest.frameWidth * SCALE;
    this.frameH = manifest.frameHeight * SCALE;
    const byName: Record<string, string> = {};
    for (const [name, files] of Object.entries(manifest.animations))
      files.forEach((f, i) => (byName[`${name}_${i}`] = f));
    await Assets.load(Object.values(byName));
    for (const s of Object.keys(ANIMS) as State[])
      this.textures[s] = ANIMS[s].frames.map((n) => Texture.from(byName[n]));

    this.ghost = new AnimatedSprite(this.textures.idle);
    this.sprite = new AnimatedSprite(this.textures.idle);
    for (const s of [this.ghost, this.sprite]) s.anchor.set(0.5, 1); // pies abajo, centrado
    this.ghost.visible = false;
    this.facing.addChild(this.ghost, this.sprite);
    this.body.addChild(this.facing);
    this.root.addChild(this.body);
    this.root.scale.set(SCALE);
    this.view.addChild(this.root);

    this.sprite.eventMode = "static";
    this.sprite.cursor = "grab";

    // Empieza cayendo desde arriba en un punto al azar.
    const { width } = this.bounds();
    this.x = rand(this.frameW, width - this.frameW);
    this.y = this.frameH;
    this.setState("fall", false);

    this.sprite.on("pointerdown", (e) => this.onDown(e.global.x, e.global.y));
    window.addEventListener("pointermove", (e) => this.onMove(e.clientX, e.clientY));
    window.addEventListener("pointerup", () => this.onUp());
  }

  /** ¿Está el punto (en px de la ventana) sobre el conejo? Usado para el click-through. */
  hitTest(x: number, y: number): boolean {
    if (!this.sprite) return false;
    if (this.state === "drag") return true;
    const py = this.y - this.hop;
    const halfW = this.frameW * 0.38;
    return x >= this.x - halfW && x <= this.x + halfW && y >= py - this.frameH * 0.92 && y <= py;
  }

  private setState(s: State, crossfade = true) {
    const prev = this.state;
    this.state = s;
    this.stateTime = 0;

    // Fundido cruzado: el frame que se veía se desvanece mientras entra el nuevo.
    if (crossfade && prev !== s) {
      this.ghost.textures = [this.sprite.texture];
      this.ghost.visible = true;
      this.fade = 0;
    }

    const a = ANIMS[s];
    this.sprite.textures = this.textures[s];
    this.sprite.animationSpeed = a.fps / 60;
    this.sprite.loop = true;
    this.sprite.gotoAndPlay(0);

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
      case "drag": this.squash.kick(0.15); break; // se estira al levantarlo
      case "fall": this.vy = 0; break;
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

    switch (this.state) {
      case "idle":
        if ((this.timer -= dt) <= 0) {
          const r = Math.random();
          this.setState(r < 0.6 ? "walk" : r < 0.8 ? "wave" : "idle");
        }
        break;
      case "wave":
      case "land":
      case "react":
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
      case "walk": {
        // Acelera al empezar y frena al terminar, en vez de arrancar en seco.
        const ease = smooth(clamp(this.stateTime / EASE_TIME, 0, 1)) * smooth(clamp(this.timer / EASE_TIME, 0, 1));
        this.x += this.dir * WALK_SPEED * ease * dt;
        if (this.x <= minX || this.x >= maxX) {
          this.x = clamp(this.x, minX, maxX);
          this.dir *= -1; // llegó al borde: se da la vuelta
        }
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
        if (this.y >= ground) {
          this.y = ground;
          const impact = this.vy;
          this.vx = 0;
          // Se aplasta al tocar el suelo, más cuanto más rápido cae.
          this.squash.kick(-clamp(impact / 4000, 0.08, 0.3));
          this.setState(impact > 900 ? "land" : "idle");
        }
        break;
      case "drag":
        break;
    }

    // Por si cambia el tamaño de la ventana.
    if (this.state !== "drag") {
      this.x = clamp(this.x, minX, maxX);
      if (this.state !== "fall" && this.y !== ground) {
        if (this.y < ground) this.setState("fall");
        else this.y = ground;
      }
    }

    this.animate(dt);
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
    const breathe = this.state === "idle" ? Math.sin(this.clock * 2.4) * 0.012 : 0;
    const sy = this.squash.x + breathe;
    this.body.scale.set(1 / Math.sqrt(Math.max(sy, 0.3)), sy);

    // Balanceo como péndulo al arrastrar, según la velocidad del ratón.
    this.sway.rest = this.state === "drag" ? clamp(-this.pointerVx * 0.0006, -0.45, 0.45) : 0;
    this.sway.step(dt);
    this.root.rotation = this.sway.x;
    // Al arrastrar, gira alrededor de la cabeza (donde lo agarras) en vez de los pies.
    const pivotY = this.state === "drag" ? -this.frameH * 0.75 : 0;
    this.root.pivot.y += (pivotY - this.root.pivot.y) * Math.min(1, dt * 12);

    // Pequeño rebote al caminar.
    const bob = this.state === "walk" ? Math.abs(Math.sin(this.clock * Math.PI * 4)) * 1.5 : 0;

    // Posición en píxeles enteros para que el sprite no se vea borroso.
    this.root.position.set(Math.round(this.x), Math.round(this.y - this.hop - bob + this.root.pivot.y));
    this.pointerVx *= Math.pow(0.02, dt); // la velocidad del ratón se apaga si deja de moverse
  }

  private onDown(x: number, y: number) {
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
