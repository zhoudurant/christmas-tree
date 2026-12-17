import * as THREE from 'three';
import type { SimulationEvent, SnowPatchId, TreeSimulationState } from '../engine/types';
import type { GlbTreeAssembly } from './glbTreeLoader';
import { createSoftParticleSprite } from './textures';

interface SnowClump3D {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  baseScale: number;
  life: number;
  maxLife: number;
  landed: boolean;
}

interface Sparkle3D {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const MAX_CLUMPS = 280;
const AMBIENT_SNOW_COUNT = 260;
const SKY_STAR_COUNT = 220;
const BOKEH_COUNT = 28;
const MAX_SPARKLES = 130;

export class ParticleSystem3D {
  public readonly group = new THREE.Group();

  private readonly spriteTex: THREE.CanvasTexture;
  private readonly clumpsMesh: THREE.InstancedMesh;
  private readonly clumps: SnowClump3D[] = [];
  private nextClumpCursor = 0;

  private readonly ambientGeo: THREE.BufferGeometry;
  private readonly ambientMat: THREE.PointsMaterial;
  private readonly ambientPositions: Float32Array;
  private readonly ambientSpeeds: Float32Array;
  private readonly ambientPhases: Float32Array;

  private readonly skyStarsMat: THREE.PointsMaterial;
  private readonly bokehMat: THREE.PointsMaterial;

  private readonly sparkleGeo: THREE.BufferGeometry;
  private readonly sparkleMat: THREE.PointsMaterial;
  private readonly sparklePositions: Float32Array;
  private readonly sparkles: Sparkle3D[] = [];
  private nextSparkleCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    this.spriteTex = createSoftParticleSprite();

    // 1. 3D Physics-Driven Shaken Snow Clumps (InstancedMesh of organic snow chunks)
    const clumpGeo = new THREE.IcosahedronGeometry(0.068, 1);
    const clumpMat = new THREE.MeshStandardMaterial({
      color: '#f4f9ff',
      roughness: 0.62,
      metalness: 0.0,
    });
    this.geometries.push(clumpGeo);
    this.materials.push(clumpMat);

