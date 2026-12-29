#pragma once

#include "aabb.h"
#include "vec3.h"
#include <vector>
#include <cstdint>
#include <algorithm>
#include <limits>
#include <cmath>
#include <functional>

// Salvaged from Gearbox2D's mask-biased BVH design, generalized to 3D AABBs
// and flattened into a contiguous node pool with AVL rotations & mask/velocity SAH biasing.
enum CollisionCategory : uint32_t {
    CATEGORY_STATIC  = 1 << 0,
    CATEGORY_DYNAMIC = 1 << 1,
    CATEGORY_SENSOR  = 1 << 2,
    CATEGORY_POINT   = 1 << 3,
    CATEGORY_ALL     = 0xFFFFFFFF
};

struct CollisionProperties {
    uint32_t userCategory = 0xFFFFFFFF;
    uint32_t userMask = 0xFFFFFFFF;
    uint32_t systemCategory = CATEGORY_DYNAMIC;
    bool isSleeping = false;
    bool isRigid = true;
    bool sensorContacts = false;
    int32_t bodyId = -1;
    Vec3 velocity = {0.0f, 0.0f, 0.0f};

    bool canCollideWith(const CollisionProperties& other) const {
        if (bodyId != -1 && bodyId == other.bodyId) return false;
        if (isSleeping && other.isSleeping) return false;
        if ((systemCategory & CATEGORY_POINT) && (other.systemCategory & CATEGORY_POINT)) return false;
        if ((systemCategory & CATEGORY_SENSOR) && (other.systemCategory & CATEGORY_SENSOR) &&
            !isRigid && !other.isRigid && !(sensorContacts && other.sensorContacts)) {
            return false;
        }
        return (userCategory & other.userMask) && (other.userCategory & userMask);
    }
};

struct AggregatedProperties {
    uint32_t containsSystemCategories = 0;
    uint32_t containsUserCategories = 0;
    uint32_t mayCollideWithUserMask = 0;
    bool containsAwake = false;
    bool containsSleep = false;
    bool containsRigid = false;
    bool containsSensorContacts = false;
    int32_t bodyId = -1;
    bool isMultiBody = false;
    Vec3 avgVelocity = {0.0f, 0.0f, 0.0f};
    int leafCount = 0;
    bool mayContainSelfCollisions = false;

    void setFromLeaf(const CollisionProperties& p) {
        containsSystemCategories = p.systemCategory;
        containsUserCategories = p.userCategory;
        mayCollideWithUserMask = p.userMask;
        containsAwake = !p.isSleeping;
        containsSleep = p.isSleeping;
        containsRigid = p.isRigid;
        containsSensorContacts = p.sensorContacts;
        bodyId = p.bodyId;
        isMultiBody = false;
        avgVelocity = p.velocity;
        leafCount = 1;
        mayContainSelfCollisions = false;
    }

    void combine(const AggregatedProperties& a, const AggregatedProperties& b) {
        containsSystemCategories = a.containsSystemCategories | b.containsSystemCategories;
        containsUserCategories = a.containsUserCategories | b.containsUserCategories;
        mayCollideWithUserMask = a.mayCollideWithUserMask | b.mayCollideWithUserMask;
        containsAwake = a.containsAwake || b.containsAwake;
        containsSleep = a.containsSleep || b.containsSleep;
        containsRigid = a.containsRigid || b.containsRigid;
        containsSensorContacts = a.containsSensorContacts || b.containsSensorContacts;
        if (a.isMultiBody || b.isMultiBody || a.bodyId == -1 || a.bodyId != b.bodyId) {
            isMultiBody = true;
            bodyId = -1;
        } else {
            isMultiBody = false;
            bodyId = a.bodyId;
        }
        leafCount = a.leafCount + b.leafCount;
        float invTotal = (leafCount > 0) ? (1.0f / static_cast<float>(leafCount)) : 0.0f;
        avgVelocity = (a.avgVelocity * static_cast<float>(a.leafCount) +
                       b.avgVelocity * static_cast<float>(b.leafCount)) * invTotal;
        mayContainSelfCollisions = a.mayContainSelfCollisions || b.mayContainSelfCollisions || canSubtreesCollide(a, b);
    }

