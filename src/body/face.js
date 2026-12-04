// Mimi's face: glowing eyes and eye expressions.
//
// Glow: the eyes are found by their skin weights (every eye vertex is bound to the eyeL / eyeR bone), so no extra
// texture is needed; a little shader patch adds emission there. Brightness is animated (sleep, think, wake).
// Expressions: glTF morph targets blink_L/R, happy_L/R, wide_L/R (from sb_morph.py). If the model has none yet,
// blink falls back to the bone-scale "blink" clip and happy/wide do nothing.
import * as THREE from 'three';

const GLOW_COLOR = new THREE.Color(1.0, 0.96, 0.9);
const GLOW_STRENGTH = 0.18;   // a faint inner light: the eyes keep the scene shading. 0.32 read as a lamp, 1.0 blew out to flat white

const ease = (t) => t * t * (3 - 2 * t);

export function createFace(model, { reduced = false } = {}) {
    let mesh = null;
    model.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
    if (!mesh) return null;

    /* ---------- glow ---------- */
    const glow = { value: 0, target: 1, pulse: 0 };
    const uGlow = { value: 0 };
    let breath = 0; // -1..1 with her bob: eyes a touch brighter as she rises, dimmer as she sinks
    const eyeBones = mesh.skeleton.bones
        .map((b, i) => (/^eye[LR]$/.test(b.name) ? i : -1))
        .filter((i) => i >= 0);
    const g = mesh.geometry;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const aGlow = new Float32Array(si.count);
    for (let v = 0; v < si.count; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (eyeBones.includes(si.getComponent(v, k))) w += sw.getComponent(v, k);
        aGlow[v] = w > 0.5 ? 1 : 0;
    }
    g.setAttribute('aGlow', new THREE.BufferAttribute(aGlow, 1));
    const mat = mesh.material;
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uGlow = uGlow;
        shader.uniforms.uGlowColor = { value: GLOW_COLOR.clone().multiplyScalar(GLOW_STRENGTH) };
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uGlow;\nuniform vec3 uGlowColor;\nvarying float vGlow;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlowColor * uGlow * vGlow;');
    };
    mat.needsUpdate = true;

    /* ---------- expressions (morph targets) ---------- */
    const dict = mesh.morphTargetDictionary || {};
    const has = (n) => `${n}_L` in dict && `${n}_R` in dict;
    const morphs = has('blink');
    const expr = { happy: 0, wide: 0 };                  // current, damped
    const want = { happy: 0, wide: 0 };                  // target
    let blinkT = -1;                                     // seconds into a blink, -1 = none
    let droop = 0, drowsyV = 0;                          // lids: 0 open, 0.62 sleepy (drowsy dial), 1 shut
    let sleepT = -1;                                     // seconds since she fell asleep, -1 = awake
    // Smile mode: on and off in turns (2.2 s smiling, 2.8 s normal), under any short expression.
    // A smile that never drops reads as a frozen face.
    let smiling = false, smileT = 0;
    const SMILE_ON = 2.2, SMILE_CYCLE = 5;

    const set = (name, v) => {
        for (const s of ['L', 'R']) {
            const i = dict[`${name}_${s}`];
            if (i !== undefined) mesh.morphTargetInfluences[i] = v;
        }
    };

    // A real blink: shut in 70 ms, hold 40 ms, open over 150 ms.
    function blinkCurve(t) {
        if (t < 0.07) return ease(t / 0.07);
        if (t < 0.11) return 1;
        if (t < 0.26) return 1 - ease((t - 0.11) / 0.15);
        return 0;
    }

    // Falling asleep: heavy lids, they drift shut, open a little once (fighting it), then close for good.
    function sleepCurve(t) {
        if (t < 1.6) return 0.85;
        if (t < 2.6) return 0.45;
        return 1;
    }

    function update(dt) {
        glow.value = THREE.MathUtils.damp(glow.value, glow.target, 3, dt);
        glow.pulse += dt;
        const pulse = glow.target > 1.05 ? 0.25 * Math.sin(glow.pulse * 4.5) : 0;
        const breathe = 1 + 0.18 * breath;
        if (!morphs) { uGlow.value = (glow.value + pulse) * breathe; return; }

        let b = 0;
        if (blinkT >= 0) { blinkT += dt; b = blinkCurve(blinkT); if (blinkT > 0.3) blinkT = -1; }
        if (sleepT >= 0) sleepT += dt;
        droop = THREE.MathUtils.damp(droop, sleepT >= 0 ? sleepCurve(sleepT) : 0.62 * drowsyV, 2, dt);
        if (smiling) smileT = (smileT + dt) % SMILE_CYCLE;
        const smile = smiling && smileT < SMILE_ON;
        expr.happy = THREE.MathUtils.damp(expr.happy, smile ? 1 : want.happy, 9, dt);
        expr.wide = THREE.MathUtils.damp(expr.wide, smile ? 0 : want.wide, 9, dt);
        const shut = Math.max(b, droop);
        set('blink', shut * (1 - expr.happy));           // a happy face does not blink through the arcs
        set('happy', expr.happy);
        set('wide', expr.wide * (1 - shut));
        // Eyes dim as the lids close, so a blink reads even on the off-white stone.
        uGlow.value = (glow.value + pulse) * breathe * (1 - 0.85 * shut) * (1 - 0.3 * expr.happy);
    }

    return {
        hasMorphs: morphs,
        update,
        /** One blink. Returns false when the model has no blink morph (caller plays the bone clip instead). */
        blink() { if (!morphs || reduced) return false; if (blinkT < 0) blinkT = 0; return true; },
        /** 'happy' | 'wide' | null, optionally for ms milliseconds. */
        express(name, ms = 0) {
            want.happy = name === 'happy' ? 1 : 0;
            want.wide = name === 'wide' ? 1 : 0;
            if (ms) setTimeout(() => { if ((name === 'happy' && want.happy) || (name === 'wide' && want.wide)) { want.happy = 0; want.wide = 0; } }, ms);
        },
        /** Smile on and off in turns (happy (^ ^) eyes, then normal) until smile(false). Starts on a smile. */
        smile(on) { if (on && !smiling) smileT = 0; smiling = on; },
        /** Glow brightness: 1 normal, ~0.25 asleep, ~1.4 pulsing while thinking. */
        glow(v) { glow.target = v; },
        breathe(v) { breath = v; },
        /** Asleep: her eyes drift shut and stay shut (over the drowsy dial) until sleepy(false). */
        sleepy(on) { if (on && sleepT < 0) sleepT = 0; else if (!on) sleepT = -1; },
        /** Heavy lids as a dial: 0 = wide awake, 1 = the sleepy droop. For a mood that tires gradually. */
        drowsy(v) { drowsyV = Math.min(1, Math.max(0, v)); },
    };
}
