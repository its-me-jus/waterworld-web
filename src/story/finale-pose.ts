import * as THREE from 'three'
import type { NpcId } from '../tribe/types'
import type { IslanderMotion, IslanderRig } from '../tribe/npc-mesh'

/**
 * An islander taken off the island's hands for a scene. The rig still does what
 * it always does (breath, blinks, the stride); a scene then lays its own work
 * over the top, joint by joint, after `rig.update` has written the pose:
 *
 *   actor.stand(x, y, z, yaw)      or  actor.ride(matrix)
 *   actor.move(dt, t, { speed })   the rig's own pose
 *   actor.lean(-0.4, 0.1)          then whatever this shot needs of it
 *   actor.reach(-1, grip, ...)
 *
 * An actor faces its own -Z with its right hand on +X.
 */

// The rig's build, in the metres of a 1.75 m body (see npc-mesh.ts)
const UPPER_ARM = 0.3
const FOREARM = 0.26
const THIGH = 0.42
const SHIN = 0.42
const ANKLE = 0.079
/** From the wrist to the middle of a closed fist, and from there out to its palm. */
const FIST = 0.065
const PALM = 0.024

const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)

const dirTo = new THREE.Vector3()
const bend = new THREE.Vector3()
const bone = new THREE.Vector3()
const bx = new THREE.Vector3()
const by = new THREE.Vector3()
const bz = new THREE.Vector3()
const aim = new THREE.Vector3()
const pole = new THREE.Vector3()
const shaft = new THREE.Vector3()
const basis = new THREE.Matrix4()
const inverse = new THREE.Matrix4()
const qa = new THREE.Quaternion()
const qb = new THREE.Quaternion()
const was = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
const still: IslanderMotion = { speed: 0 }

/** The upper bone of a two-bone limb hanging down its own -Y. Returns the bend of the joint between. */
function twoBone(origin: THREE.Vector3, target: THREE.Vector3, toward: THREE.Vector3, a: number, b: number, sigma: number, out: THREE.Quaternion) {
  dirTo.subVectors(target, origin)
  const far = dirTo.length() || 1
  dirTo.multiplyScalar(1 / far)
  const d = THREE.MathUtils.clamp(far, Math.abs(a - b) + 1e-3, a + b - 1e-3)
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)
  bend.copy(toward).addScaledVector(dirTo, -toward.dot(dirTo))
  if (bend.lengthSq() < 1e-8) bend.set(0, 0, -1).addScaledVector(dirTo, dirTo.z)
  bend.normalize()
  bone.copy(dirTo).multiplyScalar(cosA).addScaledVector(bend, Math.sqrt(1 - cosA * cosA))
  by.copy(bone).negate()
  bz.copy(bend).addScaledVector(bone, -bend.dot(bone)).normalize().multiplyScalar(sigma)
  bx.crossVectors(by, bz)
  out.setFromRotationMatrix(basis.makeBasis(bx, by, bz))
  return sigma * (Math.PI - Math.acos(THREE.MathUtils.clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1)))
}

const JOINTS = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'shoulderR', 'shoulderL', 'elbowR', 'elbowL', 'wristR', 'wristL', 'fingersR', 'fingersL',
  'hipR', 'hipL', 'kneeR', 'kneeL', 'ankleR', 'ankleL', 'wrapR', 'wrapL',
] as const
type Joint = (typeof JOINTS)[number]
/** +1 the right side, -1 the left. */
export type Side = 1 | -1

