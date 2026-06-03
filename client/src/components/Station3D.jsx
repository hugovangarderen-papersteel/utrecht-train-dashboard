import { useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, RoundedBox, Html } from '@react-three/drei';
import * as THREE from 'three';
import { formatTime } from '../format.js';

// ===========================================================================
// 3D model of Utrecht Centraal at its REAL scale: 16 platform tracks across 8
// island platforms, with the station's actual (gapped) spoor numbering and 4
// terminal "kopsporen".
//
// Trains are placed on the PHYSICAL track that matches their real `actualTrack`
// (spoor), and the animation runs on the REAL TIMETABLE: a departing train
// waits at the platform and pulls out exactly at its actual departure time;
// arrivals roll in at their actual arrival time. So what you see on the model
// matches the wall clock and the boards.
// ===========================================================================

// ---- Real Utrecht Centraal layout -----------------------------------------
const PLATFORMS = [
  { tracks: [1, 2] },
  { tracks: [3, 4] },
  { tracks: [5, 7] },
  { tracks: [8, 9] },
  { tracks: [11, 12] },
  { tracks: [14, 15] },
  { tracks: [18, 19] },
  { tracks: [20, 21] },
];
const TERMINAL = new Set([1, 2, 20, 21]); // kopsporen (reverse out)

const ISLAND_SPACING = 9;
const TRACK_OFFSET = 2.6;
const HALL_LEN = 94;
const ARRIVE_DIST = 46;
const COLUMN_TOP = 7.5;
const VAULT_RISE = 5.5;

// ---- Animation timing (milliseconds of real wall-clock) -------------------
const ARRIVE_MS = 5000; // slide-in duration
const DEPART_MS = 6000; // slide-out duration
const WAIT_MAX_MS = 6 * 60 * 1000; // show a departure at most 6 min before it leaves
const ARR_DWELL_MS = 60 * 1000; // how long an arrival lingers after pulling in

const platformX = (i) => (i - (PLATFORMS.length - 1) / 2) * ISLAND_SPACING;

const TRACKDEFS = (() => {
  const defs = [];
  let slot = 0;
  PLATFORMS.forEach((p, i) => {
    const px = platformX(i);
    p.tracks.forEach((num, side) => {
      const x = px + (side === 0 ? -TRACK_OFFSET : TRACK_OFFSET);
      const terminal = TERMINAL.has(num);
      defs.push({
        x,
        number: num,
        terminal,
        flow: terminal ? 1 : slot % 2 === 0 ? 1 : -1,
        slot,
      });
      slot++;
    });
  });
  return defs;
})();
const MODEL_TRACKS = new Set(TRACKDEFS.map((d) => d.number));

// ---- Train design specs per NS train category ------------------------------
const TYPE_SPECS = {
  IC: { body: '#ffd21e', stripe: '#1b4ea0', roof: '#e8eef5', cars: 4, carLen: 5.2, nose: 'round' },
  ICD: { body: '#ffd21e', stripe: '#d2122e', roof: '#e8eef5', cars: 5, carLen: 5.4, nose: 'sleek' },
  SPR: { body: '#ffd21e', stripe: '#1b4ea0', roof: '#cfd8e3', cars: 3, carLen: 4.4, nose: 'box' },
  ICE: { body: '#f3f5f8', stripe: '#e2001a', roof: '#dfe6ee', cars: 5, carLen: 5.6, nose: 'point' },
};
const DEFAULT_SPEC = { body: '#c9d2dc', stripe: '#2a3340', roof: '#dfe6ee', cars: 4, carLen: 5.0, nose: 'round' };
const specFor = (cat) => TYPE_SPECS[cat] || DEFAULT_SPEC;