    static bool canSubtreesCollide(const AggregatedProperties& a, const AggregatedProperties& b) {
        if (!a.isMultiBody && !b.isMultiBody && a.bodyId != -1 && a.bodyId == b.bodyId) return false;
        if (!a.containsAwake && !b.containsAwake) return false;
        if (a.containsSystemCategories == CATEGORY_STATIC && b.containsSystemCategories == CATEGORY_STATIC) return false;
        if ((a.containsUserCategories & b.mayCollideWithUserMask) == 0 ||
            (b.containsUserCategories & a.mayCollideWithUserMask) == 0) {
            return false;
        }
        if (a.containsSystemCategories == CATEGORY_POINT && b.containsSystemCategories == CATEGORY_POINT) return false;
        if (a.containsSystemCategories == CATEGORY_SENSOR && b.containsSystemCategories == CATEGORY_SENSOR &&
            !a.containsRigid && !b.containsRigid &&
            !(a.containsSensorContacts && b.containsSensorContacts)) {
            return false;
        }
        return true;
    }
};

class Fixture;

struct BvhNode {
    static constexpr int32_t NULL_NODE = -1;

    Aabb aabb;
    Fixture* fixture = nullptr;
    int32_t parent = NULL_NODE;
    int32_t left = NULL_NODE;
    int32_t right = NULL_NODE;
    int32_t height = -1; // -1 = free, 0 = leaf, >0 = internal
    CollisionProperties leafProps;
    AggregatedProperties aggProps;

    bool isLeaf() const { return left == NULL_NODE; }
};

// Contiguous-pool 3D Dynamic BVH with AVL tree rotations and mask/velocity SAH biasing.
class Bvh {
    friend struct SnapshotArchive;
public:
    static constexpr int32_t NULL_NODE = BvhNode::NULL_NODE;

    Bvh() {
        nodes.reserve(256);
    }

    int32_t insert(const Aabb& tightBox, Fixture* fixture, const CollisionProperties& props) {
        int32_t leaf = allocateNode();
        nodes[leaf].aabb = tightBox.expanded(fatMargin);
        nodes[leaf].fixture = fixture;
        nodes[leaf].leafProps = props;
        nodes[leaf].aggProps.setFromLeaf(props);
        nodes[leaf].height = 0;

        if (root == NULL_NODE) {
            root = leaf;
            nodes[root].parent = NULL_NODE;
            return leaf;
        }

        int32_t sibling = findBestSibling(nodes[leaf].aabb, props);
        int32_t oldParent = nodes[sibling].parent;
        int32_t newParent = allocateNode();
        // Re-fetch references after possible reallocation in allocateNode()
        nodes[newParent].parent = oldParent;
        nodes[newParent].left = sibling;
        nodes[newParent].right = leaf;
        nodes[newParent].height = nodes[sibling].height + 1;
        nodes[newParent].aabb = Aabb::merge(nodes[sibling].aabb, nodes[leaf].aabb);
        nodes[newParent].aggProps.combine(nodes[sibling].aggProps, nodes[leaf].aggProps);

        nodes[sibling].parent = newParent;
        nodes[leaf].parent = newParent;

        if (oldParent != NULL_NODE) {
            if (nodes[oldParent].left == sibling) nodes[oldParent].left = newParent;
            else nodes[oldParent].right = newParent;
        } else {
            root = newParent;
        }

        fixUpwards(newParent);
        return leaf;
    }

    void remove(int32_t leaf) {
        if (leaf == NULL_NODE || leaf >= static_cast<int32_t>(nodes.size())) return;
        if (leaf == root) {
            freeNode(leaf);
            root = NULL_NODE;
            return;
        }
        int32_t parent = nodes[leaf].parent;
        int32_t grandParent = nodes[parent].parent;
        int32_t sibling = (nodes[parent].left == leaf) ? nodes[parent].right : nodes[parent].left;

        if (grandParent != NULL_NODE) {
            if (nodes[grandParent].left == parent) nodes[grandParent].left = sibling;
            else nodes[grandParent].right = sibling;
            nodes[sibling].parent = grandParent;
            freeNode(parent);
            freeNode(leaf);
            fixUpwards(grandParent);
        } else {
            root = sibling;
            nodes[sibling].parent = NULL_NODE;
            freeNode(parent);
            freeNode(leaf);
        }
    }