    this.clumpsMesh = new THREE.InstancedMesh(clumpGeo, clumpMat, MAX_CLUMPS);
    this.clumpsMesh.frustumCulled = false;
    for (let i = 0; i < MAX_CLUMPS; i++) {
      this.clumps.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        baseScale: 1,
        life: 0,
        maxLife: 1,
        landed: false,
      });
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.clumpsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.clumpsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.clumpsMesh);

    // 2. 3D Ambient Winter Snowfall spanning foreground & background depth
    this.ambientPositions = new Float32Array(AMBIENT_SNOW_COUNT * 3);
    this.ambientSpeeds = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientPhases = new Float32Array(AMBIENT_SNOW_COUNT);
    for (let i = 0; i < AMBIENT_SNOW_COUNT; i++) {
      this.ambientPositions[i * 3] = (Math.random() - 0.5) * 18;
      this.ambientPositions[i * 3 + 1] = Math.random() * 13;
      this.ambientPositions[i * 3 + 2] = (Math.random() - 0.42) * 14;
      this.ambientSpeeds[i] = 0.55 + Math.random() * 0.95;
      this.ambientPhases[i] = Math.random() * Math.PI * 2;
    }
    this.ambientGeo = new THREE.BufferGeometry();
    this.ambientGeo.setAttribute('position', new THREE.BufferAttribute(this.ambientPositions, 3));
    this.ambientMat = new THREE.PointsMaterial({
      color: '#f4f9ff',
      map: this.spriteTex,
      size: 0.14,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.geometries.push(this.ambientGeo);
    this.materials.push(this.ambientMat);
    this.group.add(new THREE.Points(this.ambientGeo, this.ambientMat));

    // 3. 3D Night Sky Starfield arching over upper dome
    const starPositions = new Float32Array(SKY_STAR_COUNT * 3);
    for (let i = 0; i < SKY_STAR_COUNT; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      const r = 24 + Math.random() * 10;
      starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      starPositions[i * 3 + 1] = Math.cos(phi) * r + 1.5;
      starPositions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.skyStarsMat = new THREE.PointsMaterial({
      color: '#fff6da',
      map: this.spriteTex,
      size: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(starGeo);
    this.materials.push(this.skyStarsMat);
    this.group.add(new THREE.Points(starGeo, this.skyStarsMat));

    // 4. 3D Distant Warm Holiday Bokeh Orbs behind the tree
    const bokehPositions = new Float32Array(BOKEH_COUNT * 3);
    for (let i = 0; i < BOKEH_COUNT; i++) {
      bokehPositions[i * 3] = (Math.random() - 0.5) * 20;
      bokehPositions[i * 3 + 1] = 1.2 + Math.random() * 9.5;
      bokehPositions[i * 3 + 2] = -6.5 - Math.random() * 8.5;
    }
    const bokehGeo = new THREE.BufferGeometry();
    bokehGeo.setAttribute('position', new THREE.BufferAttribute(bokehPositions, 3));
    this.bokehMat = new THREE.PointsMaterial({
      color: '#ffcf76',
      map: this.spriteTex,
      size: 1.65,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(bokehGeo);
    this.materials.push(this.bokehMat);
    this.group.add(new THREE.Points(bokehGeo, this.bokehMat));

    // 5. 3D Celebratory Rising Golden Stardust Motes
    this.sparklePositions = new Float32Array(MAX_SPARKLES * 3);
    for (let i = 0; i < MAX_SPARKLES; i++) {
      this.sparkles.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
      });
      this.sparklePositions[i * 3 + 1] = -50;
    }
    this.sparkleGeo = new THREE.BufferGeometry();
    this.sparkleGeo.setAttribute('position', new THREE.BufferAttribute(this.sparklePositions, 3));
    this.sparkleMat = new THREE.PointsMaterial({
      color: '#ffe38e',
      map: this.spriteTex,
      size: 0.24,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(this.sparkleGeo);
    this.materials.push(this.sparkleMat);
    this.group.add(new THREE.Points(this.sparkleGeo, this.sparkleMat));
  }

  public getActiveClumpCount(): number {
    let n = 0;
    for (const c of this.clumps) {
      if (c.active) n++;
    }
    return n;
  }

  public reset(): void {
    for (let i = 0; i < MAX_CLUMPS; i++) {
      const c = this.clumps[i];
      if (!c) continue;
      c.active = false;
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.clumpsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.clumpsMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_SPARKLES; i++) {
      const s = this.sparkles[i];
      if (!s) continue;
      s.active = false;
      this.sparklePositions[i * 3 + 1] = -50;
    }
    const attr = this.sparkleGeo.attributes.position as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  public ingestEvents(
    events: readonly SimulationEvent[],
    assembly: GlbTreeAssembly,
  ): void {
    const { snowSurfaceSamples, landmarks } = assembly;

    for (const ev of events) {
      if (ev.kind === 'snow_burst') {
        const samples = snowSurfaceSamples.get(ev.patchId);
        if (samples && samples.length > 0) {
          this.spawnClumpsFromSurfaceSamples(samples, ev.intensity, ev.lateralVelocity * 0.015);
        } else {
          this.spawnClumpsFromFallback(ev.patchId, landmarks, ev.intensity, ev.lateralVelocity * 0.015);
        }
      } else if (ev.kind === 'snow_cleared') {
        this.spawnSparklesAt(landmarks.signCenter, 1.9, 24, 0);
      } else if (ev.kind === 'circuit_garland') {
        this.spawnSparklesAt(
          new THREE.Vector3(landmarks.treeAxisX, landmarks.treeHeight * 0.62, landmarks.treeAxisZ + 0.5),
          1.7,
          20,
          0,
        );
      } else if (ev.kind === 'circuit_marquee') {
        this.spawnSparklesAt(landmarks.signCenter, 1.6, 22, 0);
      } else if (ev.kind === 'circuit_pavilion') {
        this.spawnSparklesAt(landmarks.archCenter, 1.6, 20, 0);
      } else if (ev.kind === 'circuit_star') {
        this.spawnSparklesAt(landmarks.starCenter, 1.2, 24, 0);
      } else if (ev.kind === 'fully_lit') {
        this.spawnSparklesAt(landmarks.starCenter, 1.3, 28, 0);
        this.spawnSparklesAt(landmarks.signCenter, 2.0, 24, 0);
        this.spawnSparklesAt(landmarks.bearCenter, 1.1, 14, 0);
      } else if (ev.kind === 'sparkle_burst') {
        this.spawnSparklesAt(
          new THREE.Vector3(landmarks.treeAxisX, landmarks.treeHeight * 0.58, landmarks.treeAxisZ + 0.4),
          2.1,
          Math.round(8 + ev.intensity * 12),
          ev.lateralVelocity * 0.01,
        );
      }
    }
  }

  public update(dt: number, state: TreeSimulationState, treeAxisX = -0.88): void {
    const t = state.elapsedTime;

    // 1. Night stars & bokeh visibility
    const starVis = Math.max(0, Math.min(1, (state.skyNightProgress - 0.14) / 0.66));
    this.skyStarsMat.opacity = starVis * (0.76 + 0.16 * Math.sin(t * 2.1));
    this.bokehMat.opacity = state.lightCharge * (0.28 + 0.06 * Math.sin(t * 1.4));

    // 2. Ambient 3D snowfall
    this.ambientMat.opacity = 0.42 + state.snowRemaining * 0.36;
    const windX = state.swayVelocity * 0.018;
    for (let i = 0; i < AMBIENT_SNOW_COUNT; i++) {
      const phase = (this.ambientPhases[i] ?? 0) + dt * 1.35;
      this.ambientPhases[i] = phase;
      const speed = this.ambientSpeeds[i] ?? 0.8;

      let x = (this.ambientPositions[i * 3] ?? 0) + (Math.sin(phase) * 0.32 + windX) * dt;
      let y = (this.ambientPositions[i * 3 + 1] ?? 0) - speed * dt;
      let z = (this.ambientPositions[i * 3 + 2] ?? 0) + Math.cos(phase * 0.8) * 0.18 * dt;

      if (y < -0.5) {
        y = 12.2;
        x = (Math.random() - 0.5) * 18;
        z = (Math.random() - 0.42) * 14;
      }
      if (x < -9.5) x = 9.5;
      if (x > 9.5) x = -9.5;

      this.ambientPositions[i * 3] = x;
      this.ambientPositions[i * 3 + 1] = y;
      this.ambientPositions[i * 3 + 2] = z;
    }
    (this.ambientGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 3. Physics-driven 3D shaken snow clumps
    let clumpsDirty = false;
    for (let i = 0; i < MAX_CLUMPS; i++) {
      const c = this.clumps[i];
      if (!c || !c.active) continue;
      clumpsDirty = true;
      c.life += dt;
      if (c.life >= c.maxLife) {
        c.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.clumpsMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      if (!c.landed) {
        c.vel.y -= 7.8 * dt;
        c.vel.x *= Math.max(0, 1 - 1.1 * dt);
        c.vel.z *= Math.max(0, 1 - 1.1 * dt);
        c.pos.addScaledVector(c.vel, dt);
        c.rot.x += c.rotVel.x * dt;
        c.rot.y += c.rotVel.y * dt;
        c.rot.z += c.rotVel.z * dt;

        // Land gently on circular snowy plaza deck (radius ~4.35 centered at origin)
        const onPlaza = c.pos.x * c.pos.x + c.pos.z * c.pos.z <= 4.35 * 4.35;
        if (onPlaza && c.pos.y <= 0.04) {
          c.pos.y = 0.03;
          c.vel.set(0, 0, 0);
          c.landed = true;
          c.life = Math.max(c.life, c.maxLife - 0.85);
        } else if (c.pos.y < -1.8) {
          c.active = false;
          this.dummy.position.set(0, -50, 0);
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.clumpsMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
      }

      const fade = Math.max(0, 1 - Math.max(0, (c.life - c.maxLife * 0.62) / (c.maxLife * 0.38)));
      const s = Math.max(0.001, c.baseScale * fade);
      this.dummy.position.copy(c.pos);
      this.dummy.rotation.copy(c.rot);
      if (c.landed) {
        this.dummy.scale.set(s * 1.45, s * 0.42, s * 1.45);
      } else {
        this.dummy.scale.setScalar(s);
      }
      this.dummy.updateMatrix();
      this.clumpsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (clumpsDirty) {
      this.clumpsMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Celebratory golden stardust drifting up around the illuminated tree
    if (state.phase === 'lit_complete' && Math.random() < dt * 11) {
      this.spawnSparklesAt(
        new THREE.Vector3(treeAxisX + (Math.random() - 0.5) * 3.4, 1.4 + Math.random() * 6.4, (Math.random() - 0.5) * 2.6),
        0.5,
        1,
        0,
      );
    }

    let sparklesDirty = false;
    for (let i = 0; i < MAX_SPARKLES; i++) {
      const sp = this.sparkles[i];
      if (!sp || !sp.active) continue;
      sparklesDirty = true;
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        sp.active = false;
        this.sparklePositions[i * 3 + 1] = -50;
        continue;
      }
      sp.pos.addScaledVector(sp.vel, dt);
      sp.vel.x *= Math.max(0, 1 - 1.1 * dt);
      sp.vel.z *= Math.max(0, 1 - 1.1 * dt);
      this.sparklePositions[i * 3] = sp.pos.x;
      this.sparklePositions[i * 3 + 1] = sp.pos.y;
      this.sparklePositions[i * 3 + 2] = sp.pos.z;
    }
    if (sparklesDirty) {
      (this.sparkleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.spriteTex.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private spawnClumpsFromSurfaceSamples(
    samples: readonly THREE.Vector3[],
    intensity: number,
    lateralSpeedX: number,
  ): void {
    const count = Math.max(2, Math.round(3 + intensity * 6));
    for (let i = 0; i < count; i++) {
      const c = this.clumps[this.nextClumpCursor];
      this.nextClumpCursor = (this.nextClumpCursor + 1) % MAX_CLUMPS;
      const pt = samples[Math.floor(Math.random() * samples.length)];
      if (!c || !pt) continue;

      c.active = true;
      c.landed = false;
      c.life = 0;
      c.maxLife = 1.65 + Math.random() * 1.15;
      c.baseScale = 0.42 + Math.random() * 0.9;

      c.pos.set(
        pt.x + (Math.random() - 0.5) * 0.16,
        pt.y + 0.04 + Math.random() * 0.08,
        pt.z + (Math.random() - 0.5) * 0.16,
      );
      c.vel.set(
        lateralSpeedX * (0.65 + Math.random() * 0.7) + (Math.random() - 0.5) * 1.7,
        0.5 + Math.random() * 1.2,
        0.3 + Math.random() * 1.35,
      );
      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.rotVel.set((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6);
    }
  }

  private spawnClumpsFromFallback(
    patchId: SnowPatchId,
    landmarks: GlbTreeAssembly['landmarks'],
    intensity: number,
    lateralSpeedX: number,
  ): void {
    const fallbackOrigin =
      patchId === 'bear_hat_box'
        ? landmarks.bearCenter
        : patchId === 'star_cap'
          ? landmarks.starCenter
          : landmarks.signCenter;
    this.spawnClumpsFromSurfaceSamples([fallbackOrigin], intensity, lateralSpeedX);
  }

  private spawnSparklesAt(
    origin: THREE.Vector3,
    spread: number,
    count: number,
    lateralSpeedX: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const sp = this.sparkles[this.nextSparkleCursor];
      this.nextSparkleCursor = (this.nextSparkleCursor + 1) % MAX_SPARKLES;
      if (!sp) continue;

      sp.active = true;
      sp.life = 0;
      sp.maxLife = 1.1 + Math.random() * 1.1;
      sp.pos.set(
        origin.x + (Math.random() - 0.5) * spread * 1.5,
        origin.y + (Math.random() - 0.5) * spread * 0.8,
        origin.z + (Math.random() - 0.5) * spread,
      );
      sp.vel.set(
        lateralSpeedX + (Math.random() - 0.5) * 0.8,
        0.65 + Math.random() * 1.15,
        (Math.random() - 0.5) * 0.75,
      );
    }
  }
}