// ---- A single carriage -----------------------------------------------------
function Carriage({ length, spec, lead }) {
  const w = 2.0;
  const h = 2.4;
  const yBase = 1.35;
  return (
    <group>
      <RoundedBox args={[w, h, length]} radius={0.3} smoothness={4} position={[0, yBase, 0]} castShadow>
        <meshStandardMaterial color={spec.body} metalness={0.25} roughness={0.45} />
      </RoundedBox>
      <mesh position={[0, yBase + 0.42, 0]}>
        <boxGeometry args={[w + 0.06, 0.66, length * 0.86]} />
        <meshStandardMaterial color="#0b1018" metalness={0.6} roughness={0.15} emissive="#0a1d3a" emissiveIntensity={0.45} />
      </mesh>
      <mesh position={[0, yBase - 0.18, 0]}>
        <boxGeometry args={[w + 0.05, 0.24, length * 0.95]} />
        <meshStandardMaterial color={spec.stripe} metalness={0.3} roughness={0.5} />
      </mesh>
      <mesh position={[0, yBase + h / 2 - 0.06, 0]}>
        <boxGeometry args={[w * 0.78, 0.2, length * 0.96]} />
        <meshStandardMaterial color={spec.roof} metalness={0.2} roughness={0.7} />
      </mesh>
      {[length * 0.3, -length * 0.3].map((z, i) => (
        <mesh key={i} position={[0, 0.4, z]}>
          <boxGeometry args={[w * 0.92, 0.5, 1.2]} />
          <meshStandardMaterial color="#0f141b" metalness={0.5} roughness={0.5} />
        </mesh>
      ))}
      {lead && <Nose spec={spec} w={w} h={h} yBase={yBase} length={length} />}
    </group>
  );
}

function Nose({ spec, w, h, yBase, length }) {
  const zFront = length / 2;
  return (
    <group position={[0, yBase, zFront]}>
      {spec.nose === 'point' ? (
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.7]} castShadow>
          <coneGeometry args={[w * 0.5, 1.9, 24]} />
          <meshStandardMaterial color={spec.body} metalness={0.3} roughness={0.4} />
        </mesh>
      ) : (
        <RoundedBox
          args={[w * 0.92, h * 0.86, spec.nose === 'sleek' ? 1.4 : 1.0]}
          radius={0.32}
          smoothness={4}
          position={[0, -0.05, 0.45]}
          castShadow
        >
          <meshStandardMaterial color={spec.body} metalness={0.25} roughness={0.45} />
        </RoundedBox>
      )}
      <mesh position={[0, 0.5, 0.62]}>
        <boxGeometry args={[w * 0.68, 0.5, 0.18]} />
        <meshStandardMaterial color="#0b1018" metalness={0.6} roughness={0.15} />
      </mesh>
      {[-0.55, 0.55].map((x, i) => (
        <mesh key={i} position={[x, -0.5, 0.78]}>
          <sphereGeometry args={[0.14, 16, 16]} />
          <meshStandardMaterial color="#fff6d8" emissive="#fff0b0" emissiveIntensity={2.2} />
        </mesh>
      ))}
    </group>
  );
}

function TrainBody({ spec }) {
  const gap = 0.5;
  const n = spec.cars;
  const total = n * spec.carLen + (n - 1) * gap;
  const front = total / 2 - spec.carLen / 2;
  return (
    <group>
      {Array.from({ length: n }).map((_, i) => (
        <group key={i} position={[0, 0, front - i * (spec.carLen + gap)]}>
          <Carriage length={spec.carLen} spec={spec} lead={i === 0} />
        </group>
      ))}
    </group>
  );
}

const easeOut = (p) => 1 - (1 - p) * (1 - p);
const easeIn = (p) => p * p;
const lerp = THREE.MathUtils.lerp;