    int32_t moveLeaf(int32_t leaf, const Aabb& tightBox, const CollisionProperties& props) {
        if (leaf == NULL_NODE) return NULL_NODE;
        nodes[leaf].leafProps = props;
        if (nodes[leaf].aabb.contains(tightBox)) {
            nodes[leaf].aggProps.setFromLeaf(props);
            refitPropsUpwards(nodes[leaf].parent);
            return leaf;
        }
        Fixture* f = nodes[leaf].fixture;
        remove(leaf);
        // Predictive velocity expansion along motion direction
        Aabb expanded = tightBox;
        Vec3 disp = props.velocity * velocityLeadScale;
        if (disp.x < 0.0f) expanded.min.x += disp.x; else expanded.max.x += disp.x;
        if (disp.y < 0.0f) expanded.min.y += disp.y; else expanded.max.y += disp.y;
        if (disp.z < 0.0f) expanded.min.z += disp.z; else expanded.max.z += disp.z;
        return insert(expanded, f, props);
    }

    template<typename Callback>
    void queryPairs(Callback&& onPair) const {
        if (root == NULL_NODE || nodes[root].isLeaf()) return;
        querySelf(root, onPair);
    }

    // Collects independent subtree work items (root self-queries + cross-subtree pairs) for parallel dispatch.
    struct BroadphaseTask {
        int32_t a;
        int32_t b; // NULL_NODE means querySelf(a), otherwise querySubtrees(a, b)
    };

    void collectParallelTasks(std::vector<BroadphaseTask>& outTasks, int maxDepth = 2) const {
        outTasks.clear();
        if (root == NULL_NODE || nodes[root].isLeaf()) return;
        collectTasksRec(root, 0, maxDepth, outTasks);
    }

    template<typename Callback>
    void executeTask(const BroadphaseTask& task, Callback&& onPair) const {
        if (task.b == NULL_NODE) {
            querySelf(task.a, onPair);
        } else {
            querySubtrees(task.a, task.b, onPair);
        }
    }

    template<typename Callback>
    void queryAabb(const Aabb& queryBox, uint32_t mask, Callback&& onHit) const {
        if (root == NULL_NODE) return;
        int32_t stack[128];
        int sp = 0;
        std::vector<int32_t> overflow;
        stack[sp++] = root;
        while (sp > 0 || !overflow.empty()) {
            int32_t idx;
            if (!overflow.empty()) {
                idx = overflow.back();
                overflow.pop_back();
            } else {
                idx = stack[--sp];
            }
            const BvhNode& node = nodes[idx];
            if ((node.aggProps.containsUserCategories & mask) == 0) continue;
            if (!node.aabb.overlaps(queryBox)) continue;
            if (node.isLeaf()) {
                onHit(node.fixture);
            } else {
                if (sp < 128) stack[sp++] = node.left; else overflow.push_back(node.left);
                if (sp < 128) stack[sp++] = node.right; else overflow.push_back(node.right);
            }
        }
    }

    template<typename Callback>
    void queryRay(const Vec3& origin, const Vec3& dir, float maxT, uint32_t mask, Callback&& onHit) const {
        if (root == NULL_NODE) return;
        Vec3 invDir{
            (std::fabs(dir.x) > 1e-8f) ? (1.0f / dir.x) : 1e30f,
            (std::fabs(dir.y) > 1e-8f) ? (1.0f / dir.y) : 1e30f,
            (std::fabs(dir.z) > 1e-8f) ? (1.0f / dir.z) : 1e30f
        };
        int32_t stack[128];
        int sp = 0;
        std::vector<int32_t> overflow;
        stack[sp++] = root;
        while (sp > 0 || !overflow.empty()) {
            int32_t idx;
            if (!overflow.empty()) {
                idx = overflow.back();
                overflow.pop_back();
            } else {
                idx = stack[--sp];
            }
            const BvhNode& node = nodes[idx];
            if ((node.aggProps.containsUserCategories & mask) == 0) continue;
            if (!node.aabb.intersectsRay(origin, invDir, maxT)) continue;
            if (node.isLeaf()) {
                onHit(node.fixture);
            } else {
                if (sp < 128) stack[sp++] = node.left; else overflow.push_back(node.left);
                if (sp < 128) stack[sp++] = node.right; else overflow.push_back(node.right);
            }
        }
    }

    void clear() {
        nodes.clear();
        freeList.clear();
        root = NULL_NODE;
    }

    int32_t getHeight() const {
        return (root == NULL_NODE) ? 0 : nodes[root].height;
    }

    size_t getPoolSize() const { return nodes.size(); }

    // Read-only pre-order DFS diagnostic export (defined in world-diagnostics.cpp).
    void collectDiagnosticNodes(std::vector<int32_t>& outInts, std::vector<float>& outFloats) const;

