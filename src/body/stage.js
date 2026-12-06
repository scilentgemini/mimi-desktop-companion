// Mimi's body: plain three.js, framework-free. A COPY of mauveine.tech resources/js/mimi/stage.js (23 Oct 2026);
// the site's original is untouched and still in use there. Added in this copy: dispose(), react(name, interrupt),
// glow(), drowsy(), and for the desktop body: hitTest(), lookAt(), setFps(), setStyle() (3D or pixel art, see
// pixel.js), a short procedural dance, and the dragSpin option.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createFace } from './face.js';
import { createPixelLook, GRADIENT } from './pixel.js';
import { pacedLoop } from './paced';

const DEG = Math.PI / 180;
const LIMITS = { head: { yaw: 50, pitch: 20 }, torso: { yaw: 30, pitch: 12 }, eyes: { yaw: 10, pitch: 8 } };
const SHARE = { head: 0.6, torso: 0.15 };
const REACTIONS = ['wave', 'hop', 'nod', 'ear_wiggle'];
const HAPPY_CLIPS = { wave: 2600, hop: 1500 };   // clips that get the happy (^ ^) eyes, and for how long (ms)
const SLEEP_AFTER = 75000;                        // ms without any input before she dozes off (only where allowed)
const PIXEL_SPRITE = 116;                         // pixel art: her square sprite, in art pixels (she's ~64 of them tall)
const PIXEL_FPS = 0;                              // pixel art frame cap: 0 = smooth, same rates as 3D; 12 = "on twos" like hand-drawn sprites

/**
 * @param {HTMLElement} host   fixed element the canvas lives in (moved around by GSAP)
 * @param {object} opts        { reduced: boolean, onReady(), floorShadow: boolean (default true),
 *                               dragSpin: boolean (default true; the desktop body drags her around instead) }
 */
// Critically damped spring (SmoothDamp): keeps its speed between frames, so motion eases in and out with no
// sudden starts. smoothTime is roughly how long it takes to catch up. Returns [position, velocity].
const spring = (cur, v, target, smoothTime, dt) => {
    const w = 2 / smoothTime, x = w * dt;
    const k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = cur - target, temp = (v + w * change) * dt;
    return [target + (change + temp) * k, (v - w * temp) * k];
};