// ---- The timetable-driven occupant resolver for one track -----------------
// Given the track's sorted departure/arrival events and the current time,
// decide what (if anything) is on the track and where it is along Z.
function resolveOccupant(now, events, inZ, outZ) {
  const deps = events?.deps || [];
  const arrs = events?.arrs || [];

  // 1) Departures take priority — a train waits, then leaves on time.
  for (let i = 0; i < deps.length; i++) {
    const tDep = deps[i].t;
    if (now >= tDep + DEPART_MS) continue; // already gone
    if (now >= tDep) {
      const p = (now - tDep) / DEPART_MS; // leaving exactly at its real time
      return { visible: true, z: lerp(0, outZ, easeIn(p)), data: deps[i].data, status: 'Departing', phaseKey: 'dep-go' };
    }
    // Not yet departed. Show it waiting from when it became "next" (previous
    // train cleared) but no earlier than WAIT_MAX before its departure.
    const becameNext = i > 0 ? deps[i - 1].t + DEPART_MS : -Infinity;
    const waitStart = Math.max(becameNext, tDep - WAIT_MAX_MS);
    if (now >= waitStart) {
      if (now < waitStart + ARRIVE_MS) {
        const p = (now - waitStart) / ARRIVE_MS;
        return { visible: true, z: lerp(inZ, 0, easeOut(p)), data: deps[i].data, status: 'Arriving', phaseKey: 'dep-in' };
      }
      const mins = Math.max(0, Math.ceil((tDep - now) / 60000));
      return {
        visible: true,
        z: 0,
        data: deps[i].data,
        status: mins > 0 ? `Departs in ${mins} min` : 'Departing',
        phaseKey: `dep-wait-${mins}`,
      };
    }
    break; // this departure isn't due to show yet → let an arrival fill the gap
  }

  // 2) Arrivals fill the gaps, rolling in at their real arrival time.
  for (let i = 0; i < arrs.length; i++) {
    const tArr = arrs[i].t;
    if (now >= tArr + ARR_DWELL_MS) continue;
    if (now >= tArr - ARRIVE_MS) {
      if (now < tArr) {
        const p = (now - (tArr - ARRIVE_MS)) / ARRIVE_MS;
        return { visible: true, z: lerp(inZ, 0, easeOut(p)), data: arrs[i].data, status: 'Arriving', arrival: true, phaseKey: 'arr-in' };
      }
      return { visible: true, z: 0, data: arrs[i].data, status: 'Arrived', arrival: true, phaseKey: 'arr-dwell' };
    }
    break;
  }

  return { visible: false, z: 0, data: null, phaseKey: 'empty' };
}

// ---- One track's animated train -------------------------------------------
function AnimatedTrain({ def, events }) {
  const group = useRef();
  const evRef = useRef(events);
  evRef.current = events;

  const inZ = -ARRIVE_DIST;
  const outZ = def.terminal ? -ARRIVE_DIST : ARRIVE_DIST;
  const yaw = def.terminal ? 0 : def.flow > 0 ? 0 : Math.PI;

  const lastKey = useRef('');
  const [view, setView] = useState({ data: null, status: '', arrival: false });

  useFrame(() => {
    if (!group.current) return;
    const r = resolveOccupant(Date.now(), evRef.current, inZ, outZ);
    group.current.visible = r.visible;
    group.current.position.z = r.z;
    if (r.phaseKey !== lastKey.current) {
      lastKey.current = r.phaseKey;
      setView({ data: r.data, status: r.status || '', arrival: Boolean(r.arrival) });
    }
  });

  const train = view.data;
  const spec = specFor(train?.category);
  const dirWord = view.arrival ? 'From' : 'To';
  const statusClass = /Departing/.test(view.status)
    ? 'go'
    : /Arriv/.test(view.status)
      ? 'in'
      : 'idle';

  return (
    <group position={[def.x, 0, 0]} rotation={[0, yaw, 0]}>
      <group ref={group} visible={false}>
        <TrainBody spec={spec} />
        {train && (
          <Html position={[0, 4.6, 0]} center distanceFactor={30} style={{ pointerEvents: 'none' }} zIndexRange={[20, 0]}>
            <div className={`t3d-card${train.cancelled ? ' t3d-card--cancel' : ''}`}>
              <div className="t3d-card__top">
                <span className="t3d-type" style={{ background: spec.body, color: '#16202b' }}>
                  {train.category || 'IC'}
                </span>
                <span className={`t3d-status t3d-status--${statusClass}`}>
                  {train.cancelled ? 'cancelled' : view.status}
                </span>
              </div>
              <div className="t3d-dest">
                <span className="t3d-dir">{dirWord}</span>
                {train.place || '—'}
              </div>
              <div className="t3d-meta">
                <span className="t3d-time">{formatTime(train.plannedDateTime)}</span>
                {train.delayMinutes > 0 && !train.cancelled && <span className="t3d-delay">+{train.delayMinutes}</span>}
                <span className="t3d-track">spoor {def.number}</span>
              </div>
            </div>
          </Html>
        )}
      </group>
    </group>
  );
}