    float fatMargin = 0.05f;
    float velocityLeadScale = 0.05f;

private:
    std::vector<BvhNode> nodes;
    std::vector<int32_t> freeList;
    int32_t root = NULL_NODE;

    int32_t allocateNode() {
        if (!freeList.empty()) {
            int32_t idx = freeList.back();
            freeList.pop_back();
            nodes[idx] = BvhNode{};
            return idx;
        }
        int32_t idx = static_cast<int32_t>(nodes.size());
        nodes.emplace_back();
        return idx;
    }

    void freeNode(int32_t idx) {
        nodes[idx] = BvhNode{};
        nodes[idx].height = -1;
        freeList.push_back(idx);
    }

    // Mask & velocity biased SAH heuristic (mirrors Gearbox2D's bvh.h philosophy)
    float maskVelocityBias(const BvhNode& candidate, const CollisionProperties& props) const {
        float bias = 1.0f;
        // Encourage grouping same sleep state & static/dynamic classes so sleeping/static subtrees prune cleanly
        bool leafAwake = !props.isSleeping;
        if (leafAwake && !candidate.aggProps.containsAwake) bias *= 1.35f;
        if (!leafAwake && candidate.aggProps.containsAwake) bias *= 1.35f;
        if ((props.systemCategory & CATEGORY_STATIC) != 0 &&
            candidate.aggProps.containsSystemCategories != CATEGORY_STATIC) {
            bias *= 1.25f;
        }
        // Group compatible collision masks slightly closer, or keep disjoint masks together to avoid cross-polluting masks
        if (candidate.aggProps.containsUserCategories == props.userCategory) {
            bias *= 0.9f;
        }
        // Velocity coherence bias
        Vec3 dv = props.velocity - candidate.aggProps.avgVelocity;
        float dvSq = dv.magnitudeSquared();
        if (dvSq > 1.0f) {
            bias *= 1.0f + std::min(0.3f, 0.01f * std::sqrt(dvSq));
        }
        return bias;
    }

    int32_t findBestSibling(const Aabb& box, const CollisionProperties& props) const {
        int32_t cur = root;
        while (!nodes[cur].isLeaf()) {
            const BvhNode& node = nodes[cur];
            float area = node.aabb.surfaceArea();
            float combinedArea = Aabb::merge(node.aabb, box).surfaceArea();
            float costParent = 2.0f * combinedArea;
            float inheritanceCost = 2.0f * (combinedArea - area);

            auto childCost = [&](int32_t childIdx) {
                const BvhNode& c = nodes[childIdx];
                float merged = Aabb::merge(c.aabb, box).surfaceArea();
                float baseCost = c.isLeaf() ? (merged + inheritanceCost)
                                            : ((merged - c.aabb.surfaceArea()) + inheritanceCost);
                return baseCost * maskVelocityBias(c, props);
            };
            float costLeft = childCost(node.left);
            float costRight = childCost(node.right);
            if (costParent < costLeft && costParent < costRight) break;
            cur = (costLeft < costRight) ? node.left : node.right;
        }
        return cur;
    }

    void updateNode(int32_t idx) {
        BvhNode& n = nodes[idx];
        const BvhNode& l = nodes[n.left];
        const BvhNode& r = nodes[n.right];
        n.height = 1 + std::max(l.height, r.height);
        n.aabb = Aabb::merge(l.aabb, r.aabb);
        n.aggProps.combine(l.aggProps, r.aggProps);
    }

