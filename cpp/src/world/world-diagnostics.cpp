#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <cmath>
#include <unordered_map>

void Bvh::collectDiagnosticNodes(std::vector<int32_t>& outInts, std::vector<float>& outFloats) const {
    outInts.clear();
    outFloats.clear();
    if (root == NULL_NODE || root >= static_cast<int32_t>(nodes.size())) return;

    struct Frame {
        int32_t idx;
        int32_t depth;
    };
    std::vector<Frame> stack;
    stack.reserve(64);
    stack.push_back({root, 0});

    while (!stack.empty()) {
        Frame cur = stack.back();
        stack.pop_back();
        if (cur.idx == NULL_NODE || cur.idx >= static_cast<int32_t>(nodes.size())) continue;
        const BvhNode& node = nodes[cur.idx];
        if (node.height < 0) continue;

        const bool leaf = node.isLeaf();
        int32_t bodyId = -1;
        int32_t fixtureId = -1;
        if (leaf && node.fixture) {
            fixtureId = node.fixture->id;
            if (node.fixture->body) {
                bodyId = node.fixture->body->id;
            }
        }

        outInts.push_back(cur.idx);
        outInts.push_back(cur.depth);
        outInts.push_back(node.height);
        outInts.push_back(leaf ? 1 : 0);
        outInts.push_back(bodyId);
        outInts.push_back(fixtureId);

        outFloats.push_back(node.aabb.min.x);
        outFloats.push_back(node.aabb.min.y);
        outFloats.push_back(node.aabb.min.z);
        outFloats.push_back(node.aabb.max.x);
        outFloats.push_back(node.aabb.max.y);
        outFloats.push_back(node.aabb.max.z);

        if (!leaf) {
            // Push right first so left is popped first (pre-order DFS)
            if (node.right != NULL_NODE) stack.push_back({node.right, cur.depth + 1});
            if (node.left != NULL_NODE) stack.push_back({node.left, cur.depth + 1});
        }
    }
}

void World::setDiagnosticsEnabled(bool enabled) {
    if (diagnosticsEnabled == enabled) return;
    diagnosticsEnabled = enabled;
    diagBuffers.setEnabledFlag(enabled);
    if (!enabled) {
        diagBuffers.clearStepData();
    }
    diagBuffers.bumpGeneration();
}

bool World::getDiagnosticsEnabled() const {
    return diagnosticsEnabled;
}

int World::collectContactDiagnostics() {
    if (!diagnosticsEnabled) return 0;

    const void* prevI = diagBuffers.contactInts.data();
    const void* prevF = diagBuffers.contactFloats.data();
    const size_t prevISize = diagBuffers.contactInts.size();
    const size_t prevFSize = diagBuffers.contactFloats.size();

    diagBuffers.contactInts.clear();
    diagBuffers.contactFloats.clear();

    for (const ContactConstraint& c : contactConstraints) {
        if (!c.a || !c.b || !c.fA || !c.fB) continue;
        const int32_t bodyIdA = c.a->id;
        const int32_t bodyIdB = c.b->id;
        const int32_t fixIdA = c.fA->id;
        const int32_t fixIdB = c.fB->id;
        const int count = std::min(c.pointCount, ContactConstraint::MAX_MANIFOLD_POINTS);

        for (int i = 0; i < count; ++i) {
            const ContactPoint& pt = c.points[i];
            diagBuffers.contactInts.push_back(bodyIdA);
            diagBuffers.contactInts.push_back(bodyIdB);
            diagBuffers.contactInts.push_back(fixIdA);
            diagBuffers.contactInts.push_back(fixIdB);
            diagBuffers.contactInts.push_back(static_cast<int32_t>(pt.id.key));

            diagBuffers.contactFloats.push_back(pt.point.x);
            diagBuffers.contactFloats.push_back(pt.point.y);
            diagBuffers.contactFloats.push_back(pt.point.z);
            diagBuffers.contactFloats.push_back(c.normal.x);
            diagBuffers.contactFloats.push_back(c.normal.y);
            diagBuffers.contactFloats.push_back(c.normal.z);
            diagBuffers.contactFloats.push_back(pt.depth);
            diagBuffers.contactFloats.push_back(pt.normalImpulse);
            diagBuffers.contactFloats.push_back(pt.tangentImpulse1);
            diagBuffers.contactFloats.push_back(pt.tangentImpulse2);
            diagBuffers.contactFloats.push_back(c.tangent1.x);
            diagBuffers.contactFloats.push_back(c.tangent1.y);
            diagBuffers.contactFloats.push_back(c.tangent1.z);
            diagBuffers.contactFloats.push_back(c.tangent2.x);
            diagBuffers.contactFloats.push_back(c.tangent2.y);
            diagBuffers.contactFloats.push_back(c.tangent2.z);
        }
    }

    if (diagBuffers.contactInts.data() != prevI ||
        diagBuffers.contactFloats.data() != prevF ||
        diagBuffers.contactInts.size() > prevISize ||
        diagBuffers.contactFloats.size() > prevFSize) {
        diagBuffers.bumpGeneration();
    }
    return static_cast<int>(diagBuffers.contactInts.size() / 5);
}