// ---- Rails + ballast (+ buffer stop for terminal tracks) ------------------
function Track({ def }) {
  return (
    <group position={[def.x, 0, 0]}>
      <mesh position={[0, 0.02, 0]}>
        <boxGeometry args={[2.0, 0.08, HALL_LEN + 16]} />
        <meshStandardMaterial color="#1a2029" roughness={1} />
      </mesh>
      {[-0.72, 0.72].map((rx, i) => (
        <mesh key={i} position={[rx, 0.12, 0]}>
          <boxGeometry args={[0.12, 0.16, HALL_LEN + 16]} />
          <meshStandardMaterial color="#9aa7b5" metalness={0.9} roughness={0.35} />
        </mesh>
      ))}
      {def.terminal && (
        <mesh position={[0, 0.5, HALL_LEN / 2 - 2]} castShadow>
          <boxGeometry args={[1.9, 1.0, 1.0]} />
          <meshStandardMaterial color="#d2122e" metalness={0.3} roughness={0.6} emissive="#3a0008" emissiveIntensity={0.4} />
        </mesh>
      )}
    </group>
  );
}

function Platform({ x, tracks }) {
  return (
    <group position={[x, 0, 0]}>
      <mesh receiveShadow position={[0, 0.35, 0]}>
        <boxGeometry args={[2.6, 0.7, HALL_LEN]} />
        <meshStandardMaterial color="#2b333d" roughness={0.9} />
      </mesh>
      {[-1.2, 1.2].map((ex, i) => (
        <mesh key={i} position={[ex, 0.71, 0]}>
          <boxGeometry args={[0.18, 0.04, HALL_LEN]} />
          <meshStandardMaterial color="#ffd21e" emissive="#5a4400" emissiveIntensity={0.3} />
        </mesh>
      ))}
      {[-HALL_LEN / 2 + 4, HALL_LEN / 2 - 4].map((z, i) => (
        <Html key={i} position={[0, 1.5, z]} center distanceFactor={34} style={{ pointerEvents: 'none' }}>
          <div className="t3d-platform">
            <b>{tracks[0]}</b>
            <span>·</span>
            <b>{tracks[1]}</b>
          </div>
        </Html>
      ))}
    </group>
  );
}

