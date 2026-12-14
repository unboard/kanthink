/**
 * The flock on the way in: thousands of pixels flying together, pouring from one loose
 * shape into another the way starlings do. Where each one goes is worked out on the
 * graphics card from a few numbers, so an old laptop only has to say what time it is.
 *
 * Every pixel has a place along the body (`u`) and around it (`g`). A form turns those
 * into a point in the air, and the next form takes over pixel by pixel, so one thing is
 * still leaving as the other arrives.
 */

const FORMS = 7

const VERT = `precision highp float;
attribute vec4 g;attribute vec2 a;
uniform float t,now,next,turn,pulse,churn,gone,dpr,tint;
uniform vec2 res,mid,ext;uniform vec3 hand;uniform vec3 pal[5];uniform vec3 was[5];uniform vec3 sky;
varying vec3 v;
mat2 rot(float r){float c=cos(r),s=sin(r);return mat2(c,-s,s,c);}
vec3 form(float k,float u,vec3 q,float T){
  vec3 p;
  if(k<.5){
    float h=T*.55-u*1.9;
    p=vec3(sin(h)*.86,sin(h*1.7+1.)*.26,cos(h)*.55);
    return p+q*.31*sin(3.1416*pow(u,.42));
  }
  if(k<1.5){
    float x=u*2.-1.,r=x*2.3+T*.5;
    p=vec3(x*1.04,sin(x*2.5+T*.6)*.2,cos(x*2.+T*.45)*.35);
    return p+vec3(0.,cos(r),sin(r))*q.x*.4*(1.-.55*x*x)+vec3(q.z*.04,q.y*.035,0.);
  }
  if(k<2.5){
    float x=u*2.-1.;
    p=vec3(x*.92,q.yz*(.035+.46*pow(abs(x),1.25)*(1.25-abs(x)*.6)));
    p.yz*=rot(x*2.4+T*.7);
    p.xy*=rot(.25+sin(T*.31)*.35);
    return p;
  }
  if(k<3.5){
    float r=.06+.98*pow(u,.75),h=u*8.5-T*.75;
    p=vec3(cos(h)*r,sin(h)*r*.42,sin(h)*r*.7)+q*.1*(.35+u);
    p.xy*=rot(-.16);
    return p;
  }
  if(k<4.5){
    float h=(u-.5)*2.7,f=abs(u-.5)*2.;
    p=vec3(sin(h)*1.06,.36-cos(h)*.46-sin(T*1.5-f*1.7)*.17*f*f,-f*.35);
    return p+q*vec3(.2,.21,.26)*cos((u-.5)*2.95);
  }
  if(k<5.5){
    float x=(u*2.-1.)*1.08,z=q.x;
    p=vec3(x,sin(x*3.1+T)*.17+sin(z*3.4-T*.8+x)*.09+q.y*.03,z*.72);
    p.yz*=rot(.62+sin(T*.23)*.16);
    return p*vec3(1.,1.,.8);
  }
  float h=u*6.2832+T*.32;
  p=vec3(sin(h),sin(h*2.)*.33,cos(h)*.5);
  return p+q*.125*(1.+.65*sin(h*3.+T*.9));
}
void main(){
  float u=a.x,s=a.y,T=t;
  vec3 q=g.xyz;
  float m=clamp(turn*1.75-.75*fract(s*7.3+u*.6),0.,1.);m=m*m*(3.-2.*m);
  vec3 p=mix(form(now,u,q,T),form(next,u,q,T),m)+q*sin(m*3.1416)*.16;
  if(churn>.001)p=mix(p,form(3.,u,q,T*3.4),churn);
  p+=.026*vec3(sin(p.y*7.+T*1.6+s*5.),sin(p.x*6.-T*1.3+s*4.),sin(p.x*5.+T));
  p*=1.+pulse*(.12+.5*fract(s*19.1));
  p.xz*=rot(sin(T*.19)*.45+hand.z*(hand.x-mid.x)/res.x*.7);
  float near=1./(1.-p.z*.3);
  vec2 xy=mid+p.xy*ext*near;
  vec2 d=xy-hand.xy;
  xy+=normalize(d+.001)*exp(-dot(d,d)/9800.)*62.*hand.z;
  xy+=(xy-mid)*gone*2.6+(vec2(fract(s*31.7),fract(s*53.3))-.5)*gone*1500.;
  float band=.5+.5*sin(u*15.-T*1.4+p.x*2.4);
  float big=fract(s*13.7);
  gl_PointSize=max(0.,(1.5+2.5*big*big*big+band*1.1)*near*dpr*(1.-gone));
  gl_Position=vec4(xy.x/res.x*2.-1.,1.-xy.y/res.y*2.,0.,1.);
  // Colors run along it in streams that bleed into each other, with the odd stray.
  float pick=fract(u*1.35+T*.012+(fract(s*5.31)-.5)*(fract(s*41.)<.12?1.6:.34));
  int i=pick<.36?0:pick<.6?1:pick<.78?2:pick<.91?3:4;
  vec3 to=pal[4],from=was[4];
  if(i==0){to=pal[0];from=was[0];}else if(i==1){to=pal[1];from=was[1];}else if(i==2){to=pal[2];from=was[2];}else if(i==3){to=pal[3];from=was[3];}
  v=mix(mix(from,to,clamp(tint*2.-u,0.,1.)),sky,clamp(.2-p.z*.62-band*.12,0.,.66));
}`
const FRAG = `precision mediump float;varying vec3 v;void main(){gl_FragColor=vec4(v,1.);}`

