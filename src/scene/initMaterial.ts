import type { MeshStandardMaterial } from 'three';

const METALNESS = 0.3;
const ROUGHNESS = 0.7;

/** Material setup done once; `feel` owns emissive from here on. */
export function initMaterial(m: MeshStandardMaterial) {
  m.metalness = METALNESS;
  m.roughness = ROUGHNESS;
  m.emissive.set(0x000000);
  m.emissiveIntensity = 0;
}
