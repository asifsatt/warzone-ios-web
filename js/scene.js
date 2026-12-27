// The game in HD: the map, the sprites and the rest as src/scene.cpp tells
// them apart, each drawn at 4 times the size, and moved a little for every
// picture the screen shows between two of the game's own (it makes 10 a second).
//
// The map's ground is made anew from what the game's colours stand for: sand
// with grain and ripples, moving water, leaves, tarmac, and light from the top
// left on what stands up. No pictures are shipped: it is all worked out from the
// player's own file, here.
const Scene = (() => {
  const W = 224, H = 200, MARGIN = 16, BH = H + 2 * MARGIN, SW = 256, SH = 128, MAX = 96;
  const HEAD = 8, SPRITE = 8;                    // src/scene.h, in 32-bit numbers

  const FULL = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;
  const START = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 color;
`;
  // Colour numbers to colours; 255 is see-through.
  const COLOUR = START + `
uniform sampler2D image; uniform vec3 palette[16];
void main() {
  int c = int(texelFetch(image, ivec2(gl_FragCoord.xy), 0).r * 255.0 + 0.5);
  color = c > 15 ? vec4(0.0) : vec4(palette[c], 1.0);
}`;
  // The map's colours with the speckle of its sand and water evened out.
  const CLEAN = START + `
uniform sampler2D image; uniform vec3 palette[16];
int at(ivec2 p) { return int(texelFetch(image, clamp(p, ivec2(0), textureSize(image, 0) - 1), 0).r * 255.0 + 0.5); }
int kind(int c) { return c >= 6 && c <= 8 ? 1 : c == 4 || c == 5 ? 2 : c == 9 || c == 10 ? 3 : c == 3 ? 4 : 0; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int c = at(p), k = kind(c);
  if (k != 1 && k != 2) { color = vec4(palette[c & 15], 1.0); return; }
  vec3 sum = vec3(0.0); float n = 0.0;
  for (int y = -2; y <= 2; ++y) for (int x = -2; x <= 2; ++x) {
    int o = at(p + ivec2(x, y));
    if (kind(o) != k) continue;
    float w = 1.0 / (1.0 + float(x * x + y * y) * 0.35);
    sum += palette[o] * w; n += w;
  }
  color = vec4(sum / n, 1.0);
}`;
  // How much each pixel is sand, water, leaves or road (rgba), by its surroundings:
  // the same blue is a roof's too.
  const KINDS = START + `
uniform sampler2D image;
int at(ivec2 p) { return int(texelFetch(image, clamp(p, ivec2(0), textureSize(image, 0) - 1), 0).r * 255.0 + 0.5); }
int kind(int c) { return c >= 6 && c <= 8 ? 1 : c == 4 || c == 5 ? 2 : c == 9 || c == 10 ? 3 : c == 3 ? 4 : 0; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 near = vec4(0.0);
  for (int y = -3; y <= 3; ++y) for (int x = -3; x <= 3; ++x) {
    int k = kind(at(p + ivec2(x, y)));
    if (k > 0) near[k - 1] += 1.0 / 49.0;
  }
  int c = at(p), k = kind(c);
  float leaves = k == 3 || (c == 0 && near.b > 0.35) ? smoothstep(0.2, 0.4, near.b) : 0.0;
  color = vec4(k == 1 ? 1.0 : 0.0, k == 2 ? smoothstep(0.35, 0.6, near.g) : 0.0, leaves, k == 4 ? smoothstep(0.3, 0.6, near.a) : 0.0);
}`;
  // screen.js's xBR, minding see-through pixels too: twice the size.
  const SMOOTH = START + `
uniform sampler2D image;
ivec4 at(ivec2 p) { return ivec4(texelFetch(image, clamp(p, ivec2(0), textureSize(image, 0) - 1), 0) * 255.0 + 0.5); }
vec4 yuv(ivec4 i) { vec4 c = vec4(i); return vec4(dot(c.rgb, vec3(.299, .587, .114)), dot(c.rgb, vec3(-.169, -.331, .5)), dot(c.rgb, vec3(.5, -.419, -.081)), c.a); }
float diff(vec4 a, vec4 b) { vec4 d = abs(a - b); return d.x + d.y + d.z + d.w; }
void blend(inout ivec4 to, ivec4 with, int part) { to = (to * (256 - part) + with * part) >> 8; }
void corner(ivec2 p, ivec2 r, ivec2 d, int part, inout ivec4 to) {
  if (part == 0) return;
  ivec4 e = at(p), f = at(p + r), h = at(p + d);
  if (e == h || e == f) return;
  ivec4 c = at(p + r - d), g = at(p + d - r), b = at(p - d), l = at(p - r);
  vec4 E = yuv(e), F = yuv(f), Q = yuv(h), C = yuv(c), G = yuv(g), B = yuv(b), L = yuv(l), I = yuv(at(p + r + d));
  float ec = diff(E, C), eg = diff(E, G), ei = diff(E, I), lh = diff(L, Q), bf = diff(B, F);
  float hi5 = diff(Q, yuv(at(p + r + 2 * d))), fi4 = diff(F, yuv(at(p + 2 * r + d)));
  float across = ec + eg + diff(yuv(at(p + 2 * d)), I) + diff(I, yuv(at(p + 2 * r))) + 4.0 * diff(Q, F);
  float along = lh + hi5 + fi4 + bf + 4.0 * ei;
  if (across > along) return;
  ivec4 with = diff(E, F) <= diff(E, Q) ? f : h;
  if (across < along && ((bf >= 32.0 && lh >= 32.0) || (ei < 32.0 && fi4 >= 32.0 && hi5 >= 32.0) || eg < 32.0 || ec < 32.0)) {
    float flatter = diff(F, G), steeper = diff(Q, C);
    bool left = flatter * 2.0 <= steeper && e != g && l != g;
    bool up = flatter >= steeper * 2.0 && e != c && b != c;
    if (part == 2) { if (left) blend(to, with, 64); }
    else if (part == 1) { if (up) blend(to, with, 64); }
    else blend(to, with, left && up ? 224 : left || up ? 192 : 128);
  } else if (part == 3) blend(to, with, 128);
}
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy), p = o / 2;
  ivec4 to = at(p);
  if (!(to == at(p - ivec2(1, 0)) && to == at(p + ivec2(1, 0))) && !(to == at(p - ivec2(0, 1)) && to == at(p + ivec2(0, 1)))) {
    int s = (o.x & 1) + 2 * (o.y & 1);
    corner(p, ivec2(1, 0), ivec2(0, 1), s, to);
    corner(p, ivec2(0, -1), ivec2(1, 0), ivec4(1, 3, 0, 2)[s], to);
    corner(p, ivec2(-1, 0), ivec2(0, -1), 3 - s, to);
    corner(p, ivec2(0, 1), ivec2(-1, 0), ivec4(2, 0, 3, 1)[s], to);
  }
  color = vec4(to) / 255.0;
}`;
  const NOISE = `
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloud(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.3 + noise(p * 4.3 + 3.1) * 0.15; }
`;
  // The ground on the screen.
  const GROUND = START + NOISE + `