const UNIFORMS = ['t', 'now', 'next', 'turn', 'pulse', 'churn', 'gone', 'dpr', 'tint', 'res', 'mid', 'ext', 'hand', 'pal', 'was', 'sky'] as const
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const light = (c: number[]) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11
/** When there's no brand to take them from. */
const PLAIN = ['#1c3a5e', '#e5533d', '#2f7f86', '#f0a93b', '#182023']
/** How long it stays one thing, and how long it takes to become the next. */
const HOLD = 7.5
const TURN = 3.6

export class Flock {
  private gl: WebGLRenderingContext
  private at = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
  private n: number
  private W = 1
  private H = 1
  private t = 20 + Math.random() * 40
  private last = 0
  private raf = 0
  private from = 4
  private to = 0
  private turning = 0
  private pal: number[]
  private was: number[]
  private tint = 1
  private hand = { x: 0, y: 0, on: 0, want: 0 }
  private pulse = 0
  private spin = 0
  private spinTo = 0
  private gone = 0
  private leaving = false

  constructor(
    private canvas: HTMLCanvasElement,
    private still: boolean,
  ) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, powerPreference: 'low-power' })
    if (!gl) throw new Error('No WebGL')
    this.gl = gl
    const n = (this.n = window.innerWidth < 760 ? 11000 : 21000)
    this.pal = this.was = this.five(PLAIN)
    this.from = (Math.random() * FORMS) | 0
    this.to = (this.from + 1 + ((Math.random() * (FORMS - 1)) | 0)) % FORMS
    const around = new Float32Array(n * 4)
    const along = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283
      const z = 2 * Math.random() - 1
      // Thick in the middle, thin at the edge, with a few always on their way back.
      const r = Math.pow(Math.random(), 0.6) * (Math.random() < 0.05 ? 1.25 + Math.random() * 0.8 : 1)
      const s = Math.sqrt(1 - z * z)
      around.set([r * s * Math.cos(a), r * s * Math.sin(a), r * z, 0], i * 4)
      along.set([Math.random(), Math.random()], i * 2)
    }
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.bindAttribLocation(prog, 0, 'g')
    gl.bindAttribLocation(prog, 1, 'a')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'The flock didn’t load')
    gl.useProgram(prog)
    for (const u of UNIFORMS) this.at[u] = gl.getUniformLocation(prog, u)
    const buf = (loc: number, size: number, data: Float32Array) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0)
    }
    buf(0, 4, around)
    buf(1, 2, along)
    gl.uniform3fv(this.at.sky, rgb('#dfe7ea'))
  }

  /** The canvas's size, and the part of it the flock should keep to. */
  fit(W: number, H: number, area: { x: number; y: number; w: number; h: number }) {
    const gl = this.gl
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    this.W = W
    this.H = H
    const [w, h] = [Math.round(W * dpr), Math.round(H * dpr)]
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.uniform1f(this.at.dpr, dpr)
    gl.uniform2f(this.at.res, W, H)
    gl.uniform2f(this.at.mid, area.x + area.w / 2, area.y + area.h / 2)
    const wide = Math.min(area.w * 0.4, area.h * 1.5, 640)
    gl.uniform2f(this.at.ext, wide, Math.min(area.h * 0.78, wide * 1.05))
    if (this.still) this.draw()
    else if (!this.raf) this.raf = requestAnimationFrame(this.tick)
  }

  /** Five colors that show against the sky, from however many there are. */
  private five(hexes: string[]): number[] {
    const seen = hexes.filter((h) => /^#[0-9a-f]{6}$/i.test(h)).map(rgb).filter((c) => light(c) < 0.8)
    const all = seen.length ? seen : PLAIN.map(rgb)
    return Array.from({ length: 5 }, (_, i) => all[i % all.length]).flat()
  }
  /** Change feathers: a brand's colors, a picture's, or with nothing, its own. */
  colors(hexes: string[] | null) {
    this.was = this.pal
    this.pal = this.five(hexes?.length ? hexes : PLAIN)
    this.tint = this.still ? 1 : 0
    if (this.still) this.draw()
  }
  /** What it's wearing, for whatever flies next. */
  get feathers(): string[] {
    return Array.from({ length: 5 }, (_, i) => '#' + this.pal.slice(i * 3, i * 3 + 3).map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join(''))
  }
  /** A start, as when a key is pressed. */
  nudge(force = 1) {
    if (!this.still) this.pulse = Math.min(0.55, this.pulse + 0.07 * force)
  }
  /** Where a finger or the mouse is. They part around it. */
  touch(p: { x: number; y: number } | null) {
    if (p) {
      if (this.hand.on < 0.02) Object.assign(this.hand, p)
      this.aim = p
    }
    this.hand.want = p ? 1 : 0
  }
  private aim = { x: 0, y: 0 }
  /** Round and round while something's on its way. */
  churn(on: boolean) {
    this.spinTo = on ? 1 : 0
  }
  /** Off over the whole screen, as the making starts. */
  leave() {
    this.leaving = true
  }
  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    // Only once the canvas has left the page: coming straight back uses the same one.
    setTimeout(() => !this.canvas.isConnected && this.gl.getExtension('WEBGL_lose_context')?.loseContext(), 500)
  }

  private tick = (at: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const dt = Math.min(0.04, this.last ? (at - this.last) / 1000 : 0.016)
    this.last = at
    this.t += dt
    this.turning += dt
    if (this.turning > HOLD + TURN) {
      this.turning = 0
      this.from = this.to
      this.to = (this.to + 1 + ((Math.random() * (FORMS - 1)) | 0)) % FORMS
    }
    const ease = (k: number) => Math.min(1, dt * k)
    const h = this.hand
    h.on += (h.want - h.on) * ease(4)
    h.x += (this.aim.x - h.x) * ease(9)
    h.y += (this.aim.y - h.y) * ease(9)
    this.pulse *= Math.exp(-dt * 2.6)
    this.spin += (this.spinTo - this.spin) * ease(1.8)
    this.tint = Math.min(1, this.tint + dt * 0.7)
    if (this.leaving) this.gone = Math.min(1, this.gone + dt * 1.7)
    this.draw()
  }

  private draw() {
    const { gl, at } = this
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    // Kept short, so old phones' numbers stay fine enough to move smoothly.
    gl.uniform1f(at.t, this.t)
    gl.uniform1f(at.now, this.from)
    gl.uniform1f(at.next, this.to)
    gl.uniform1f(at.turn, this.still ? 0 : Math.max(0, Math.min(1, (this.turning - HOLD) / TURN)))
    gl.uniform1f(at.pulse, this.pulse)
    gl.uniform1f(at.churn, this.spin)
    gl.uniform1f(at.gone, this.gone ** 1.6)
    gl.uniform1f(at.tint, this.tint)
    gl.uniform3f(at.hand, this.hand.x, this.hand.y, this.hand.on)
    gl.uniform3fv(at.pal, this.pal)
    gl.uniform3fv(at.was, this.was)
    gl.drawArrays(gl.POINTS, 0, this.n)
  }
}
