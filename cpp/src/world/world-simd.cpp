#include "world.h"
#include "body.h"
#include <algorithm>
#include <cmath>

// 4-wide Highway SIMD velocity integration for 3D rigid bodies.
// Processes 4 bodies per iteration directly over the dense SoA columns.
void World::_integrateVelocitiesSIMD(float dt) {
    const int bodyCount = static_cast<int>(bodiesList.size());
    if (bodyCount == 0) return;

    const V128 vDt = v128_splat_f32(dt);
    const V128 vGx = v128_splat_f32(gravity.x);
    const V128 vGy = v128_splat_f32(gravity.y);
    const V128 vGz = v128_splat_f32(gravity.z);
    const V128 vZero = v128_splat_f32(0.0f);
    const V128 vOne = v128_splat_f32(1.0f);
    const V128 vMaxVel = v128_splat_f32(MAX_VELOCITY);
    const V128 vMinVel = v128_splat_f32(-MAX_VELOCITY);
    const V128 vMaxAng = v128_splat_f32(MAX_ANGULAR_VELOCITY);
    const V128 vMinAng = v128_splat_f32(-MAX_ANGULAR_VELOCITY);
    const V128 vDynamicType = v128_splat_i32(static_cast<int>(ObjectType::DYNAMIC_OBJECT));
    const V128 vInactiveBits = v128_splat_i32(IS_SLEEPING | IS_DISABLED);
    const V128 vZeroI = v128_splat_i32(0);

    float* f = liveBodyFloatData.data();
    int* id = liveBodyIntData.data();

    for (int i = 0; i < bodyCount; i += SIMD_LANE_COUNT) {
        const int rem = std::min(SIMD_LANE_COUNT, bodyCount - i);
        const V128 laneMask = (rem == SIMD_LANE_COUNT) ? v128_eq_f32(vZero, vZero) : v128_first_n(rem);

        V128 vType = v128_load_f32(&id[GET_BODY_IDATA_INDEX(i, BODY_IDATA_TYPE)]);
        V128 vFlags = v128_load_f32(&id[GET_BODY_IDATA_INDEX(i, BODY_IDATA_FLAGS)]);

        V128 isDynamic = v128_eq_i32(vType, vDynamicType);
        V128 isAwake = v128_eq_i32(v128_and(vFlags, vInactiveBits), vZeroI);
        V128 activeMask = v128_and(laneMask, v128_and(isDynamic, isAwake));

        if (!v128_any_true(activeMask)) continue;

        // Load linear state & queued forces
        V128 im = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IM)]);
        V128 gScale = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_G_SCALE)]);
        V128 linDamp = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_DAMPING)]);
        V128 angDamp = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_ANGULAR_DAMPING)]);

        V128 nfx = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFX)]);
        V128 nfy = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFY)]);
        V128 nfz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFZ)]);

        // Diagnostic FX/FY/FZ and consume NFX/NFY/NFZ
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FX)], activeMask, nfx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FY)], activeMask, nfy);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FZ)], activeMask, nfz);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFX)], activeMask, vZero);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFY)], activeMask, vZero);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFZ)], activeMask, vZero);

        // dv = (g * gScale + F * invMass) * dt
        V128 dvx = v128_mul_f32(v128_add_f32(v128_mul_f32(vGx, gScale), v128_mul_f32(nfx, im)), vDt);
        V128 dvy = v128_mul_f32(v128_add_f32(v128_mul_f32(vGy, gScale), v128_mul_f32(nfy, im)), vDt);
        V128 dvz = v128_mul_f32(v128_add_f32(v128_mul_f32(vGz, gScale), v128_mul_f32(nfz, im)), vDt);

        // Save KRB force-velocity contribution
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FORCE_VX)], activeMask, dvx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FORCE_VY)], activeMask, dvy);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FORCE_VZ)], activeMask, dvz);

        // Linear damping factor: 1 / (1 + damping * dt)
        V128 linFactor = v128_div_f32(vOne, v128_add_f32(vOne, v128_mul_f32(linDamp, vDt)));

        V128 vx = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VX)]), dvx), linFactor);
        V128 vy = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VY)]), dvy), linFactor);
        V128 vz = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VZ)]), dvz), linFactor);

        vx = v128_max_f32(vMinVel, v128_min_f32(vMaxVel, vx));
        vy = v128_max_f32(vMinVel, v128_min_f32(vMaxVel, vy));
        vz = v128_max_f32(vMinVel, v128_min_f32(vMaxVel, vz));

        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VX)], activeMask, vx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VY)], activeMask, vy);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VZ)], activeMask, vz);

        // Angular velocity integration: dw = (W_INV_I * torque) * dt
        V128 ntx = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTX)]);
        V128 nty = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTY)]);
        V128 ntz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTZ)]);

        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TX)], activeMask, ntx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TY)], activeMask, nty);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TZ)], activeMask, ntz);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTX)], activeMask, vZero);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTY)], activeMask, vZero);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTZ)], activeMask, vZero);

        V128 ixx = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IXX)]);
        V128 iyy = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IYY)]);
        V128 izz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IZZ)]);
        V128 ixy = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IXY)]);
        V128 ixz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IXZ)]);
        V128 iyz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_W_INV_IYZ)]);

        V128 dwx = v128_mul_f32(v128_add_f32(v128_add_f32(v128_mul_f32(ixx, ntx), v128_mul_f32(ixy, nty)), v128_mul_f32(ixz, ntz)), vDt);
        V128 dwy = v128_mul_f32(v128_add_f32(v128_add_f32(v128_mul_f32(ixy, ntx), v128_mul_f32(iyy, nty)), v128_mul_f32(iyz, ntz)), vDt);
        V128 dwz = v128_mul_f32(v128_add_f32(v128_add_f32(v128_mul_f32(ixz, ntx), v128_mul_f32(iyz, nty)), v128_mul_f32(izz, ntz)), vDt);

        V128 angFactor = v128_div_f32(vOne, v128_add_f32(vOne, v128_mul_f32(angDamp, vDt)));

        V128 wx = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WX)]), dwx), angFactor);
        V128 wy = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WY)]), dwy), angFactor);
        V128 wz = v128_mul_f32(v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WZ)]), dwz), angFactor);

        wx = v128_max_f32(vMinAng, v128_min_f32(vMaxAng, wx));
        wy = v128_max_f32(vMinAng, v128_min_f32(vMaxAng, wy));
        wz = v128_max_f32(vMinAng, v128_min_f32(vMaxAng, wz));

        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WX)], activeMask, wx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WY)], activeMask, wy);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WZ)], activeMask, wz);
    }
}