uniform sampler2D image, kinds;
uniform vec2 screen;       // the canvas, in pixels
uniform float unit;        // canvas pixels to one of the game's
uniform float top, row;    // the texture's row at the top of the screen, and the map's row there
uniform float time;
const vec2 SIZE = vec2(${W}.0, ${BH}.0);
vec3 pic(vec2 p) { return texture(image, p / SIZE).rgb; }
vec4 what(vec2 p) { return texture(kinds, p / SIZE); }
float light(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
void main() {
  vec2 s = vec2(gl_FragCoord.x, screen.y - gl_FragCoord.y) / unit;    // game pixels, from the top left
  vec2 p = s + vec2(0.0, top), w = vec2(s.x, mod(s.y + row, 4096.0));    // in the texture; on the map
  vec3 c = pic(p);
  vec4 k = smoothstep(0.3, 0.7, what(p));
  float solid = 1.0 - clamp(k.r + k.g + k.a, 0.0, 1.0);

  // Light from the top left on edges.
  float slope = light(pic(p + vec2(-0.55))) - light(pic(p + vec2(0.55)));

  // Sand: broad tone, wind ripples, grain and the odd pebble.
  float wind = cloud(w * 0.045), ripple = sin((w.y + 0.35 * w.x + 7.0 * noise(w * 0.06)) * 1.15 + 5.0 * wind);
  vec3 sand = c * vec3(1.03, 0.99, 0.93) * (0.88 + 0.22 * wind + 0.03 * ripple * smoothstep(0.35, 0.75, wind) + 0.09 * (noise(w * 3.7) - 0.5));
  // From pale gold to rust, over many screens.
  sand *= mix(vec3(1.06, 1.02, 0.90), vec3(1.02, 0.86, 0.76), smoothstep(0.25, 0.8, cloud(w * 0.011 + 3.0)));
  sand = mix(sand, vec3(0.93, 0.83, 0.62), 0.22 * smoothstep(0.55, 0.85, cloud(w * 0.021 + 11.0)));
  float stone = step(0.988, hash(floor(w * 0.75)));
  vec2 f = fract(w * 0.75) - 0.5;
  sand *= 1.0 - stone * 0.3 * smoothstep(0.32, 0.12, length(f - vec2(0.08))) + stone * 0.25 * smoothstep(0.26, 0.1, length(f + vec2(0.05)));
  // Shade cast by what stands up: leaves and walls, down and to the right.
  float shade = 0.0;
  for (int i = 1; i <= 4; ++i) {
    vec4 q = what(p - vec2(0.8, 0.9) * float(i));
    shade += (q.b + 0.55 * clamp(1.0 - q.r - q.g - q.b - q.a, 0.0, 1.0)) * 0.25;
  }

  // Water: slow swell, crossing waves with glints, lighter by the shore.
  float shore = 0.0;
  for (int i = 0; i < 8; ++i) { float a = float(i) * 0.7854; shore += 1.0 - what(p + 5.0 * vec2(cos(a), sin(a))).g; }
  shore /= 8.0;
  vec2 d = w * 0.16;
  float a = noise(d * vec2(1.0, 2.2) + vec2(time * 0.35, time * 0.22)), b = noise(d * vec2(1.7, 3.1) - vec2(time * 0.28, -time * 0.31) + 9.0);
  float wave = 1.0 - abs(a + b - 1.0) * 2.0;
  vec3 water = mix(vec3(0.01, 0.14, 0.40), vec3(0.02, 0.40, 0.62), 0.55 * cloud(w * 0.03 + time * 0.03) + 0.3 * a);
  water = mix(water, vec3(0.10, 0.60, 0.70), smoothstep(0.1, 0.6, shore) * 0.65);
  water += vec3(0.35, 0.5, 0.55) * pow(clamp(wave, 0.0, 1.0), 5.0) * 0.28;
  water += vec3(0.9, 0.95, 0.8) * smoothstep(0.80, 0.97, noise(w * 1.1 + vec2(time * 0.9, -time * 0.6))) * smoothstep(0.6, 0.95, wave) * 0.6;
  float foam = smoothstep(0.32, 0.62, shore + 0.16 * sin(time * 1.4 + w.x * 0.25 + 4.0 * noise(w * 0.2)) * noise(w * 0.7 + time * 0.4));
  water = mix(water, vec3(0.86, 0.95, 0.97), foam * 0.55 * noise(w * 1.6 - time * 0.3));

  // Leaves: clumps lit from above.
  float leaf = cloud(w * 1.15), over = cloud(w * 1.15 + vec2(0.45));
  vec3 leaves = mix(vec3(0.02, 0.14, 0.07), mix(vec3(0.20, 0.50, 0.13), vec3(0.50, 0.56, 0.14), smoothstep(0.35, 0.75, cloud(w * 0.05 + 5.0))), clamp(light(c) * 1.5 + (leaf - 0.5) * 0.9 + (leaf - over) * 1.6, 0.0, 1.0));

  // Tarmac: grain, and worn a little.
  vec3 road = c * vec3(0.93, 0.96, 1.02) * (0.86 + 0.24 * noise(w * 4.5) + 0.22 * (cloud(w * 0.12) - 0.4));

  // The rest (walls, roofs, rocks): their own colours, with relief.
  // Greys take a little of the evening: warm where lit, blue in the shade.
  float grey = 1.0 - smoothstep(0.03, 0.18, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))), l = light(c);
  vec3 other = c * (0.96 + 0.1 * noise(w * 2.5)) * mix(vec3(1.0), mix(vec3(0.80, 0.92, 1.18), vec3(1.10, 1.02, 0.90), smoothstep(0.2, 0.75, l + slope + 0.35 * (cloud(w * 0.09) - 0.5))), grey);

  vec3 to = other * solid + sand * k.r * (1.0 - 0.42 * shade) + road * k.a * (1.0 - 0.3 * shade) + water * k.g;
  to /= max(solid + k.r + k.a + k.g, 0.001);
  to = mix(to, leaves, k.b);
  to += slope * mix(0.22, 0.05, clamp(k.r + k.g + k.a, 0.0, 1.0)) * (1.0 - k.g);
  color = vec4(clamp(to, 0.0, 1.0), 1.0);
}`;
  // A rectangle of the screen (game pixels) from one of a texture.
  const QUAD = `#version 300 es
