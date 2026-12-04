// Pixel-art Mimi: her live 3D body, drawn tiny and turned into pixel art every frame. Because it's the same body,
// everything still works (gaze, gestures, faces, banking), it just comes out as a sprite.
//
// What makes it read as *drawn* rather than as a shrunken 3D render:
//   - flat cel shading: stage.js swaps her material for a toon one (2–3 flat tones from one light, see GRADIENT)
//   - her own 8-colour palette, a plum outline around her, and lines INSIDE her where parts overlap, fold or change
//     colour (head/body, arms, ears, visor rim), like a pixel artist's selective outlines
//   - a dithered floor shadow (pixel art has no half-transparent pixels); light grey dots in dark mode
//   - (optional) animation "on twos": stage.js PIXEL_FPS = 12 draws her like hand-drawn sprites; 0 keeps it smooth
//
// Each frame, all at sprite size (~116×116, no smoothing anywhere):
//   1. normals  her view-space normals + depth, for finding inner lines
//   2. render   her scene with the toon material
//   3. output   her usual tone mapping + sRGB, so colours match the 3D look before we touch them
//   4. pixelate palette, outlines, inner lines, dithered shadow
// The canvas is then scaled up by a whole number with `image-rendering: pixelated` (see stage.js resize()).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Her palette, in screen (sRGB) colours. Every lit pixel becomes the nearest of these. Tweak freely: this is the look.
export const PALETTE = [
    '#f6f3ee', // 0 stone highlight
    '#dcd6ce', // 1 stone
    '#b5aea6', // 2 stone shade
    '#827a73', // 3 stone deep shade
    '#4b4450', // 4 darkest stone
    '#e3a4ea', // 5 mauve glow (eyes, visor highlight)
    '#a01aae', // 6 mauve
    '#5e0750', // 7 plum (visor shade)
];
// For inner lines: each colour's "line" colour, a couple of steps darker (8 = the outline colour).
const DARKER = [2, 3, 4, 8, 8, 6, 7, 8];
const STONE_COUNT = 5; // palette[0..4] are stone, [5..7] mauve: where the two meet, she gets a line
const OUTLINE = '#2a1531';
const SHADOW = '#3a3340';
const GLOW = '#8b8691'; // dark mode: her floor shadow becomes light grey dots (see stage.js applyFloorTone)

/** The flat-shading steps for her toon material: how lit each side of her is. 3 tones: shadow, base, light. */
export const GRADIENT = (() => {
    const steps = new Uint8Array([110, 190, 255]);
    const t = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter; // hard steps, no blending between tones
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
})();

// three.js converts '#hex' colours from screen colours into "linear light" for its lighting maths. This shader works
// on finished screen colours, so the palette must stay exactly as written: calling the hex "linear" skips that.
const screenColor = (hex) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);

