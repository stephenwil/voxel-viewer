import * as THREE from 'three';

/** Shared by every layer material: the voxel width and grid origin. */
const sharedUniforms = {
  uWidth: { value: 0.4 },
  uOrigin: { value: new THREE.Vector2(0, 0) },
};

export function setGridUniforms(width: number, originX: number, originY: number): void {
  sharedUniforms.uWidth.value = width;
  sharedUniforms.uOrigin.value.set(originX, originY);
}

/**
 * Standard lighting plus voxel grid lines drawn in the fragment shader, so a
 * merged rectangle still shows every voxel. z0..z1 is the layer's Z range.
 */
export function makeVoxelMaterial(z0: number, z1: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 });
  const layerUniforms = { uZ0: { value: z0 }, uZ1: { value: z1 } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWidth = sharedUniforms.uWidth;
    shader.uniforms.uOrigin = sharedUniforms.uOrigin;
    shader.uniforms.uZ0 = layerUniforms.uZ0;
    shader.uniforms.uZ1 = layerUniforms.uZ1;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocalPos;\nvarying vec3 vLocalNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocalPos = position;\nvLocalNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', [
        '#include <common>',
        'varying vec3 vLocalPos;',
        'varying vec3 vLocalNormal;',
        'uniform float uWidth;',
        'uniform vec2 uOrigin;',
        'uniform float uZ0;',
        'uniform float uZ1;',
        'float voxelLine(float d, float fw) {',
        '  return 1.0 - smoothstep(0.06 - fw, 0.06 + fw, d);',
        '}',
      ].join('\n'))
      .replace('#include <color_fragment>', [
        '#include <color_fragment>',
        '{',
        '  vec2 cell = vec2(vLocalPos.x - uOrigin.x, -vLocalPos.z - uOrigin.y) / uWidth;',
        '  vec2 fw = fwidth(cell);',
        '  vec2 fr = fract(cell);',
        '  vec2 d = min(fr, 1.0 - fr);',
        '  float lineX = voxelLine(d.x, fw.x);',
        '  float lineY = voxelLine(d.y, fw.y);',
        '  float dz = min(vLocalPos.y - uZ0, uZ1 - vLocalPos.y) / uWidth;',
        '  float fwz = fwidth(vLocalPos.y) / uWidth;',
        '  float lineZ = voxelLine(dz, fwz);',
        '  vec3 n = abs(vLocalNormal);',
        '  float line = n.y > 0.5 ? max(lineX, lineY) : (n.x > 0.5 ? max(lineY, lineZ) : max(lineX, lineZ));',
        '  float fade = 1.0 - smoothstep(0.25, 0.5, max(max(fw.x, fw.y), fwz));',
        '  diffuseColor.rgb *= 1.0 - 0.45 * line * fade;',
        '}',
      ].join('\n'));
  };
  return material;
}

/*
 * Ghosts: faint see-through voxels for the parts of the model that are hidden.
 * Many ghost layers stacked up would add up to nearly solid, so they draw in
 * two passes: a depth-only pass, then one tint only on the nearest ghost
 * surface (depth equal). Both are pushed back slightly so a ghost never tints
 * a shown voxel's surface that sits in the same place.
 */
const ghostOffset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

/** The ghost depth pass: writes depth, no colour. */
export function makeGhostDepthMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ colorWrite: false, ...ghostOffset });
}

/** The ghost tint pass: 12% of the voxel colour on the nearest ghost surface. */
export function makeGhostMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.12, depthWrite: false, depthFunc: THREE.EqualDepth, ...ghostOffset,
  });
}