uniform vec4 place, part; uniform vec2 size, area; uniform float turn;
out vec2 uv, box;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  box = q * 2.0 - 1.0;
  uv = (part.xy + part.zw * q) / size;
  vec2 p = (place.xy + place.zw * q) / area * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
  // kind 0: as it is; 1: its shadow; 2: a glow; 3: a sprite, lit; 4: the panel.
  const PIECE = START + `
uniform sampler2D image; uniform int kind; uniform vec2 size; uniform vec4 tint, part;
in vec2 uv, box;
// Linear filtering must not reach the next sprite in the sheet.
vec4 pick(vec2 p) { vec2 t = p * size; return any(lessThan(t, part.xy)) || any(greaterThan(t, part.xy + part.zw)) ? vec4(0.0) : texture(image, p); }
void main() {
  if (kind == 2) { float d = max(0.0, 1.0 - length(box)); color = vec4(tint.rgb * d * d * tint.a, 0.0); return; }
  if (kind == 1) {
    float a = 0.0;
    for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) a += pick(uv + vec2(x, y) * 0.7 / size).a;
    color = vec4(0.0, 0.0, 0.0, a / 9.0 * tint.a);
    return;
  }
  vec4 c = pick(uv);
  if (kind == 3) {
    float slope = dot(pick(uv - 0.45 / size).rgb - pick(uv + 0.45 / size).rgb, vec3(.33));
    // Rounded: lighter towards the light, cooler away from it.
    float side = clamp(0.5 - 0.35 * (box.x + box.y), 0.0, 1.0);
    c.rgb *= mix(vec3(0.70, 0.77, 0.94), vec3(1.10, 1.06, 0.98), side);
    c.rgb = clamp(c.rgb + slope * 0.4 * c.a, 0.0, c.a);
  }
  if (kind == 4) {                       // the panel: enamel, metal and lamps
    float slope = dot(pick(uv - 0.5 / size).rgb - pick(uv + 0.5 / size).rgb, vec3(.33)), down = uv.y;
    vec3 k = c.rgb;
    float high = max(k.r, max(k.g, k.b)), low = min(k.r, min(k.g, k.b));
    float grey = 1.0 - smoothstep(0.03, 0.2, high - low), blue = smoothstep(0.15, 0.5, k.b - max(k.r, k.g));
    float red = smoothstep(0.3, 0.7, k.r - max(k.g, k.b));
    k = mix(k, mix(vec3(0.05, 0.22, 0.62), vec3(0.02, 0.05, 0.24), down) * (0.4 + 0.95 * high), blue * 0.85);
    k = mix(k, k * mix(vec3(1.12, 1.06, 0.96), vec3(0.78, 0.86, 1.04), 0.5 - 0.5 * cos(down * 9.0)), grey * step(0.05, high));
    k = mix(k, k * vec3(1.0, 0.75, 0.5) + vec3(0.12, 0.10, 0.0), red);
    c.rgb = clamp(k + slope * 0.35 * (1.0 - red), 0.0, c.a);
  }
  color = c;
}`;

  // On screen.js's context. draw() returns false when it can't be done (no such shaders).
  function create(gl) {
    let programs, textures, quad, uploaded = -1, painted = "";
    function program(vertex, fragment) {
      const p = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`HD graphics: ${gl.getProgramInfoLog(p) || "no program"}`);
      const at = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; ++i) {
        const name = gl.getActiveUniform(p, i).name;
        at[name.replace("[0]", "")] = gl.getUniformLocation(p, name);
      }
      return { p, at };
    }
    function texture(w, h, numbers, linear) {
      const t = gl.createTexture(), frame = numbers ? null : gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t);
      const f = linear ? gl.LINEAR : gl.NEAREST;
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.texStorage2D(gl.TEXTURE_2D, 1, numbers ? gl.R8 : gl.RGBA8, w, h);
      if (frame) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      }
      return { t, w, h, frame };
    }
    function setUp() {
      programs = { colour: program(FULL, COLOUR), clean: program(FULL, CLEAN), kinds: program(FULL, KINDS), smooth: program(FULL, SMOOTH), ground: program(FULL, GROUND), piece: program(QUAD, PIECE) };
      const set = (w, h) => ({ numbers: texture(w, h, true), one: texture(w, h), two: texture(2 * w, 2 * h), four: texture(4 * w, 4 * h, false, true) });
      textures = { back: set(W, BH), sheet: set(SW, SH), over: set(320, 200), kinds: texture(W, BH, false, true) };
      quad = gl.createVertexArray();
      uploaded = -1;
      painted = "";
    }
    const use = (p) => { gl.useProgram(p.p); return p.at; };
    const bind = (t, unit = 0) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.t); };
    const fill = (to) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame); gl.viewport(0, 0, to.w, to.h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    function load(set, bytes) {
      bind(set.numbers);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, set.numbers.w, set.numbers.h, gl.RED, gl.UNSIGNED_BYTE, bytes);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    function grow(set, first, palette) {
      const at = use(first);
      gl.uniform3fv(at.palette, palette);
      bind(set.numbers);
      fill(set.one);
      use(programs.smooth);
      bind(set.one);
      fill(set.two);
      bind(set.two);
      fill(set.four);
    }

    // scene: {ints, back, sheet, over, colours} (views of the core's memory);
    // part: how far from the last update to this one, 0 to 1.
    function draw(scene, part, time, width, height) {
      const { ints, colours } = scene, unit = width / 320;
      if (!programs || !gl.isProgram(programs.piece.p)) setUp();
      gl.bindVertexArray(quad);
      gl.disable(gl.BLEND);
      const count = Math.min(ints[6], MAX), palette = new Float32Array(48), key = colours.join();
      colours.forEach((c, i) => palette.set([(c >> 8) / 15, (c >> 4 & 15) / 15, (c & 15) / 15], 3 * i));
      if (ints[0] !== uploaded || key !== painted) {
        if (ints[0] !== uploaded) { load(textures.back, scene.back); load(textures.sheet, scene.sheet); load(textures.over, scene.over); }
        uploaded = ints[0];
        painted = key;
        grow(textures.back, programs.clean, palette);
        grow(textures.sheet, programs.colour, palette);
        grow(textures.over, programs.colour, palette);
        use(programs.kinds);
        bind(textures.back.numbers);
        fill(textures.kinds);
      }
      const lerp = (from, to) => from + (to - from) * part;
      const top = lerp(ints[4], ints[3]);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, Math.round(W * unit), height);
      let at = use(programs.ground);
      bind(textures.back.four, 0);
      bind(textures.kinds, 1);
      gl.uniform1i(at.image, 0);
      gl.uniform1i(at.kinds, 1);
      gl.uniform2f(at.screen, width, height);
      gl.uniform1f(at.unit, unit);
      gl.uniform1f(at.top, top - ints[5]);
      gl.uniform1f(at.row, top);
      gl.uniform1f(at.time, time % 3600);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      at = use(programs.piece);
      gl.uniform1i(at.image, 0);
      gl.uniform2f(at.area, 320, height / unit);
      const piece = (kind, from, place, tint, w, h) => {
        gl.uniform1i(at.kind, kind);
        gl.uniform2f(at.size, w, h);
        gl.uniform4fv(at.part, from);
        gl.uniform4fv(at.place, place);
        gl.uniform4fv(at.tint, tint);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      const list = [];
      for (let i = 0; i < count; ++i) {
        const [sx, sy, w, h, x, y, fx, fy] = ints.subarray(HEAD + i * SPRITE, HEAD + (i + 1) * SPRITE);
        list.push({ from: [sx, sy, w, h], x: lerp(fx, x), y: lerp(fy, y), w, h, small: scene.small(sx, sy, w, h) });
      }
      bind(textures.sheet.four, 0);
      for (const s of list) if (!s.small) piece(1, s.from, [s.x + 2.5, s.y + 3, s.w, s.h], [0, 0, 0, 0.42], SW, SH);
      for (const s of list) piece(3, s.from, [s.x, s.y, s.w, s.h], [0, 0, 0, 0], SW, SH);
      // Shots glow.
      for (const s of list) if (s.small) {
        const [cx, cy] = s.small, beat = 0.75 + 0.25 * Math.sin(time * 22 + cx);
        piece(2, s.from, [s.x + cx - 11, s.y + cy - 11, 22, 22], [1, 0.42, 0.12, 0.8 * beat], SW, SH);
      }
      bind(textures.over.four, 0);
      piece(0, [0, 0, 320, 200], [0, 0, 320, 200], [0, 0, 0, 0], 320, 200);
      gl.disable(gl.SCISSOR_TEST);
      piece(4, [W, 0, 320 - W, 200], [W, 0, 320 - W, 200], [0, 0, 0, 0], 320, 200);
      gl.disable(gl.BLEND);
    }
    return { draw, lost: () => { programs = null; } };
  }

  // The core's Scene as draw() takes it.
  function view(core) {
    const at = core._web_scene(), total = HEAD + MAX * SPRITE, bytes = at + 4 * total;
    const ints = core.HEAP32.subarray(at >> 2, (at >> 2) + total), sheet = core.HEAPU8.subarray(bytes + BH * W, bytes + BH * W + SW * SH);
    const colours = core._web_colours() >> 1;
    return {
      ints, sheet, back: core.HEAPU8.subarray(bytes, bytes + BH * W), over: core.HEAPU8.subarray(bytes + BH * W + SW * SH, bytes + BH * W + SW * SH + 64000),
      colours: Array.from(core.HEAPU16.subarray(colours, colours + 16)),
      // The middle of a sprite no bigger than a shot (8 pixels each way), else null.
      small(sx, sy, w, h) {
        let l = 99, r = -1, t = 999, b = -1;
        for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) if (sheet[(sy + y) * SW + sx + x] !== 255) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
        return r >= 0 && r - l < 8 && b - t < 8 ? [(l + r + 1) / 2, (t + b + 1) / 2] : null;
      },
    };
  }
  return { create, view };
})();