const PixelShader = {
    uniforms: {
        tDiffuse: { value: null },
        tNormal: { value: null },
        tDepth: { value: null },
        near: { value: 0.01 },
        far: { value: 10 },
        texel: { value: new THREE.Vector2(1 / 128, 1 / 128) },
        palette: { value: [...PALETTE.map(screenColor), screenColor(OUTLINE)] },
        darker: { value: DARKER },
        shadow: { value: screenColor(SHADOW) },
        ditherShift: { value: 0 },
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    // A raw ShaderMaterial: colours go out exactly as written (the palette is already in screen colours).
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tNormal;
        uniform sampler2D tDepth;
        uniform float near;
        uniform float far;
        uniform vec2 texel;
        uniform vec3 palette[${PALETTE.length + 1}];
        uniform int darker[${PALETTE.length}];
        uniform vec3 shadow;
        uniform float ditherShift; // art pixels her canvas was moved down by (the bob)
        varying vec2 vUv;

        // Nearest palette colour, weighted the way eyes weigh brightness (green counts most).
        int nearest(vec3 c) {
            int best = 0;
            float bestD = 1e9;
            for (int i = 0; i < ${PALETTE.length}; i++) {
                vec3 d = c - palette[i];
                float dist = dot(d * d, vec3(0.30, 0.59, 0.11));
                if (dist < bestD) { bestD = dist; best = i; }
            }
            return best;
        }
        // Distance from the camera in metres (the depth buffer stores it squashed).
        float dist(vec2 uv) {
            float d = texture2D(tDepth, uv).x;
            return (near * far) / (far - d * (far - near));
        }
        bool body(vec2 uv) { return texture2D(tDiffuse, uv).a > 0.5; }
        bool stone(int i) { return i < ${STONE_COUNT}; }

        // 4x4 Bayer matrix: an ordered dither, the classic pixel-art way to fake transparency.
        float bayer(vec2 p) {
            vec2 q = mod(floor(p), 4.0);
            int i = int(q.x) + int(q.y) * 4;
            int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
            return (float(m[i]) + 0.5) / 16.0;
        }

        void main() {
            vec4 c = texture2D(tDiffuse, vUv);
            if (c.a > 0.5) {
                int idx = nearest(c.rgb);
                vec3 n = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
                float z = dist(vUv);
                bool line = false;
                vec2 offs[4] = vec2[4](vec2(texel.x, 0.0), vec2(-texel.x, 0.0), vec2(0.0, texel.y), vec2(0.0, -texel.y));
                for (int k = 0; k < 4; k++) {
                    vec2 uv2 = vUv + offs[k];
                    if (!body(uv2)) continue; // her silhouette gets the outline below, not an inner line
                    // Overlap: a part in front of this one (an arm over her body, her head over her chest).
                    // The line goes on the pixel BEHIND, so it hugs the front part like a drawn contour.
                    if (z - dist(uv2) > 0.012) line = true;
                    // Fold: the surface turns sharply (one side only, so the line stays 1 pixel wide).
                    if (k == 0 || k == 2) {
                        vec3 n2 = texture2D(tNormal, uv2).xyz * 2.0 - 1.0;
                        if (dot(n, n2) < 0.55) line = true;
                    }
                    // Colour change: where mauve meets stone, the mauve side gets a darker rim (visor, ears).
                    if (!stone(idx) && stone(nearest(texture2D(tDiffuse, uv2).rgb))) line = true;
                }
                gl_FragColor = vec4(palette[line ? darker[idx] : idx], 1.0);
                return;
            }
            // Just outside her: if any of the 4 neighbours is her, this pixel is outline.
            if (body(vUv + vec2(texel.x, 0.0)) || body(vUv - vec2(texel.x, 0.0)) ||
                body(vUv + vec2(0.0, texel.y)) || body(vUv - vec2(0.0, texel.y))) {
                gl_FragColor = vec4(palette[${PALETTE.length}], 1.0);
                return;
            }
            // Her floor shadow (faint alpha): solid pixels where the dither pattern says so, denser where darker.
            // The pattern is pinned to the desktop, not to her canvas: otherwise its dots ride up and down with her
            // bob, and the shadow looks attached to her even though its outline stays on the ground.
            if (c.a > 0.02 && c.a * 3.0 > bayer(gl_FragCoord.xy + vec2(0.0, ditherShift))) { gl_FragColor = vec4(shadow, 1.0); return; }
            gl_FragColor = vec4(0.0); // see-through
        }`,
};

/**
 * Builds the pixel-art pipeline for her renderer. `hide`: objects left out of the normals pass (her floor).
 * `setSize(n)` = sprite size in art pixels (square).
 */
export function createPixelLook(renderer, scene, camera, { hide = [] } = {}) {
    // No multisampling anywhere: hard, aliased edges are exactly what pixel art wants.
    const target = new THREE.WebGLRenderTarget(128, 128, { type: THREE.HalfFloatType, samples: 0 });
    const composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(1);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new OutputPass());
    const pixelate = new ShaderPass(PixelShader);
    composer.addPass(pixelate);
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
        rt.texture.minFilter = rt.texture.magFilter = THREE.NearestFilter;
    }

    // Normals + depth of her body, for the inner lines.
    const normals = new THREE.WebGLRenderTarget(128, 128, { samples: 0, depthTexture: new THREE.DepthTexture(128, 128) });
    normals.texture.minFilter = normals.texture.magFilter = THREE.NearestFilter;
    const normalMat = new THREE.MeshNormalMaterial();
    const u = pixelate.uniforms;
    u.tNormal.value = normals.texture;
    u.tDepth.value = normals.depthTexture;
    const clear = new THREE.Color();

    return {
        /** Dark mode: light grey dots under her instead of dark ones (a dark shadow vanishes on a dark desktop). */
        setShadowTone(glow) { u.shadow.value = screenColor(glow ? GLOW : SHADOW); },
        /** Her canvas was moved down by this many art pixels: keep the shadow's dither still on screen. */
        setDitherShift(px) { u.ditherShift.value = Math.round(px); },
        setSize(n) {
            composer.setSize(n, n);
            normals.setSize(n, n);
            u.texel.value.set(1 / n, 1 / n);
        },
        render() {
            // 1. normals pass: her body only, every surface drawn as its facing direction
            const shown = hide.map((o) => o.visible);
            hide.forEach((o) => { o.visible = false; });
            const alpha = renderer.getClearAlpha();
            renderer.getClearColor(clear);
            renderer.setClearColor(0x8080ff, 0); // "facing the camera", so empty pixels never look like folds
            scene.overrideMaterial = normalMat;
            renderer.setRenderTarget(normals);
            renderer.clear();
            renderer.render(scene, camera);
            scene.overrideMaterial = null;
            renderer.setRenderTarget(null);
            renderer.setClearColor(clear, alpha);
            hide.forEach((o, i) => { o.visible = shown[i]; });
            u.near.value = camera.near;
            u.far.value = camera.far;
            // 2–4. her toon-shaded body → tone mapping → pixel art, onto the screen
            composer.render();
        },
        dispose() {
            composer.dispose();
            normals.dispose();
            normalMat.dispose();
        },
    };
}