export function createMimiStage(host, { reduced = false, onReady, floorShadow = true, dragSpin = true } = {}) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    // Supersample on 1x screens (one mesh, cheap) so her edges stay clean; keep phones at 1.5.
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const PIXEL_RATIO = coarse ? Math.min(window.devicePixelRatio, 1.5) : Math.min(2, Math.max(window.devicePixelRatio, 1.5));
    let pixelRatio = PIXEL_RATIO; // 1 in low power (setLowPower): a quarter of the pixels on a 2x screen
    renderer.setPixelRatio(pixelRatio);
    // Khronos PBR Neutral keeps the baked stone colour true; AgX washed her out to a flat grey.
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap; // soft, blurred contact shadow
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.environment = studioEnvironment(renderer);
    scene.environmentIntensity = 0.5; // the env is soft light only; the key light carries the form

    // Key light from the upper left, like the Blender hero render.
    const key = new THREE.DirectionalLight(0xfff6ec, 1.35);
    key.position.set(-0.25, 0.85, 0.5); // high, so the shadow stays short and inside the frame
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -0.3, right: 0.3, top: 0.3, bottom: -0.3, near: 0.05, far: 2 });
    key.shadow.bias = -0.0004;
    key.shadow.radius = 14;
    key.shadow.blurSamples = 20;
    scene.add(key);
    // Cool fill from the right so the shadow side never goes dead grey.
    const fill = new THREE.DirectionalLight(0xe9ecff, 0.22);
    fill.position.set(0.6, 0.25, 0.4);
    scene.add(fill);
    // Pixel art only: toon materials ignore the soft studio light that normally fills her shadow side (the
    // environment), so this flat light stands in for it. Off in 3D, where it would wash her out.
    const pixelAmbient = new THREE.AmbientLight(0xffffff, 0.3);
    pixelAmbient.visible = false;
    scene.add(pixelAmbient);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(0.6, 64), new THREE.ShadowMaterial({ opacity: 0.16 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.visible = floorShadow; // off where she stands behind something (the 404 zero): the shadow would show outside it
    scene.add(floor);
    // Dark mode: a dark shadow vanishes on a dark desktop (black on black), so her shadow turns a soft light grey
    // instead. Same shape and motion; it follows the system setting live.
    const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
    let glow = darkMode.matches;
    function applyFloorTone() {
        floor.material.color.set(glow ? 0xd9d5de : 0x000000);
        pixel?.setShadowTone(glow);
    }
    const onScheme = (e) => { glow = e.matches; applyFloorTone(); };
    darkMode.addEventListener('change', onScheme);
    floor.material.color.set(glow ? 0xd9d5de : 0x000000); // (applyFloorTone() would touch `pixel` before it exists)
    // Her hover bob moves her whole canvas on screen (a whole-pixel slide keeps pixel art crisp), which would drag
    // the shadow along. So the floor looks up the shadow somewhere else: `shift` slides it back down to stay on the
    // ground, `scale` (about the shadow's centre, per axis) shrinks it as she rises and spreads it as she sinks,
    // and stretches it along her flight.
    // The floor's own vertices don't move, only the spot in the shadow map each one reads.
    const SHADOW_CENTRE = new THREE.Vector3(0.0265, 0, -0.053); // her middle, cast along the key light onto the floor
    const shadowLook = { shift: { value: new THREE.Vector2() }, scale: { value: new THREE.Vector2(1, 1) }, centre: { value: SHADOW_CENTRE } };
    floor.material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { shadowShift: shadowLook.shift, shadowScale: shadowLook.scale, shadowCentre: shadowLook.centre });
        shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'uniform vec2 shadowShift;\nuniform vec2 shadowScale;\nuniform vec3 shadowCentre;\nvoid main() {')
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
            #ifdef USE_SHADOWMAP
                // Read the shadow from where it would be: back up by the shift (x = right, z = towards the camera,
                // which is down on screen), then pull in or push out from its centre.
                worldPosition.xz = shadowCentre.xz + (worldPosition.xz - shadowCentre.xz - shadowShift) / shadowScale;
            #endif`);
    };

    const camera = new THREE.PerspectiveCamera(26, 1, 0.01, 10);
    camera.position.set(0, 0.11, 0.52);   // same as the poster camera in scripts/sb_poster.py
    camera.lookAt(0, 0.095, 0);

    let mixer, model, face = null, actions = {}, bones = {}, busy = false, visible = true, travelling = false;

    // Pivot at Mimi's middle (she is 15 cm tall, origin at her base) so travel spins and leans her
    // around her own centre instead of swinging her from the feet.
    const PIVOT_Y = 0.09;     // her middle while hovering 18 mm
    const pivot = new THREE.Group();
    pivot.position.y = PIVOT_Y;
    // Spin first, then tip and lean in screen space: with the default XYZ order the lean turned with her,
    // so at a three-quarter view it tipped her toward the camera instead of into the direction of travel.
    pivot.rotation.order = 'ZXY';
    scene.add(pivot);
    const pose = { spin: 0, lean: 0, tip: 0, lift: 0, bob: 0, bobVel: 0, air: 0, follow: 1, vx: 0, vy: 0, moving: false };
    // Ears: soft, so they trail her bob (follow-through). One spring for both; they flop up as she sinks and
    // droop as she rises, a moment late.
    const ears = { a: 0, v: 0 };
    // Balancing arms: each arm has a little spring per axis (spread out to the side, swing back), so the arms
    // react to her motion with weight: they spread as she speeds up, the high side lifts as she tilts, they
    // trail behind fast moves, and wobble a moment when she stops. Layered on top of whatever clip is playing.
    const arms = { L: { s: 0, sv: 0, b: 0, bv: 0 }, R: { s: 0, sv: 0, b: 0, bv: 0 } };
    const look = { x: 0, y: 0, lastMove: 0, yaw: 0, pitch: 0, weight: 1 };

    // Drag to spin: press on her and drag sideways to turn her. The hand sets a target (turns); her body follows it
    // through a spring, so she has weight: she trails the hand, carries on a little after you stop, and lets go
    // smoothly. On release she eases back to facing forward by the shortest way (the nearest whole turn, chosen
    // with her momentum, so a hard flick can carry her once round). It is its own offset added to the journey's
    // spin, so the scroll movement is untouched. While she spins she also reacts (see the render loop).
    const drag = { active: false, id: null, x: 0, target: 0, spin: 0, bv: 0, st: 0.9, moved: false, lift: 0, keep: 0, justDragged: false };
    // (A "confused" head wobble after a big spin was tried and removed, 23 Oct 2026: it read as concussed.)
    const DRAG_THRESHOLD = 4;                      // px before a press counts as a drag (below it stays a click)
    host.addEventListener('dragstart', (e) => e.preventDefault());   // the poster image must not be dragged away
    host.addEventListener('pointerdown', (e) => {
        if (!dragSpin || e.button !== 0 || drag.active) return;
        drag.active = true; drag.id = e.pointerId; drag.x = e.clientX; drag.moved = false;
        host.setPointerCapture?.(e.pointerId);
    });
    host.addEventListener('pointermove', (e) => {
        if (!drag.active || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x;
        if (!drag.moved) {
            if (Math.abs(dx) < DRAG_THRESHOLD) return;
            drag.moved = true;
            host.style.cursor = 'grabbing';
            if (!reduced) face?.express('wide');          // surprised: you picked her up
        }
        drag.x = e.clientX;
        // One turn per 70 % of her width, so the same drag feels the same big or docked small.
        drag.target += dx / Math.max(host.clientWidth * 0.7, 140);
    });
    const endDrag = (e) => {
        if (!drag.active || e.pointerId !== drag.id) return;
        drag.active = false;
        host.releasePointerCapture?.(e.pointerId);
        host.style.cursor = '';
        if (!drag.moved) return;
        drag.justDragged = true;
        setTimeout(() => { drag.justDragged = false; }, 0);   // lets the click that follows a drag be ignored
        face?.express(null);
        if (reduced) { drag.target = drag.spin = drag.bv = 0; return; }   // no momentum: straight back
        // Nearest whole turn, counting her momentum. Further to go means a longer, calmer glide home.
        drag.target = Math.round(drag.spin + drag.bv * 0.3);
        drag.st = Math.min(1.5, 0.75 + 0.2 * Math.abs(drag.target - drag.spin));
    };
    host.addEventListener('pointerup', endDrag);
    host.addEventListener('pointercancel', endDrag);
    const saved = new Map();
    const timer = new THREE.Timer(); // frame timing (THREE.Clock is deprecated)
    const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qm = new THREE.Quaternion();
    const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3();

    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    let disposed = false;
    loader.load('/models/mimi.glb', (gltf) => {
        if (disposed) return;
        model = gltf.scene;
        model.position.y = -PIVOT_Y;
        pivot.add(model);
        model.traverse((o) => {
            if (o.isMesh) {
                o.castShadow = true;
                o.frustumCulled = false;
                // Sharper textures at grazing angles: the stone grain lives in the normal map.
                const aniso = renderer.capabilities.getMaxAnisotropy();
                for (const tex of [o.material.map, o.material.normalMap, o.material.roughnessMap, o.material.aoMap]) {
                    if (tex) { tex.anisotropy = aniso; tex.needsUpdate = true; }
                }
            }
            if (o.isBone) bones[o.name] = o;
        });
        face = createFace(model, { reduced });
        applyLook(); // the style may have been chosen before her model finished loading
        mixer = new THREE.AnimationMixer(model);
        const eyeTrack = /^eye[LR]\.(scale|position)$/;
        for (const c of gltf.animations) {
            let clip = c;
            if (face?.hasMorphs) {
                // Morph-target eyes drive blinks and squints now; keep the eye bones still.
                clip = c.clone();
                clip.tracks = clip.tracks.filter((t) => !eyeTrack.test(t.name));
                if (c.name === 'blink') continue;
            } else if (c.name === 'blink') {
                clip = c.clone();
                clip.tracks = clip.tracks.filter((t) => /^eye[LR]\.(scale|position)$/.test(t.name)); // squash + lid drop
                clip = THREE.AnimationUtils.makeClipAdditive(clip);
            }
            actions[c.name] = mixer.clipAction(clip);
        }
        if (actions.blink) actions.blink.blendMode = THREE.AdditiveAnimationBlendMode;
        actions.idle?.setLoop(THREE.LoopRepeat, Infinity).play();
        if (actions.idle) actions.idle.paused = reduced;
        if (!reduced) scheduleBlink();
        wake();
        onReady?.();
    }, undefined, (err) => console.warn('Mimi stays a poster:', err));

    let blinkTimer = 0;
    function scheduleBlink() {
        blinkTimer = setTimeout(() => {
            if (!face?.blink()) actions.blink?.reset().setLoop(THREE.LoopOnce, 1).play();
            scheduleBlink();
        }, 2000 + Math.random() * 4000);
    }

    // Dozing: after a while with no input her lids droop and her eyes dim; any input wakes her, eyes wide.
    // She only dozes where it reads as "waiting for you" (the corner dock), never while you read next to her.
    let sleepTimer = 0, asleep = false, sleepAllowed = false;
    function wake() {
        clearTimeout(sleepTimer);
        if (asleep) { asleep = false; face?.sleepy(false); face?.glow(1); face?.express('wide', 650); }
        if (!reduced && sleepAllowed) sleepTimer = setTimeout(() => { asleep = true; face?.sleepy(true); face?.glow(0.3); }, SLEEP_AFTER);
    }
    function setSleepAllowed(on) {
        if (on === sleepAllowed) return;
        sleepAllowed = on;
        if (!on && asleep) wake(); else if (!on) clearTimeout(sleepTimer); else wake();
    }
    // Asleep (the desktop body's mood says so, via sleep()): eyes shut, head tipped down, arms and ears hanging
    // (`rest` eases 0 → 1). Waking up: a blink, a stretch with both arms up and her head back, then wide eyes.
    let resting = false, rest = 0, stretchT = -1, danceT = -1;
    const STRETCH_S = 1.4;
    const DANCE_S = 4.8;
    function sleep(on) {
        if (on === resting) return;
        resting = on;
        if (on) danceT = -1;
        face?.sleepy(on);
        if (on) return;
        if (reduced) { face?.express('wide', 650); return; }
        face?.blink();
        stretchT = 0;
        setTimeout(() => { face?.blink(); face?.express('wide', 650); }, STRETCH_S * 1000);
    }
    const wakeEvents = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
    for (const ev of wakeEvents) window.addEventListener(ev, wake, { passive: true });

    let current = null; // the one-shot clip playing now and its "finished" handler, so it can be interrupted

    function dance() {
        if (!mixer) return;
        danceT = 0;
        face?.express('happy', DANCE_S * 1000);
        drawLoop?.wake();
    }

    function react(name, interrupt = false) {
        if (!mixer || (busy && !interrupt)) return;
        name = name || REACTIONS[Math.floor(Math.random() * REACTIONS.length)];
        const a = actions[name], idle = actions.idle;
        if (!a || !idle) return;
        if (busy && current) {                          // something she was told beats whatever she was doing
            mixer.removeEventListener('finished', current.done);
            if (current.a !== a) current.a.fadeOut(0.2);
        }
        busy = true;
        if (HAPPY_CLIPS[name] && face) face.express('happy', HAPPY_CLIPS[name]);
        a.reset().setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
        a.crossFadeFrom(idle, 0.25, false).play();
        const done = (e) => {
            if (e.action !== a) return;
            mixer.removeEventListener('finished', done);
            if (travelling && actions.travel) { busy = false; current = null; a.fadeOut(0.35); return; }
            idle.reset().play();
            idle.paused = reduced;
            idle.crossFadeFrom(a, 0.35, false);
            busy = false;
            current = null;
        };
        current = { a, done };
        mixer.addEventListener('finished', done);
    }

    function addModelRot(bone, mq, yaw, pitch, roll = 0) {
        _e.set(pitch, yaw, roll);
        _q.setFromEuler(_e);
        _q.premultiply(mq).multiply(_qm.copy(mq).invert());
        bone.parent.getWorldQuaternion(_qp);
        _q.premultiply(_qp.clone().invert()).multiply(_qp);
        bone.quaternion.premultiply(_q);
    }

    // Is this screen point on her (not the empty corners of her canvas)? Answered by the GPU: right after each frame
    // is drawn, the render loop reads back the ONE pixel under the point and checks it isn't see-through. Whatever
    // clip or face she's in, what you see is exactly what you can grab. (A raycast against her skinned mesh was tried
    // first: three.js re-skins every vertex on the CPU per test, ~36 ms each, and made her stutter whenever the
    // cursor moved.) The answer is one frame old, which nobody can notice.
    const probe = { x: -1, y: -1, want: false, hit: false };
    const _px = new Uint8Array(4);
    const SOLID = 80; // alpha out of 255: her body is ~255, the soft floor shadow stays below ~45
    function hitTest(clientX, clientY) {
        if (!model) return false;
        const r = renderer.domElement.getBoundingClientRect();
        const u = (clientX - r.left) / r.width, v = (clientY - r.top) / r.height;
        if (u < 0 || u > 1 || v < 0 || v > 1) { probe.hit = false; probe.want = false; return false; }
        probe.x = u; probe.y = v; probe.want = true;      // read on the next frame
        return probe.hit;
    }
    function readProbe() {
        if (!probe.want) return;
        const c = renderer.domElement, gl = renderer.getContext();
        const px = Math.min(c.width - 1, Math.floor(probe.x * c.width)), py = Math.min(c.height - 1, Math.floor((1 - probe.y) * c.height));
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, _px);
        probe.hit = _px[3] > SOLID;
    }

    let attendEl = null;
    window.addEventListener('pointermove', (e) => {
        if (attendEl) return;
        const r = host.getBoundingClientRect();
        look.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        look.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
        look.lastMove = performance.now();
    }, { passive: true });
    /** Look at a point in window coordinates, even one far outside her canvas (the desktop cursor). */
    function lookAt(clientX, clientY) {
        if (attendEl) return;
        const r = host.getBoundingClientRect();
        look.x = ((clientX - r.left) / r.width) * 2 - 1;
        look.y = -(((clientY - r.top) / r.height) * 2 - 1);
        look.lastMove = performance.now();
    }
    function attendTo() {
        if (!attendEl) return;
        const r = host.getBoundingClientRect(), e = attendEl.getBoundingClientRect();
        look.x = ((e.left + e.width / 2 - r.left) / r.width) * 2 - 1;
        look.y = -(((e.top + e.height / 2 - r.top) / r.height) * 2 - 1);
        look.lastMove = performance.now();
    }

    // Render at the size she is actually shown. The journey resizes the host every frame, so the drawing
    // buffer follows with a little hysteresis: re-allocating every frame would stutter, and scaling one
    // big buffer down with CSS is what made her look pixelated when docked.
    let bufW = 0, bufH = 0, lastResize = 0;
    let style = '3d', pixel = null, artPx = 0, viewH = 1;   // artPx: how many CSS pixels one art pixel covers (pixel mode)
    function resize(force = false) {
        const w = host.clientWidth, h = host.clientHeight;
        if (!w || !h) return;
        const off = Math.max(Math.abs(w - bufW) / Math.max(bufW, 1), Math.abs(h - bufH) / Math.max(bufH, 1));
        const now = performance.now();
        if (!force && (off < 0.002 || (off < 0.12 && now - lastResize < 140))) return;
        bufW = w; bufH = h; lastResize = now;
        const c = renderer.domElement;
        if (style === 'pixel') {
            // A small square sprite, scaled up by a WHOLE number of screen pixels so every art pixel is the same
            // size (a 3.4x scale would make some pixels 3 wide and some 4: wobbly). The canvas is centred in the
            // host and may be a pixel or two smaller than it.
            const dpr = window.devicePixelRatio || 1;
            const screenPx = Math.round(Math.min(w, h) * dpr);
            const k = Math.max(1, Math.round(screenPx / PIXEL_SPRITE));   // screen pixels per art pixel
            const n = Math.floor(screenPx / k);                             // sprite size in art pixels
            renderer.setPixelRatio(1);
            renderer.setSize(n, n, false);
            pixel.setSize(n);
            artPx = k / dpr;
            const css = n * artPx;
            viewH = css;
            Object.assign(c.style, {
                width: `${css}px`, height: `${css}px`, imageRendering: 'pixelated',
                marginLeft: `${(w - css) / 2}px`, marginTop: `${(h - css) / 2}px`,
            });
            camera.aspect = 1;
        } else {
            renderer.setPixelRatio(pixelRatio);
            renderer.setSize(w, h, false);
            Object.assign(c.style, { width: '100%', height: '100%', imageRendering: '', marginLeft: '0', marginTop: '0' });
            artPx = 0;
            viewH = h;
            camera.aspect = w / h;
        }
        camera.updateProjectionMatrix();
    }

    /** '3d' (her normal look) or 'pixel' (pixel art, see pixel.js). Everything else about her stays the same. */
    function setStyle(next) {
        if (next === style) return;
        style = next === 'pixel' ? 'pixel' : '3d';
        if (style === 'pixel' && !pixel) {
            pixel = createPixelLook(renderer, scene, camera, { hide: [floor] });
            applyFloorTone();
        }
        applyLook();
        resize(true);
    }

    // Flat cel shading for pixel art: her realistic (PBR) material is swapped for a toon one that has only the
    // 2–3 flat tones in pixel.js GRADIENT. Same colour texture and the same eye-glow patch from face.js (its
    // onBeforeCompile), so her glow and expressions keep working. The stone grain (normal map) is left out:
    // at sprite size it only made noisy pixels.
    const looks = new Map(); // mesh → { pbr, toon }
    // Toon lighting needs its own strengths: it skips the studio light, so the key light carries everything.
    // Worked out so her three flat bands (pixel.js GRADIENT: 43% / 75% / 100% of the key light, plus the ambient)
    // land on the palette's stone shade / stone / highlight. 3D keeps the original 1.35.
    const KEY_3D = key.intensity, KEY_PIXEL = 3.9;
    function applyLook() {
        pixelAmbient.visible = style === 'pixel';
        key.intensity = style === 'pixel' ? KEY_PIXEL : KEY_3D;
        model?.traverse((o) => {
            if (!o.isMesh) return;
            if (!looks.has(o)) {
                const pbr = o.material;
                const toon = new THREE.MeshToonMaterial({
                    map: pbr.map, color: pbr.color, gradientMap: GRADIENT,
                    emissive: pbr.emissive, emissiveMap: pbr.emissiveMap, emissiveIntensity: pbr.emissiveIntensity,
                    transparent: pbr.transparent, alphaTest: pbr.alphaTest, side: pbr.side,
                });
                toon.onBeforeCompile = pbr.onBeforeCompile; // face.js glow
                looks.set(o, { pbr, toon });
            }
            const m = looks.get(o);
            o.material = style === 'pixel' ? m.toon : m.pbr;
        });
    }
    window.addEventListener('resize', () => resize(true));
    resize(true);

    // Pause when the tab is hidden.
    document.addEventListener('visibilitychange', () => {
        visible = !document.hidden;
        if (visible) { timer.update(); drawLoop?.wake(); }
    });

    // Frame-rate cap. The screen may refresh 120 times a second, but a hovering robot doesn't need that: whoever
    // hosts her (the desktop body) sets a rate that fits what she's doing, and 0 stops drawing altogether. Asleep
    // (the website's dock) she also drops to ~20 fps. Skipped frames cost nothing; the timer delta covers them, so
    // her animations keep real time at any rate (dt is capped at 0.1 s: one 10 fps frame, no jumps after a pause).
    let frameMs = 0, paused = false;
    /** Low power: draw 3D at 1x (softer edges, ~4x fewer pixels on a Retina screen). Pixel art is already tiny. */
    function setLowPower(on) {
        const next = on ? 1 : PIXEL_RATIO;
        if (next === pixelRatio) return;
        pixelRatio = next;
        resize(true);
    }
    function setFps(fps) {
        const wasPaused = paused;
        paused = fps <= 0;
        frameMs = paused || fps >= 120 ? 0 : 1000 / fps;
        if (wasPaused && !paused) timer.update();   // don't count the paused time as one huge step
        drawLoop?.wake();                            // a faster rate starts now, not after the old gap
    }
    // Woken only when a frame is due (paced.ts), not on every screen refresh just to skip it.
    const frameGap = () => (!visible || !mixer || paused)
        ? Infinity
        : Math.max(frameMs, asleep ? 50 : 0, style === 'pixel' && PIXEL_FPS ? 1000 / PIXEL_FPS : 0);
    let drawLoop = null;
    drawLoop = pacedLoop((now) => {
        if (!visible || !mixer || paused) return;
        resize();
        const dt = Math.min(timer.update().getDelta(), 0.1);
        for (const [b, q] of saved) b.quaternion.copy(q);
        mixer.update(dt);
        if (danceT >= 0 && (danceT += dt) >= DANCE_S) danceT = -1;
        const danceEnergy = danceT < 0 ? 0 : Math.sin(Math.PI * danceT / DANCE_S) * (reduced ? 0.35 : 1);
        const danceBeat = danceT < 0 ? 0 : Math.sin(danceT * Math.PI * 2);
        const danceSway = danceEnergy * danceBeat;
        face?.update(dt);
        attendTo();

        // Pose from the scroll journey (already smoothed by the caller): spin in turns, lean and tip in radians.
        if (drag.active || drag.spin !== 0 || drag.target !== 0 || drag.bv !== 0) {
            // Body follows the hand (quick, a little lag) while held; glides home on a slow spring once released.
            [drag.spin, drag.bv] = reduced ? [drag.target, 0] : spring(drag.spin, drag.bv, drag.target, drag.active ? 0.16 : drag.st, dt);
            if (!drag.active && Math.abs(drag.target - drag.spin) < 0.0008 && Math.abs(drag.bv) < 0.01) {
                drag.spin = drag.target = drag.bv = 0;          // home: same look as turn 0, so reset the counter
            }
        }
        // Alive while she spins: head and eyes stay on you as long as she can, arms fly out with the speed, she
        // rises a touch and rolls with it. All of it fades to nothing at rest.
        const th = (((drag.spin % 1) + 1.5) % 1 - 0.5) * Math.PI * 2;                 // body angle, -180..180 degrees
        const sm = (e0, e1, x) => { const q = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1); return q * q * (3 - 2 * q); };
        drag.keep = reduced ? 0 : THREE.MathUtils.damp(drag.keep, -th * 0.9 * (1 - sm(1.2, 2.0, Math.abs(th))), 7, dt);
        const spinSpeed = reduced ? 0 : Math.abs(drag.bv);                            // turns per second
        drag.lift = THREE.MathUtils.damp(drag.lift, Math.min(1, spinSpeed) * 0.005, 4, dt);
        pivot.rotation.y = (pose.spin + drag.spin) * Math.PI * 2 + danceSway * 0.22;
        pivot.rotation.z = pose.lean + (reduced ? 0 : THREE.MathUtils.clamp(-drag.bv * 0.04, -0.15, 0.15)) + danceSway * 0.12;
        pivot.rotation.x = pose.tip;
        pivot.position.y = PIVOT_Y + pose.lift + drag.lift + danceEnergy * (0.002 + Math.max(0, danceBeat) * 0.004);
        // Her shadow. Bob (CSS px, + = down): it stays put, smaller and fainter at the top, bigger and darker
        // below. Air (held or flung): she's high above it, so it shrinks, fades and falls a little further below
        // her. Flight: it stretches along her path and lags a touch behind her.
        const up = -pose.bob / BOB_PX;                                      // about -1 (lowest) .. 1 (highest)
        const air = pose.air;
        const C = THREE.MathUtils.clamp;
        const fx = C(pose.vx / 600, -1, 1), fy = C(pose.vy / 600, -1, 1);  // flight speed, as a share of a brisk trip
        const ppm = floorPxPerMetre();
        const size = (1 - up * 0.12) * (1 - air * 0.45);
        shadowLook.scale.value.set(size * (1 + Math.abs(fx) * 0.35), size * (1 + Math.abs(fy) * 0.25));
        shadowLook.shift.value.set(-fx * 5 / ppm.x, (-pose.bob + air * 6 - fy * 3) / ppm.z);  // she went down: it slides up
        // Light on dark needs a little more strength to show; pixel art turns strength into dot density instead.
        floor.material.opacity = (glow && style !== 'pixel' ? 0.2 : 0.14) * (1 - up * 0.25) * (1 - air * 0.55) * (1 - Math.hypot(fx, fy) * 0.12)
            * (1 - Math.min(1, pose.lift / 0.012) * 0.6);
        if (pixel && artPx) pixel.setDitherShift(pose.bob / artPx);
        face?.breathe(reduced ? 0 : up);                                   // eyes a touch brighter at the top

        rest = THREE.MathUtils.damp(rest, resting && !reduced ? 1 : 0, resting ? 0.8 : 4, dt); // drifts off slowly, wakes fast
        if (stretchT >= 0 && (stretchT += dt) > STRETCH_S) stretchT = -1;
        const stretch = stretchT < 0 ? 0 : Math.sin(Math.PI * stretchT / STRETCH_S) ** 2; // 0 → 1 → 0

        const follow = !reduced && !drag.active && performance.now() - look.lastMove < 3000;
        let yaw = 0, pitch = 0;
        if (follow && bones.head) {
            bones.head.getWorldPosition(_v).project(camera);
            yaw = THREE.MathUtils.clamp((look.x - _v.x) * 30, -40, 40) * DEG;
            pitch = -THREE.MathUtils.clamp((look.y - _v.y) * 20, -20, 20) * DEG;
        }
        look.weight = THREE.MathUtils.damp(look.weight, (busy ? 0.25 : 1) * pose.follow, 6, dt); // no cursor-following while travelling
        look.yaw = THREE.MathUtils.damp(look.yaw, yaw * look.weight, 5, dt);
        look.pitch = THREE.MathUtils.damp(look.pitch, pitch * look.weight, 5, dt);
        const cl = (v, lim) => THREE.MathUtils.clamp(v, -lim * DEG, lim * DEG);
        const mq = model.getWorldQuaternion(new THREE.Quaternion());
        const hp = cl(look.pitch * SHARE.head, LIMITS.head.pitch);
        const tp = cl(look.pitch * SHARE.torso * 0.5, LIMITS.torso.pitch);
        let hy = cl(look.yaw * SHARE.head, LIMITS.head.yaw) + danceSway * 0.1;
        let ty = cl(look.yaw * SHARE.torso, LIMITS.torso.yaw) - danceSway * 0.05;
        // The visor is a curved screen with the eyes on it: seen from too far round the side, the far eye slides off
        // the edge and gets cut to a sliver. So when she looks at the cursor, her head and her scroll-journey turn
        // together never go more than MAX_FACING away from the camera (past that, the head turns back towards you).
        // This only covers looking at the cursor: a spin you give her by dragging is left alone (below).
        const turnJourney = ((((pose.spin) % 1) + 1.5) % 1 - 0.5) * Math.PI * 2;
        const MAX_FACING = 55 * DEG;
        const turn = hy + ty;
        const turnOk = THREE.MathUtils.clamp(turn, -MAX_FACING - turnJourney, MAX_FACING - turnJourney);
        if (turnOk !== turn) { const share = SHARE.head / (SHARE.head + SHARE.torso); hy = turnOk * share; ty = turnOk * (1 - share); }
        // Drag spin: her head counter-turns to keep looking at you (drag.keep), as far as her neck goes.
        hy = THREE.MathUtils.clamp(hy + drag.keep * SHARE.head, -LIMITS.head.yaw * DEG, LIMITS.head.yaw * DEG);
        ty = THREE.MathUtils.clamp(ty + drag.keep * SHARE.torso, -LIMITS.torso.yaw * DEG, LIMITS.torso.yaw * DEG);
        // Eyes stop rolling towards the rim as the face turns side-on, however she got there.
        const facing = Math.abs(((((pose.spin + drag.spin) % 1) + 1.5) % 1 - 0.5) * Math.PI * 2 + hy + ty);
        const eyeFade = 1 - sm(30 * DEG, MAX_FACING, facing);
        const ey = cl(look.yaw + drag.keep - hy - ty, LIMITS.eyes.yaw) * eyeFade, ep = cl(look.pitch - hp - tp, LIMITS.eyes.pitch) * eyeFade;
        // Asleep her head hangs (+ pitch = down); the stretch throws it back. Added after the eyes on purpose: they
        // move with her head here instead of rolling to keep looking at the cursor.
        const hpRest = hp + (rest * 16 - stretch * 12 - danceSway * 3) * DEG, tpRest = tp + (rest * 5 - stretch * 6 + danceSway * 2) * DEG;
        saved.clear();
        for (const [b, y, p, r] of [[bones.torso, ty, tpRest, 0], [bones.head, hy, hpRest, 0], [bones.eyes_look, ey, ep, 0]]) {
            if (!b) continue;
            saved.set(b, b.quaternion.clone());
            addModelRot(b, mq, y, p, r);
        }

        // Balancing arms (see `arms` above). Targets in radians, model space: s = out to the side, b = back.
        if (!reduced && bones.armL && bones.armR) {
            const C = THREE.MathUtils.clamp;
            const vy = pose.vy * (pose.moving ? 1 : 0.3);          // parked, page scroll alone barely moves them
            const speed = Math.hypot(pose.vx, vy);
            const spread = C(Math.abs(pose.vx) * 0.00035 + Math.abs(pose.lean) * 0.9 + C(vy * 0.00025, -0.12, 0.25) + spinSpeed * 0.3, 0, 0.75);
            const tilt = pose.lean * 0.8;                          // the high side lifts more, like a tightrope walker
            const back = C(speed * 0.0003, 0, 0.45);               // arms trail behind a fast move
            const t = timer.getElapsed();
            const alive = 1 - rest * 0.8;                           // asleep the little corrections almost stop
            const up = stretch * 1.9 - rest * 0.15;                // stretch: both arms up over her head; asleep: they hang in
            const armBeat = danceT < 0 ? 0 : Math.sin(danceT * Math.PI * 2);
            const target = {                                       // plus tiny constant corrections: alive while hovering
                L: { s: spread + tilt + up + 0.035 * alive * Math.sin(t * 1.7) + danceEnergy * (0.48 + armBeat * 0.2), b: back - stretch * 0.2 + 0.03 * alive * Math.sin(t * 1.1 + 1) + danceSway * 0.12 },
                R: { s: spread - tilt + up + 0.035 * alive * Math.sin(t * 1.5 + 2) + danceEnergy * (0.48 - armBeat * 0.2), b: back - stretch * 0.2 + 0.03 * alive * Math.sin(t * 1.3) - danceSway * 0.12 },
            };
            const w = busy ? 0.25 : 1;                             // a wave or point clip leads; balance just colours it
            for (const side of ['L', 'R']) {
                const a = arms[side], g = target[side];
                a.sv += ((g.s - a.s) * 70 - a.sv * 9) * dt; a.s += a.sv * dt;   // slightly under-damped: settles with a wobble
                a.bv += ((g.b - a.b) * 55 - a.bv * 8) * dt; a.b += a.bv * dt;
                const bone = bones[`arm${side}`];
                saved.set(bone, bone.quaternion.clone());
                // arm.L hangs on her +x side, so "out" is +z roll for it and -z roll for arm.R; +x pitch swings back.
                addModelRot(bone, mq, 0, C(a.b, -0.3, 0.6) * w, C(a.s, -0.25, 0.9 + stretch * 1.2) * w * (side === 'L' ? 1 : -1));
            }
        }
        // Ears (see `ears` above): driven by how fast she moves up or down, bob and flight together, so they lag
        // her and wobble once when she stops. Rolled outward together: +z roll for earL (her +x side), -z for earR.
        if (!reduced && bones.earL && bones.earR) {
            const C = THREE.MathUtils.clamp;
            const sink = C(pose.bobVel / (BOB_PX * 2.1), -1, 1) * 0.5 + C(pose.vy / 700, -1, 1) * 0.5; // + = going down
            ears.v += ((sink * 0.16 - ears.a) * 60 - ears.v * 6) * dt;    // under-damped spring: a little flop
            ears.a += ears.v * dt;
            const roll = C(ears.a, -0.25, 0.25) * (busy ? 0.3 : 1) + EAR_DROOP * rest + danceSway * 0.12; // an ear_wiggle clip leads; asleep they droop
            for (const [bone, sign] of [[bones.earL, 1], [bones.earR, -1]]) {
                saved.set(bone, bone.quaternion.clone());
                addModelRot(bone, mq, 0, 0, roll * sign);
            }
        }
        if (style === 'pixel') pixel.render(); else renderer.render(scene, camera);
        readProbe(); // must be in the same task as render: after it, the browser may clear the drawing buffer
    }, frameGap);

    const EAR_DROOP = 0.22; // asleep: ears rolled out and down (radians)
    const BOB_PX = 4; // her usual bob height (flight.ts), for how much the shadow changes
    /** How many CSS px on screen one metre of floor under her is, sideways (x) and towards the camera (z). */
    const _ppm = { x: 1, z: 1 };
    function floorPxPerMetre() {
        _v.copy(SHADOW_CENTRE).project(camera);
        const ax = _v.x, ay = _v.y;
        _v.set(SHADOW_CENTRE.x + 0.01, 0, SHADOW_CENTRE.z).project(camera);
        _ppm.x = Math.max(1, ((_v.x - ax) / 0.01) * (viewH / 2));          // square canvas pixels, aspect is 1 in pixel art
        _v.set(SHADOW_CENTRE.x, 0, SHADOW_CENTRE.z + 0.01).project(camera);
        _ppm.z = Math.max(1, ((ay - _v.y) / 0.01) * (viewH / 2));
        return _ppm;
    }
    /** Where her shadow's centre is on screen (window CSS px), e.g. for dust when she lands. */
    function floorSpot() {
        const r = renderer.domElement.getBoundingClientRect();
        _v.copy(SHADOW_CENTRE).project(camera);
        return { x: r.left + ((_v.x + 1) / 2) * r.width, y: r.top + ((1 - _v.y) / 2) * r.height };
    }
    /** Body pose from the scroll journey: { spin (turns), lean, tip (radians), lift (metres), follow (0..1) }. */
    function setPose(next) { Object.assign(pose, next); }

    /** Flying between spots: loop the "travel" lean; on stopping, "settle" (a small landing bounce). */
    function setTravelling(on) {
        if (on === travelling || !mixer || !actions.travel || reduced) { travelling = on; return; }
        travelling = on;
        const idle = actions.idle, tr = actions.travel;
        if (on) {
            if (busy) return;                           // finish the reaction first; done() hands over to travel
            tr.reset().setLoop(THREE.LoopRepeat, Infinity).play();
            tr.crossFadeFrom(idle, 0.4, false);
        } else {
            idle.reset().play();
            idle.crossFadeFrom(tr, 0.4, false);
            if (actions.settle) setTimeout(() => react('settle'), 120);
        }
    }

    /** Thinking (chat "typing"): the think clip and pulsing eyes. */
    function think(on) {
        face?.glow(on ? 1.4 : 1);
        if (on) react('think');
    }

    /** Look at an element and keep looking while it is hovered (null = back to the cursor). */
    function attend(el) { attendEl = el; }

    /** Point at an element: left or right of her on screen. */
    function pointAt(el) {
        const r = host.getBoundingClientRect(), e = el.getBoundingClientRect();
        const left = e.left + e.width / 2 < r.left + r.width / 2;
        const clip = left ? 'point_left' : 'point_right';
        if (actions[clip] && !busy && !travelling) { react(clip); return true; }
        return false;
    }

    /** Stop rendering and free the GPU (React unmount). */
    function dispose() {
        disposed = true;
        pixel?.dispose();
        darkMode.removeEventListener('change', onScheme);
        for (const { toon } of looks.values()) toon.dispose();
        drawLoop.stop();
        clearTimeout(blinkTimer);
        clearTimeout(sleepTimer);
        for (const ev of wakeEvents) window.removeEventListener(ev, wake);
        renderer.dispose();
        renderer.domElement.remove();
    }

    return {
        dispose, react, dance, resize, setPose, floorSpot, setTravelling, think, attend, pointAt, setSleepAllowed, hitTest, lookAt, setFps, setLowPower,
        setStyle,
        /** Pixel mode: CSS pixels per art pixel, so a host can move her in whole art pixels. 0 in 3D. */
        pixelSize: () => artPx,
        express: (name, ms) => face?.express(name, ms),
        glow: (v) => face?.glow(v),
        drowsy: (v) => face?.drowsy(v),
        sleep,
        smile: (on) => face?.smile(on),
        has: (name) => !!actions[name],
        isBusy: () => busy,
        /** True for the click event that ends a drag, so a spin does not also count as a click. */
        justDragged: () => drag.justDragged,
    };
}

// Studio lighting built on the GPU (no HDR download): a warm grey room with soft-box panels, the same
// set-up as the drei Lightformers in web/r3f/StatueBot.jsx, so this test matches production.
function studioEnvironment(renderer) {
    const room = new THREE.Scene();
    room.background = new THREE.Color(0xbdbab4);
    const panel = (intensity, pos, scale) => {
        const m = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(intensity), side: THREE.DoubleSide }),
        );
        m.position.set(...pos);
        m.scale.set(scale[0], scale[1], 1);
        m.lookAt(0, 0, 0);
        room.add(m);
    };
    panel(6, [-2, 2.5, 3], [4, 3]); // key soft box, upper left front
    panel(3, [3, 1, 2], [3, 3]);    // fill, right
    panel(3, [0, 2, -3], [5, 2]);   // rim, behind
    panel(2, [0, 5, 0], [3, 3]);    // top
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(room, 0.02).texture;
    pmrem.dispose();
    return env;
}
