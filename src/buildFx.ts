/**
 * The motions of a module landing or being demolished, the event list the scene and the camera
 * read, and the "someone built" toast line (plan 012 D.1, D.2). Pure.
 */
import type { BuildKind, PlacedModule } from '../shared/build';
import { moduleName, withObjectParticle } from './modules';

export interface Pose {
  dy: number;
  scale: number;
}

/** A new module starts this high (world units) and falls. */
export const DROP_HEIGHT = 2.2;
export const DROP_MS = 280;
/** The fall plus the scale punch after touching down. */
export const LAND_MS = 560;
export const LAND_PUNCH = 1.12;
export const SINK_MS = 700;
export const SINK_DEPTH = 1;
/** Events stay in the list this long (ms): longer than any motion. */
export const FX_KEEP_MS = 1500;

/** The pose `ms` after a module landed: gravity down, then a punch. Writes `out` and returns it. */
export function landPose(ms: number, out: Pose, reduced = false): Pose {
  out.scale = 1;
  if (reduced) out.dy = 0;
  else if (ms <= 0) out.dy = DROP_HEIGHT;
  else if (ms < DROP_MS) out.dy = DROP_HEIGHT * (1 - (ms / DROP_MS) ** 2);
  else {
    out.dy = 0;
    if (ms < LAND_MS) out.scale = 1 + (LAND_PUNCH - 1) * Math.sin((Math.PI * (ms - DROP_MS)) / (LAND_MS - DROP_MS));
  }
  return out;
}

/**
 * The pose `ms` after a demolish: it shrinks and sinks (ease-in). Gone (`scale` 0) from `SINK_MS`, or at
 * once with `reduced` (`prefers-reduced-motion`).
 */
export function sinkPose(ms: number, out: Pose, reduced = false): Pose {
  if (reduced) {
    out.dy = -SINK_DEPTH;
    out.scale = 0;
  } else if (ms <= 0) {
    out.dy = 0;
    out.scale = 1;
  } else if (ms >= SINK_MS) {
    out.dy = -SINK_DEPTH;
    out.scale = 0;
  } else {
    const u = ms / SINK_MS;
    out.dy = -SINK_DEPTH * u * u;
    out.scale = 1 - u * u;
  }
  return out;
}

/**
 * Where module `id` stands at `now`: moved by its newest event still in `events`, at rest (`dy` 0,
 * `scale` 1) when it has none. A motion trimmed by `pushBuildFx` (the tab was hidden mid-landing)
 * thus never leaves a module half-way (Codex #176). Writes into `out`.
 */
export function moverPose(events: readonly BuildFx[], id: string, now: number, reduced: boolean, out: Pose): Pose {
  let latest: BuildFx | null = null;
  for (const f of events) if (f.module.id === id && (latest === null || f.seq > latest.seq)) latest = f;
  if (latest === null) {
    out.dy = 0;
    out.scale = 1;
    return out;
  }
  return latest.type === 'land' ? landPose(now - latest.at, out, reduced) : sinkPose(now - latest.at, out, reduced);
}

export interface BuildFx {
  seq: number;
  type: 'land' | 'sink';
  module: PlacedModule;
  mine: boolean;
  /** `performance.now()` of the message. */
  at: number;
}

/** Appends an event with the next `seq` (monotonic, kept past trimming) and drops the ones done playing. */
export function pushBuildFx(
  list: readonly BuildFx[],
  e: Pick<BuildFx, 'type' | 'module' | 'mine'>,
  now: number,
): readonly BuildFx[] {
  const seq = (list.length > 0 ? list[list.length - 1]!.seq : 0) + 1;
  return [...list.filter((f) => now - f.at < FX_KEEP_MS), { ...e, seq, at: now }];
}

/** The events of `next` newer than anything in `prev`. */
export function newFx(prev: readonly BuildFx[], next: readonly BuildFx[]): BuildFx[] {
  const last = prev.reduce((m, f) => Math.max(m, f.seq), 0);
  return next.filter((f) => f.seq > last);
}

export interface PresenceLine {
  verb: 'built' | 'demolished';
  kind: BuildKind | null;
  count: number;
}

/** One more of the same verb while the toast is still up merges into it; anything else starts over. */
export function mergePresence(
  prev: PresenceLine | null,
  verb: PresenceLine['verb'],
  kind: BuildKind,
  _now: number,
  showing: boolean,
): PresenceLine {
  if (showing && prev && prev.verb === verb)
    return { verb, kind: prev.kind === kind ? kind : null, count: prev.count + 1 };
  return { verb, kind, count: 1 };
}

/** `누군가 통신탑을 지었어요` / `누군가 통신탑 2개를 지었어요` / `누군가 모듈 3개를 지었어요`. */
export function presenceText(p: PresenceLine): string {
  const did = p.verb === 'built' ? '지었어요' : '철거했어요';
  if (p.count === 1 && p.kind) return `누군가 ${withObjectParticle(moduleName(p.kind))} ${did}`;
  return `누군가 ${p.kind ? moduleName(p.kind) : '모듈'} ${p.count}개를 ${did}`;
}
