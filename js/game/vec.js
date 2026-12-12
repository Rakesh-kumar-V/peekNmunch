// A small mutable 2-D vector, standing in for pygame.Vector2.

export class V2 {
  constructor(x = 0, y = 0) {
    if (typeof x === "object" && x !== null) { this.x = x.x; this.y = x.y; }
    else { this.x = x; this.y = y; }
  }
  copy() { return new V2(this.x, this.y); }
  update(x, y) {
    if (typeof x === "object") { this.x = x.x; this.y = x.y; } else { this.x = x; this.y = y; }
    return this;
  }
  add(o) { return new V2(this.x + o.x, this.y + o.y); }
  sub(o) { return new V2(this.x - o.x, this.y - o.y); }
  mul(k) { return new V2(this.x * k, this.y * k); }
  addIp(o) { this.x += o.x; this.y += o.y; return this; }
  length() { return Math.hypot(this.x, this.y); }
  lengthSquared() { return this.x * this.x + this.y * this.y; }
  distanceTo(o) { return Math.hypot(this.x - o.x, this.y - o.y); }
}