export function createActor(id: NpcId, rig: IslanderRig) {
  const joints = {} as Record<Joint, THREE.Object3D>
  for (const name of JOINTS) joints[name] = rig.root.getObjectByName(name) as THREE.Object3D
  const on = (part: 'shoulder' | 'elbow' | 'wrist' | 'fingers' | 'hip' | 'knee' | 'ankle' | 'wrap', side: Side) =>
    joints[`${part}${side > 0 ? 'R' : 'L'}` as Joint]
  const home = { position: new THREE.Vector3(), yaw: 0, visible: true, held: false }
  const scale = rig.height / 1.75

  return {
    id,
    rig,
    root: rig.root,
    joints,
    scale,

    /** Remember where the island had them. */
    take() {
      if (home.held) return
      home.position.copy(rig.root.position)
      home.yaw = rig.root.rotation.y
      home.visible = rig.root.visible
      home.held = true
    },
    /** And hand them back there. */
    release() {
      if (!home.held) return
      home.held = false
      rig.root.position.copy(home.position)
      rig.root.rotation.set(0, home.yaw, 0)
      rig.root.visible = home.visible
      rig.lookAt(null)
      rig.setPose('idle')
      rig.snapPose()
    },

    show(visible: boolean) {
      rig.root.visible = visible
    },
    stand(x: number, y: number, z: number, yaw: number) {
      rig.root.position.set(x, y, z)
      rig.root.rotation.set(0, yaw, 0)
    },
    /** Sit in something that moves: the root goes where the matrix says, tilt and all. */
    ride(matrix: THREE.Matrix4) {
      rig.root.position.setFromMatrixPosition(matrix)
      rig.root.quaternion.setFromRotationMatrix(matrix)
    },
    move(dt: number, t: number, motion: IslanderMotion = still) {
      rig.update(dt, t, motion)
    },

    /** Bend at the waist (negative is forward) and turn the shoulders (positive is to their left). */
    lean(forward: number, turn = 0, side = 0) {
      const { spine, chest } = joints
      spine.quaternion.multiply(qa.setFromAxisAngle(X, forward * 0.6)).multiply(qa.setFromAxisAngle(Y, turn * 0.45)).multiply(qa.setFromAxisAngle(Z, side * 0.5))
      chest.quaternion.multiply(qa.setFromAxisAngle(X, forward * 0.4)).multiply(qa.setFromAxisAngle(Y, turn * 0.55)).multiply(qa.setFromAxisAngle(Z, side * 0.5))
    },
    /** Turn the head on its neck: positive nod is up, positive turn is to their left. */
    face(nod: number, turn: number) {
      joints.neck.quaternion.multiply(qa.setFromAxisAngle(Y, turn * 0.45)).multiply(qa.setFromAxisAngle(X, nod * 0.4))
      joints.head.quaternion.multiply(qa.setFromAxisAngle(Y, turn * 0.55)).multiply(qa.setFromAxisAngle(X, nod * 0.6))
    },

    /**
     * Sit on something `seat` metres above the root, feet out in front on a
     * floor `floor` above it. `spread` is how far apart the knees fall.
     */
    sit(seat: number, floor: number, out: number, spread = 0.13) {
      const { hips } = joints
      hips.position.set(0, seat / scale + 0.085, 0)
      hips.quaternion.setFromAxisAngle(X, -0.06)
      qb.copy(hips.quaternion).invert()
      for (let s: Side = 1; ; s = -1) {
        const hip = on('hip', s)
        aim.set(s * spread, floor / scale + ANKLE, -out / scale).sub(hips.position).applyQuaternion(qb)
        pole.set(s * 0.28, 1, -0.35).applyQuaternion(qb)
        const angle = twoBone(hip.position, aim, pole, THIGH, SHIN, -1, hip.quaternion)
        on('knee', s).quaternion.setFromAxisAngle(X, angle)
        // The sole stays flat on the boards
        on('ankle', s).quaternion.copy(hip.quaternion).multiply(on('knee', s).quaternion).premultiply(hips.quaternion).invert()
        on('wrap', s).quaternion.copy(hip.quaternion)
        if (s < 0) break
      }
    },

    /**
     * Close a hand round a shaft: `grip` is the point it holds and `along` the
     * way the thumb side of the fist points, both in the world. `elbow` is the
     * way the elbow falls, in the chest's own frame. `weight` under 1 leaves
     * some of the pose that was there, for a hand on its way to or from it.
     */
    reach(side: Side, grip: THREE.Vector3, along: THREE.Vector3, elbow: THREE.Vector3, weight = 1, curl = 1.35) {
      if (weight < 0.005) return
      const shoulder = on('shoulder', side)
      const fore = on('elbow', side)
      const wrist = on('wrist', side)
      const fingers = on('fingers', side)
      was[0].copy(shoulder.quaternion)
      was[1].copy(fore.quaternion)
      was[2].copy(wrist.quaternion)
      was[3].copy(fingers.quaternion)
      joints.chest.updateWorldMatrix(true, false)
      inverse.copy(joints.chest.matrixWorld).invert()
      aim.copy(grip).applyMatrix4(inverse)
      shaft.copy(along).transformDirection(inverse)
      // The wrist stops a fist short of the shaft, and to the back of the hand's side of it
      bone.copy(shoulder.position).sub(aim).normalize()
      bend.crossVectors(bone, pole.copy(shaft).negate()).normalize()
      aim.addScaledVector(bone, FIST).addScaledVector(bend, side * PALM)
      fore.quaternion.setFromAxisAngle(X, twoBone(shoulder.position, aim, pole.copy(elbow).normalize(), UPPER_ARM, FOREARM, 1, shoulder.quaternion))
      // Turn the fist so the shaft lies through it, the back of the hand in line with the forearm
      qa.copy(shoulder.quaternion).multiply(fore.quaternion)
      by.set(0, -1, 0).applyQuaternion(qa)
      bz.copy(shaft).negate()
      bx.copy(by).addScaledVector(bz, -by.dot(bz)).negate()
      if (bx.lengthSq() < 0.03) bx.set(0, 0, 1).addScaledVector(bz, -bz.z)
      by.copy(bx).normalize()
      bx.crossVectors(by, bz)
      qb.setFromRotationMatrix(basis.makeBasis(bx, by, bz))
      wrist.quaternion.copy(qa.invert()).multiply(qb)
      fingers.quaternion.setFromAxisAngle(Z, -side * curl)
      if (weight > 0.995) return
      shoulder.quaternion.slerp(was[0], 1 - weight)
      fore.quaternion.slerp(was[1], 1 - weight)
      wrist.quaternion.slerp(was[2], 1 - weight)
      fingers.quaternion.slerp(was[3], 1 - weight)
    },
  }
}

export type Actor = ReturnType<typeof createActor>