    // Standard Box2D/AVL tree rotation to keep height O(log N)
    int32_t balance(int32_t iA) {
        if (nodes[iA].isLeaf() || nodes[iA].height < 2) return iA;

        int32_t iB = nodes[iA].left;
        int32_t iC = nodes[iA].right;
        int32_t bal = nodes[iC].height - nodes[iB].height;

        // Rotate C up
        if (bal > 1) {
            int32_t iF = nodes[iC].left;
            int32_t iG = nodes[iC].right;

            nodes[iC].left = iA;
            nodes[iC].parent = nodes[iA].parent;
            nodes[iA].parent = iC;

            if (nodes[iC].parent != NULL_NODE) {
                if (nodes[nodes[iC].parent].left == iA) nodes[nodes[iC].parent].left = iC;
                else nodes[nodes[iC].parent].right = iC;
            } else {
                root = iC;
            }

            if (nodes[iF].height > nodes[iG].height) {
                nodes[iC].right = iF;
                nodes[iA].right = iG;
                nodes[iG].parent = iA;
            } else {
                nodes[iC].right = iG;
                nodes[iA].right = iF;
                nodes[iF].parent = iA;
            }

            updateNode(iA);
            updateNode(iC);
            return iC;
        }

        // Rotate B up
        if (bal < -1) {
            int32_t iD = nodes[iB].left;
            int32_t iE = nodes[iB].right;

            nodes[iB].left = iA;
            nodes[iB].parent = nodes[iA].parent;
            nodes[iA].parent = iB;

            if (nodes[iB].parent != NULL_NODE) {
                if (nodes[nodes[iB].parent].left == iA) nodes[nodes[iB].parent].left = iB;
                else nodes[nodes[iB].parent].right = iB;
            } else {
                root = iB;
            }

            if (nodes[iD].height > nodes[iE].height) {
                nodes[iB].right = iD;
                nodes[iA].left = iE;
                nodes[iE].parent = iA;
            } else {
                nodes[iB].right = iE;
                nodes[iA].left = iD;
                nodes[iD].parent = iA;
            }

            updateNode(iA);
            updateNode(iB);
            return iB;
        }

        return iA;
    }

    void fixUpwards(int32_t idx) {
        while (idx != NULL_NODE) {
            idx = balance(idx);
            if (!nodes[idx].isLeaf()) {
                updateNode(idx);
            }
            idx = nodes[idx].parent;
        }
    }

    void refitPropsUpwards(int32_t idx) {
        while (idx != NULL_NODE) {
            if (!nodes[idx].isLeaf()) {
                nodes[idx].aggProps.combine(nodes[nodes[idx].left].aggProps,
                                            nodes[nodes[idx].right].aggProps);
            }
            idx = nodes[idx].parent;
        }
    }

    void collectTasksRec(int32_t nodeIdx, int depth, int maxDepth, std::vector<BroadphaseTask>& out) const {
        if (nodeIdx == NULL_NODE || nodes[nodeIdx].isLeaf() || !nodes[nodeIdx].aggProps.mayContainSelfCollisions) {
            return;
        }
        int32_t l = nodes[nodeIdx].left;
        int32_t r = nodes[nodeIdx].right;
        if (depth >= maxDepth) {
            out.push_back({nodeIdx, NULL_NODE});
            return;
        }
        collectTasksRec(l, depth + 1, maxDepth, out);
        collectTasksRec(r, depth + 1, maxDepth, out);
        if (AggregatedProperties::canSubtreesCollide(nodes[l].aggProps, nodes[r].aggProps) &&
            nodes[l].aabb.overlaps(nodes[r].aabb)) {
            out.push_back({l, r});
        }
    }

    template<typename Callback>
    void querySelf(int32_t nodeIdx, Callback&& onPair) const {
        if (nodeIdx == NULL_NODE || nodes[nodeIdx].isLeaf() || !nodes[nodeIdx].aggProps.mayContainSelfCollisions) return;
        int32_t l = nodes[nodeIdx].left;
        int32_t r = nodes[nodeIdx].right;
        querySelf(l, onPair);
        querySelf(r, onPair);
        querySubtrees(l, r, onPair);
    }

    template<typename Callback>
    void querySubtrees(int32_t aIdx, int32_t bIdx, Callback&& onPair) const {
        if (aIdx == NULL_NODE || bIdx == NULL_NODE) return;
        const BvhNode& a = nodes[aIdx];
        const BvhNode& b = nodes[bIdx];
        if (!AggregatedProperties::canSubtreesCollide(a.aggProps, b.aggProps)) return;
        if (!a.aabb.overlaps(b.aabb)) return;

        if (a.isLeaf() && b.isLeaf()) {
            if (a.leafProps.canCollideWith(b.leafProps)) {
                onPair(a.fixture, b.fixture);
            }
            return;
        }

        if (a.isLeaf()) {
            querySubtrees(aIdx, b.left, onPair);
            querySubtrees(aIdx, b.right, onPair);
        } else if (b.isLeaf()) {
            querySubtrees(a.left, bIdx, onPair);
            querySubtrees(a.right, bIdx, onPair);
        } else if (a.aabb.surfaceArea() > b.aabb.surfaceArea()) {
            querySubtrees(a.left, bIdx, onPair);
            querySubtrees(a.right, bIdx, onPair);
        } else {
            querySubtrees(aIdx, b.left, onPair);
            querySubtrees(aIdx, b.right, onPair);
        }
    }
};