int World::collectIslandDiagnostics() {
    if (!diagnosticsEnabled) return 0;

    const void* prevI = diagBuffers.islandInts.data();
    const size_t prevISize = diagBuffers.islandInts.size();

    diagBuffers.islandInts.clear();

    // Map active awake dynamic bodies to their island index and island size
    const size_t bodyCount = bodiesList.size();
    std::vector<int32_t> bodyIslandIdx(bodyCount, -1);
    std::vector<int32_t> bodyIslandSize(bodyCount, 0);

    const size_t activeIslands = std::min(lastIslandCount, islandScratch.size());
    for (size_t islIdx = 0; islIdx < activeIslands; ++islIdx) {
        const Island& isl = islandScratch[islIdx];
        const int32_t islSize = static_cast<int32_t>(isl.bodies.size());
        for (Body* b : isl.bodies) {
            if (!b) continue;
            if (b->worldIndex >= 0 && static_cast<size_t>(b->worldIndex) < bodyCount &&
                bodiesList[b->worldIndex] == b &&
                b->type == ObjectType::DYNAMIC_OBJECT &&
                !b->isSleeping) {
                bodyIslandIdx[b->worldIndex] = static_cast<int32_t>(islIdx);
                bodyIslandSize[b->worldIndex] = islSize;
            }
        }
    }

    for (size_t i = 0; i < bodyCount; ++i) {
        Body* b = bodiesList[i];
        if (!b) continue;
        diagBuffers.islandInts.push_back(b->id);
        diagBuffers.islandInts.push_back(bodyIslandIdx[i]);
        diagBuffers.islandInts.push_back(b->isSleeping ? 1 : 0);
        diagBuffers.islandInts.push_back(bodyIslandSize[i]);
    }

    if (diagBuffers.islandInts.data() != prevI ||
        diagBuffers.islandInts.size() > prevISize) {
        diagBuffers.bumpGeneration();
    }
    return static_cast<int>(diagBuffers.islandInts.size() / 4);
}

int World::collectBvhDiagnostics() {
    if (!diagnosticsEnabled) return 0;

    const void* prevI = diagBuffers.bvhInts.data();
    const void* prevF = diagBuffers.bvhFloats.data();
    const size_t prevISize = diagBuffers.bvhInts.size();
    const size_t prevFSize = diagBuffers.bvhFloats.size();

    bvh.collectDiagnosticNodes(diagBuffers.bvhInts, diagBuffers.bvhFloats);

    if (diagBuffers.bvhInts.data() != prevI ||
        diagBuffers.bvhFloats.data() != prevF ||
        diagBuffers.bvhInts.size() > prevISize ||
        diagBuffers.bvhFloats.size() > prevFSize) {
        diagBuffers.bumpGeneration();
    }
    return static_cast<int>(diagBuffers.bvhInts.size() / 6);
}

namespace {
// Cyclic Jacobi rotations are only needed by the opt-in principal-axis overlay.
// A diagonal input retains its original axis order, including repeated moments.
void principalAxes(const SymMat3& t, Vec3 axes[3], float moments[3]) {
    double a[3][3] = {{t.xx,t.xy,t.xz}, {t.xy,t.yy,t.yz}, {t.xz,t.yz,t.zz}};
    for (int sweep = 0; sweep < 8; ++sweep) {
        bool changed = false;
        for (int p = 0; p < 2; ++p) for (int q = p+1; q < 3; ++q) {
            if (std::abs(a[p][q]) <= 1e-10 * (std::abs(a[p][p]) + std::abs(a[q][q]))) continue;
            changed = true;
            const double tau = (a[q][q] - a[p][p]) / (2 * a[p][q]);
            const double tanTheta = std::copysign(1., tau) / (std::abs(tau) + std::sqrt(1 + tau*tau));
            const double c = 1 / std::sqrt(1 + tanTheta*tanTheta), s = c*tanTheta;
            const int k = 3 - p - q;
            const double kp = a[k][p], kq = a[k][q];
            a[k][p] = a[p][k] = c*kp - s*kq;
            a[k][q] = a[q][k] = s*kp + c*kq;
            a[p][p] -= tanTheta*a[p][q];
            a[q][q] += tanTheta*a[p][q];
            a[p][q] = a[q][p] = 0;
            const Vec3 prev = axes[p];
            axes[p] = prev*float(c) - axes[q]*float(s);
            axes[q] = prev*float(s) + axes[q]*float(c);
        }
        if (!changed) break;
    }
    for (int i=0; i<3; ++i) moments[i] = a[i][i] > 0 ? float(1 / a[i][i]) : 0;
}
} // namespace

