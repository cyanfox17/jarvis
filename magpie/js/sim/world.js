// Everything the simulation needs to know about the place, and the events it sends out.
// The picture, sound and interface listen to those events; the simulation never calls them.
import { V3 } from '../core/math.js';
import { Solids } from '../world/solids.js';

export class World {
  constructor(terrain, scene = null) {
    this.terrain = terrain;
    this.scene = scene;
    this.solids = new Solids();
    this.crafts = [];
    this.guards = [];
    this.tick = [];
    this.wind = new V3();
    this.gust = new V3();
    this.time = 0;
    this.turbulence = 0.3;
    this.listeners = {};
    this.brief = {};
    this.prompt = null;
    // What the flight model asks of the world
    this.env = { ground: (x, z) => this.ground(x, z), wind: this.gust, soft: (x, z) => this.soft?.(x, z) ?? 0 };
  }
  ground(x, z) {
    return this.terrain.surface(x, z);
  }
  bed(x, z) {
    return this.terrain.bed(x, z);
  }
  normal(x, z, out) {
    return this.terrain.normal(x, z, out);
  }
  /** Water too deep to wade? */
  deep(x, z) {
    return this.terrain.bed(x, z) < -0.9;
  }
  on(type, fn) {
    (this.listeners[type] ||= []).push(fn);
    return this;
  }
  /** Listens until the next mission starts. */
  on1(type, fn) {
    (this.brief[type] ||= []).push(fn);
    return this;
  }
  emit(type, data) {
    for (const fn of this.brief[type] || NONE) fn(data);
    for (const fn of this.listeners[type] || NONE) fn(data);
  }
  step(dt) {
    this.time += dt;
    // Gusts: slow sums of sines, so tests are repeatable
    const t = this.time, k = this.turbulence;
    this.gust.copy(this.wind);
    this.gust.x += (Math.sin(t * 0.71) + Math.sin(t * 1.73 + 2)) * k;
    this.gust.z += (Math.sin(t * 0.63 + 1) + Math.sin(t * 1.51 + 4)) * k;
    this.gust.y += Math.sin(t * 1.13 + 3) * k * 1.1 + Math.sin(t * 2.9) * k * 0.5;
    for (const fn of this.tick) fn(t, dt);
    this.solids.age = t;
  }
}
const NONE = [];