function VaultArch({ cx, z, span, segs = 11 }) {
  const segments = useMemo(() => {
    const half = span / 2;
    const y = (lx) => COLUMN_TOP + VAULT_RISE * (1 - (lx / half) * (lx / half));
    const out = [];
    for (let i = 0; i < segs; i++) {
      const lx0 = -half + (span * i) / segs;
      const lx1 = -half + (span * (i + 1)) / segs;
      const y0 = y(lx0);
      const y1 = y(lx1);
      out.push({
        mx: (lx0 + lx1) / 2,
        my: (y0 + y1) / 2,
        len: Math.hypot(lx1 - lx0, y1 - y0) + 0.06,
        ang: Math.atan2(y1 - y0, lx1 - lx0),
        key: i,
      });
    }
    return out;
  }, [span, segs]);
  return (
    <group position={[cx, 0, z]}>
      {segments.map((s) => (
        <mesh key={s.key} position={[s.mx, s.my, 0]} rotation={[0, 0, s.ang]}>
          <boxGeometry args={[s.len, 0.34, 0.34]} />
          <meshStandardMaterial color="#5b6675" metalness={0.7} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function Roof() {
  const { vaults, columnXs, ribZs } = useMemo(() => {
    const span = ISLAND_SPACING * 2;
    const vCenters = [];
    for (let i = 0; i < PLATFORMS.length; i += 2) {
      vCenters.push((platformX(i) + platformX(i + 1)) / 2);
    }
    const cols = [vCenters[0] - span / 2, ...vCenters.map((c) => c + span / 2)];
    const zs = [];
    for (let z = -HALL_LEN / 2 + 5; z <= HALL_LEN / 2 - 5; z += 9) zs.push(z);
    return { vaults: vCenters.map((cx) => ({ cx, span })), columnXs: cols, ribZs: zs };
  }, []);

  return (
    <group>
      {vaults.map((v) => ribZs.map((z) => <VaultArch key={`${v.cx}-${z}`} cx={v.cx} z={z} span={v.span} />))}
      {vaults.flatMap((v) =>
        [0, 0.55, -0.55].map((f, i) => (
          <mesh key={`${v.cx}-p${i}`} position={[v.cx + (v.span / 2) * f, COLUMN_TOP + VAULT_RISE * (1 - f * f), 0]}>
            <boxGeometry args={[0.24, 0.24, HALL_LEN]} />
            <meshStandardMaterial color="#48515f" metalness={0.7} roughness={0.4} />
          </mesh>
        ))
      )}
      {columnXs.flatMap((cx) =>
        ribZs
          .filter((_, i) => i % 2 === 0)
          .map((z) => (
            <mesh key={`${cx}-${z}`} position={[cx, COLUMN_TOP / 2, z]}>
              <boxGeometry args={[0.5, COLUMN_TOP, 0.5]} />
              <meshStandardMaterial color="#3a424e" metalness={0.6} roughness={0.5} />
            </mesh>
          ))
      )}
    </group>
  );
}

function StationScene({ departures, arrivals }) {
  // Group the live feeds by physical spoor number and sort by real time, so
  // each track gets its own timetable. Recomputed only when the data changes.
  const byTrack = useMemo(() => {
    const m = new Map();
    TRACKDEFS.forEach((d) => m.set(d.number, { deps: [], arrs: [] }));
    const add = (list, key) => {
      (list || []).forEach((t) => {
        if (t.cancelled) return; // cancelled trains don't run
        const n = parseInt(t.actualTrack, 10);
        if (!MODEL_TRACKS.has(n)) return;
        const ms = Date.parse(t.actualDateTime || t.plannedDateTime);
        if (!Number.isFinite(ms)) return;
        m.get(n)[key].push({ t: ms, data: t });
      });
    };
    add(departures, 'deps');
    add(arrivals, 'arrs');
    m.forEach((v) => {
      v.deps.sort((a, b) => a.t - b.t);
      v.arrs.sort((a, b) => a.t - b.t);
    });
    return m;
  }, [departures, arrivals]);

  return (
    <>
      <color attach="background" args={['#070b11']} />
      <fog attach="fog" args={['#070b11', 70, 200]} />

      <hemisphereLight args={['#9fb6d6', '#0a0e14', 0.7]} />
      <ambientLight intensity={0.35} />
      <directionalLight
        position={[40, 48, 26]}
        intensity={1.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-60}
        shadow-camera-right={60}
        shadow-camera-top={60}
        shadow-camera-bottom={-60}
        shadow-camera-near={1}
        shadow-camera-far={160}
      />
      <pointLight position={[-34, 14, -24]} intensity={50} color="#2b6cff" distance={90} />
      <pointLight position={[34, 12, 26]} intensity={40} color="#27e0a0" distance={90} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[600, 600]} />
        <meshStandardMaterial color="#0b1119" roughness={1} />
      </mesh>

      {TRACKDEFS.map((def) => (
        <Track key={def.number} def={def} />
      ))}
      {PLATFORMS.map((p, i) => (
        <Platform key={i} x={platformX(i)} tracks={p.tracks} />
      ))}
      <Roof />

      {TRACKDEFS.map((def) => (
        <AnimatedTrain key={def.number} def={def} events={byTrack.get(def.number)} />
      ))}

      <OrbitControls
        target={[0, 4, 0]}
        enableDamping
        dampingFactor={0.08}
        minDistance={18}
        maxDistance={180}
        maxPolarAngle={Math.PI / 2 - 0.04}
      />
    </>
  );
}

export default function Station3D({ departures = [], arrivals = [] }) {
  return (
    <Canvas shadows dpr={[1, 1.6]} camera={{ position: [46, 36, 96], fov: 42 }} className="station3d">
      <StationScene departures={departures} arrivals={arrivals} />
    </Canvas>
  );
}