// 4-wide Highway SIMD position + unit quaternion integration, followed by world inertia update.
void World::_integratePositionsSIMD(float dt) {
    const int bodyCount = static_cast<int>(bodiesList.size());
    if (bodyCount == 0) return;

    const V128 vDt = v128_splat_f32(dt);
    const V128 vHalfDt = v128_splat_f32(0.5f * dt);
    const V128 vZero = v128_splat_f32(0.0f);
    const V128 vOne = v128_splat_f32(1.0f);
    const V128 vEps = v128_splat_f32(1e-12f);
    const V128 vFixedType = v128_splat_i32(static_cast<int>(ObjectType::FIXED_OBJECT));
    const V128 vInactiveBits = v128_splat_i32(IS_SLEEPING | IS_DISABLED);
    const V128 vZeroI = v128_splat_i32(0);

    float* f = liveBodyFloatData.data();
    int* id = liveBodyIntData.data();

    for (int i = 0; i < bodyCount; i += SIMD_LANE_COUNT) {
        const int rem = std::min(SIMD_LANE_COUNT, bodyCount - i);
        const V128 laneMask = (rem == SIMD_LANE_COUNT) ? v128_eq_f32(vZero, vZero) : v128_first_n(rem);

        V128 vType = v128_load_f32(&id[GET_BODY_IDATA_INDEX(i, BODY_IDATA_TYPE)]);
        V128 vFlags = v128_load_f32(&id[GET_BODY_IDATA_INDEX(i, BODY_IDATA_FLAGS)]);

        // Both DYNAMIC and KINEMATIC bodies integrate positions when awake
        V128 notFixed = v128_ne_i32(vType, vFixedType);
        V128 isAwake = v128_eq_i32(v128_and(vFlags, vInactiveBits), vZeroI);
        V128 activeMask = v128_and(laneMask, v128_and(notFixed, isAwake));

        if (!v128_any_true(activeMask)) continue;

        // Position: p += v * dt
        V128 x = v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_X)]),
                              v128_mul_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VX)]), vDt));
        V128 y = v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Y)]),
                              v128_mul_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VY)]), vDt));
        V128 z = v128_add_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Z)]),
                              v128_mul_f32(v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VZ)]), vDt));

        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_X)], activeMask, x);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Y)], activeMask, y);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Z)], activeMask, z);

        // Quaternion: q' = normalize(q + 0.5 * dt * (wx, wy, wz, 0) * q)
        V128 qx = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QX)]);
        V128 qy = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QY)]);
        V128 qz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QZ)]);
        V128 qw = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QW)]);

        V128 wx = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WX)]);
        V128 wy = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WY)]);
        V128 wz = v128_load_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WZ)]);

        V128 dqx = v128_mul_f32(vHalfDt, v128_sub_f32(v128_add_f32(v128_mul_f32(wx, qw), v128_mul_f32(wy, qz)), v128_mul_f32(wz, qy)));
        V128 dqy = v128_mul_f32(vHalfDt, v128_add_f32(v128_sub_f32(v128_mul_f32(wy, qw), v128_mul_f32(wx, qz)), v128_mul_f32(wz, qx)));
        V128 dqz = v128_mul_f32(vHalfDt, v128_add_f32(v128_sub_f32(v128_mul_f32(wx, qy), v128_mul_f32(wy, qx)), v128_mul_f32(wz, qw)));
        V128 dqw = v128_mul_f32(vHalfDt, v128_neg_f32(v128_dot3_f32(wx, wy, wz, qx, qy, qz)));

        qx = v128_add_f32(qx, dqx);
        qy = v128_add_f32(qy, dqy);
        qz = v128_add_f32(qz, dqz);
        qw = v128_add_f32(qw, dqw);

        V128 normSq = v128_add_f32(v128_dot3_f32(qx, qy, qz, qx, qy, qz), v128_mul_f32(qw, qw));
        V128 validNorm = v128_gt_f32(normSq, vEps);
        V128 invNorm = v128_div_f32(vOne, v128_sqrt_f32(v128_select(validNorm, normSq, vOne)));

        qx = v128_select(validNorm, v128_mul_f32(qx, invNorm), vZero);
        qy = v128_select(validNorm, v128_mul_f32(qy, invNorm), vZero);
        qz = v128_select(validNorm, v128_mul_f32(qz, invNorm), vZero);
        qw = v128_select(validNorm, v128_mul_f32(qw, invNorm), vOne);

        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QX)], activeMask, qx);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QY)], activeMask, qy);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QZ)], activeMask, qz);
        v128_masked_store_f32(&f[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QW)], activeMask, qw);

        // Update world-space symmetric inverse inertia tensors for active dynamic bodies
        int maskBits = v128_bitmask(activeMask);
        for (int lane = 0; lane < rem; ++lane) {
            if (maskBits & (1 << lane)) {
                Body* b = bodiesList[i + lane];
                if (b->type == ObjectType::DYNAMIC_OBJECT) {
                    b->updateWorldInverseInertia();
                }
            }
        }
    }
}