int World::collectInertiaDiagnostics() {
    if (!diagnosticsEnabled) return 0;

    const void* prevI = diagBuffers.inertiaInts.data();
    const void* prevF = diagBuffers.inertiaFloats.data();
    const size_t prevISize = diagBuffers.inertiaInts.size();
    const size_t prevFSize = diagBuffers.inertiaFloats.size();

    diagBuffers.inertiaInts.clear();
    diagBuffers.inertiaFloats.clear();

    for (Body* b : bodiesList) {
        if (!b || b->type != ObjectType::DYNAMIC_OBJECT) continue;
        Vec3 c = b->getPosition();
        float mass = b->getMass();
        Quat q = b->getOrientation();
        Vec3 axes[] = {q.rotate({1,0,0}), q.rotate({0,1,0}), q.rotate({0,0,1})};
        float moments[3];
        principalAxes(b->getLocalInverseInertiaTensor(), axes, moments);

        diagBuffers.inertiaInts.push_back(b->id);
        diagBuffers.inertiaFloats.push_back(c.x);
        diagBuffers.inertiaFloats.push_back(c.y);
        diagBuffers.inertiaFloats.push_back(c.z);
        diagBuffers.inertiaFloats.push_back(mass);
        for (int i=0; i<3; ++i) {
            diagBuffers.inertiaFloats.push_back(axes[i].x);
            diagBuffers.inertiaFloats.push_back(axes[i].y);
            diagBuffers.inertiaFloats.push_back(axes[i].z);
            diagBuffers.inertiaFloats.push_back(moments[i]);
        }
    }

    if (diagBuffers.inertiaInts.data() != prevI ||
        diagBuffers.inertiaFloats.data() != prevF ||
        diagBuffers.inertiaInts.size() > prevISize ||
        diagBuffers.inertiaFloats.size() > prevFSize) {
        diagBuffers.bumpGeneration();
    }
    return static_cast<int>(diagBuffers.inertiaInts.size());
}

int World::getAeroDiagnosticCount() const {
    if (!diagnosticsEnabled) return 0;
    return static_cast<int>(diagBuffers.aeroInts.size() / 2);
}

int World::getBuoyancyDiagnosticCount() const {
    if (!diagnosticsEnabled) return 0;
    return static_cast<int>(diagBuffers.buoyancyInts.size());
}

#ifdef __EMSCRIPTEN__
emscripten_val World::getDiagHeader() {
    return emscripten_val(emscripten::typed_memory_view(2, diagBuffers.header));
}
emscripten_val World::getDiagContactIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.contactInts.size(), diagBuffers.contactInts.data()));
}
emscripten_val World::getDiagContactFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.contactFloats.size(), diagBuffers.contactFloats.data()));
}
emscripten_val World::getDiagIslandIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.islandInts.size(), diagBuffers.islandInts.data()));
}
emscripten_val World::getDiagBvhIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.bvhInts.size(), diagBuffers.bvhInts.data()));
}
emscripten_val World::getDiagBvhFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.bvhFloats.size(), diagBuffers.bvhFloats.data()));
}
emscripten_val World::getDiagInertiaIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.inertiaInts.size(), diagBuffers.inertiaInts.data()));
}
emscripten_val World::getDiagInertiaFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.inertiaFloats.size(), diagBuffers.inertiaFloats.data()));
}
emscripten_val World::getDiagAeroIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.aeroInts.size(), diagBuffers.aeroInts.data()));
}
emscripten_val World::getDiagAeroFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.aeroFloats.size(), diagBuffers.aeroFloats.data()));
}
emscripten_val World::getDiagBuoyancyIntsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.buoyancyInts.size(), diagBuffers.buoyancyInts.data()));
}
emscripten_val World::getDiagBuoyancyFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(diagBuffers.buoyancyFloats.size(), diagBuffers.buoyancyFloats.data()));
}
#endif
