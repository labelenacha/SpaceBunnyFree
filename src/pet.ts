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

export class Pet {
  readonly view = new Container();
  private sprite!: AnimatedSprite;
  private textures: Record<State, Texture[]> = {} as never;
  private frameW = 0;
  private frameH = 0;

  private state: State = "fall";
  private timer = 0;
  private dir = 1;
  private vy = 0;
  private dragOffset = { x: 0, y: 0 };
  private downAt = { x: 0, y: 0 };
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

    this.sprite = new AnimatedSprite(this.textures.idle);
    this.sprite.anchor.set(0.5, 1); // pies en el suelo, centrado
    this.sprite.scale.set(SCALE);
    this.sprite.eventMode = "static";
    this.sprite.cursor = "grab";
    this.view.addChild(this.sprite);

    // Empieza cayendo desde arriba en un punto al azar.
    const { width } = this.bounds();
    this.sprite.position.set(rand(this.frameW, width - this.frameW), this.frameH);
    this.setState("fall");

    this.sprite.on("pointerdown", (e) => this.onDown(e.global.x, e.global.y));
    window.addEventListener("pointermove", (e) => this.onMove(e.clientX, e.clientY));
    window.addEventListener("pointerup", (e) => this.onUp(e.clientX, e.clientY));
  }

  /** ¿Está el punto (en px de la ventana) sobre el conejo? Usado para el click-through. */
  hitTest(x: number, y: number): boolean {
    if (!this.sprite) return false;
    if (this.state === "drag") return true;
    const { x: px, y: py } = this.sprite.position;
    const halfW = this.frameW * 0.38;
    return x >= px - halfW && x <= px + halfW && y >= py - this.frameH * 0.92 && y <= py;
  }

  private setState(s: State) {
    this.state = s;
    const a = ANIMS[s];
    this.sprite.textures = this.textures[s];
    this.sprite.animationSpeed = a.fps / 60;
    this.sprite.loop = true;
    this.sprite.gotoAndPlay(0);
    switch (s) {
      case "idle": this.timer = rand(2, 5); break;
      case "wave": this.timer = 1.2; break;
      case "walk":
        this.timer = rand(2, 6);
        this.dir = Math.random() < 0.5 ? -1 : 1;
        break;
      case "land": this.timer = 0.8; break;
      case "react": this.timer = 1.6; break;
      case "fall": this.vy = 0; break;
    }
    this.sprite.scale.x = SCALE * this.dir;
  }

  update(dt: number) {
    if (!this.sprite) return;
    const { width, height } = this.bounds();
    const ground = height;
    const minX = this.frameW / 2;
    const maxX = width - this.frameW / 2;
    const p = this.sprite.position;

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
      case "walk":
        p.x += this.dir * WALK_SPEED * dt;
        if (p.x <= minX || p.x >= maxX) {
          // Llegó al borde: se da la vuelta.
          p.x = Math.min(maxX, Math.max(minX, p.x));
          this.dir *= -1;
          this.sprite.scale.x = SCALE * this.dir;
        }
        if ((this.timer -= dt) <= 0) this.setState("idle");
        break;
      case "fall":
        this.vy += GRAVITY * dt;
        p.y += this.vy * dt;
        if (p.y >= ground) {
          p.y = ground;
          // Si cayó desde poco, no se queda tirado.
          this.setState(this.vy > 900 ? "land" : "idle");
        }
        break;
      case "drag":
        break;
    }

    // Por si cambia el tamaño de la ventana.
    if (this.state !== "drag") {
      p.x = Math.min(maxX, Math.max(minX, p.x));
      if (this.state !== "fall" && p.y !== ground) {
        if (p.y < ground) this.setState("fall");
        else p.y = ground;
      }
    }
  }

  private onDown(x: number, y: number) {
    this.downAt = { x, y };
    this.moved = false;
    this.dragOffset = { x: this.sprite.x - x, y: this.sprite.y - y };
    this.setState("drag");
    this.sprite.cursor = "grabbing";
  }

  private onMove(x: number, y: number) {
    if (this.state !== "drag") return;
    if (Math.abs(x - this.downAt.x) > CLICK_SLOP || Math.abs(y - this.downAt.y) > CLICK_SLOP) this.moved = true;
    if (!this.moved) return;
    const { width, height } = this.bounds();
    this.sprite.position.set(
      Math.min(width, Math.max(0, x + this.dragOffset.x)),
      Math.min(height, Math.max(this.frameH, y + this.dragOffset.y)),
    );
  }

  private onUp(_x: number, _y: number) {
    if (this.state !== "drag") return;
    this.sprite.cursor = "grab";
    if (!this.moved) {
      this.setState("react"); // clic: celebra
      return;
    }
    this.setState("fall");
  }
}
