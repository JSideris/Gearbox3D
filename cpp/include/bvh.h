#pragma once

#include "aabb.h"
#include "vec3.h"
#include <vector>
#include <cstdint>
#include <algorithm>
#include <limits>
#include <functional>

// Salvaged from Gearbox2D's mask-biased BVH design, generalized to 3D AABBs.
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
        if ((a.containsUserCategories & b.mayCollideWithUserMask) == 0 &&
            (b.containsUserCategories & a.mayCollideWithUserMask) == 0) {
            return false;
        }
        return true;
    }
};

class Fixture;

struct BvhNode {
    Aabb aabb;
    Fixture* fixture = nullptr;
    BvhNode* parent = nullptr;
    BvhNode* left = nullptr;
    BvhNode* right = nullptr;
    CollisionProperties leafProps;
    AggregatedProperties aggProps;
    bool isLeaf() const { return left == nullptr && right == nullptr; }
};

// Starter 3D Dynamic BVH with Gearbox2D's aggregated bitmask/sleep/bodyId pruning.
// Future optimization: flatten to contiguous pool + tree rotations + mask/velocity SAH biasing.
class Bvh {
public:
    ~Bvh() { clear(); }

    BvhNode* insert(const Aabb& tightBox, Fixture* fixture, const CollisionProperties& props) {
        auto* leaf = new BvhNode();
        leaf->aabb = tightBox.expanded(fatMargin);
        leaf->fixture = fixture;
        leaf->leafProps = props;
        leaf->aggProps.setFromLeaf(props);

        if (!root) {
            root = leaf;
            return leaf;
        }

        // Find best sibling by surface area heuristic
        BvhNode* sibling = findBestSibling(leaf->aabb);
        BvhNode* oldParent = sibling->parent;
        auto* newParent = new BvhNode();
        newParent->parent = oldParent;
        newParent->left = sibling;
        newParent->right = leaf;
        sibling->parent = newParent;
        leaf->parent = newParent;

        if (oldParent) {
            if (oldParent->left == sibling) oldParent->left = newParent;
            else oldParent->right = newParent;
        } else {
            root = newParent;
        }

        refitUpwards(newParent);
        return leaf;
    }

    void remove(BvhNode* leaf) {
        if (!leaf) return;
        if (leaf == root) {
            delete root;
            root = nullptr;
            return;
        }
        BvhNode* parent = leaf->parent;
        BvhNode* grandParent = parent->parent;
        BvhNode* sibling = (parent->left == leaf) ? parent->right : parent->left;

        if (grandParent) {
            if (grandParent->left == parent) grandParent->left = sibling;
            else grandParent->right = sibling;
            sibling->parent = grandParent;
            delete parent;
            delete leaf;
            refitUpwards(grandParent);
        } else {
            root = sibling;
            sibling->parent = nullptr;
            delete parent;
            delete leaf;
        }
    }

    void update(BvhNode* leaf, const Aabb& tightBox, const CollisionProperties& props) {
        if (!leaf) return;
        leaf->leafProps = props;
        if (leaf->aabb.contains(tightBox)) {
            leaf->aggProps.setFromLeaf(props);
            refitUpwards(leaf->parent);
            return;
        }
        Fixture* f = leaf->fixture;
        remove(leaf);
        // Caller updates fixture->bvhNode via moveLeaf() when re-insertion is needed.
        (void)f;
    }

    // Re-inserts if the tight AABB escapes the fat box; returns the (possibly new) leaf pointer.
    BvhNode* moveLeaf(BvhNode* leaf, const Aabb& tightBox, const CollisionProperties& props) {
        if (!leaf) return nullptr;
        leaf->leafProps = props;
        if (leaf->aabb.contains(tightBox)) {
            leaf->aggProps.setFromLeaf(props);
            refitUpwards(leaf->parent);
            return leaf;
        }
        Fixture* f = leaf->fixture;
        remove(leaf);
        return insert(tightBox, f, props);
    }

    template<typename Callback>
    void queryPairs(Callback&& onPair) const {
        if (!root || root->isLeaf()) return;
        querySelf(root, onPair);
    }

    template<typename Callback>
    void queryAabb(const Aabb& queryBox, uint32_t mask, Callback&& onHit) const {
        if (!root) return;
        std::vector<const BvhNode*> stack;
        stack.reserve(64);
        stack.push_back(root);
        while (!stack.empty()) {
            const BvhNode* node = stack.back();
            stack.pop_back();
            if ((node->aggProps.containsUserCategories & mask) == 0) continue;
            if (!node->aabb.overlaps(queryBox)) continue;
            if (node->isLeaf()) {
                onHit(node->fixture);
            } else {
                stack.push_back(node->left);
                stack.push_back(node->right);
            }
        }
    }

    template<typename Callback>
    void queryRay(const Vec3& origin, const Vec3& dir, float maxT, uint32_t mask, Callback&& onHit) const {
        if (!root) return;
        Vec3 invDir{
            (std::fabs(dir.x) > 1e-8f) ? (1.0f / dir.x) : 1e30f,
            (std::fabs(dir.y) > 1e-8f) ? (1.0f / dir.y) : 1e30f,
            (std::fabs(dir.z) > 1e-8f) ? (1.0f / dir.z) : 1e30f
        };
        std::vector<const BvhNode*> stack;
        stack.reserve(64);
        stack.push_back(root);
        while (!stack.empty()) {
            const BvhNode* node = stack.back();
            stack.pop_back();
            if ((node->aggProps.containsUserCategories & mask) == 0) continue;
            if (!node->aabb.intersectsRay(origin, invDir, maxT)) continue;
            if (node->isLeaf()) {
                onHit(node->fixture);
            } else {
                stack.push_back(node->left);
                stack.push_back(node->right);
            }
        }
    }

    void clear() {
        destroySubtree(root);
        root = nullptr;
    }

    float fatMargin = 0.05f;

private:
    BvhNode* root = nullptr;

    void destroySubtree(BvhNode* node) {
        if (!node) return;
        destroySubtree(node->left);
        destroySubtree(node->right);
        delete node;
    }

    BvhNode* findBestSibling(const Aabb& box) const {
        BvhNode* cur = root;
        while (!cur->isLeaf()) {
            float area = cur->aabb.surfaceArea();
            float combinedArea = Aabb::merge(cur->aabb, box).surfaceArea();
            float costParent = 2.0f * combinedArea;
            float inheritanceCost = 2.0f * (combinedArea - area);

            auto childCost = [&](BvhNode* c) {
                float merged = Aabb::merge(c->aabb, box).surfaceArea();
                return c->isLeaf() ? (merged + inheritanceCost)
                                   : ((merged - c->aabb.surfaceArea()) + inheritanceCost);
            };
            float costLeft = childCost(cur->left);
            float costRight = childCost(cur->right);
            if (costParent < costLeft && costParent < costRight) break;
            cur = (costLeft < costRight) ? cur->left : cur->right;
        }
        return cur;
    }

    void refitUpwards(BvhNode* node) {
        while (node) {
            if (!node->isLeaf()) {
                node->aabb = Aabb::merge(node->left->aabb, node->right->aabb);
                node->aggProps.combine(node->left->aggProps, node->right->aggProps);
            }
            node = node->parent;
        }
    }

    template<typename Callback>
    void querySelf(const BvhNode* node, Callback&& onPair) const {
        if (!node || node->isLeaf() || !node->aggProps.mayContainSelfCollisions) return;
        querySelf(node->left, onPair);
        querySelf(node->right, onPair);
        querySubtrees(node->left, node->right, onPair);
    }

    template<typename Callback>
    void querySubtrees(const BvhNode* a, const BvhNode* b, Callback&& onPair) const {
        if (!a || !b) return;
        if (!AggregatedProperties::canSubtreesCollide(a->aggProps, b->aggProps)) return;
        if (!a->aabb.overlaps(b->aabb)) return;

        if (a->isLeaf() && b->isLeaf()) {
            if (a->leafProps.canCollideWith(b->leafProps)) {
                onPair(a->fixture, b->fixture);
            }
            return;
        }

        if (a->isLeaf()) {
            querySubtrees(a, b->left, onPair);
            querySubtrees(a, b->right, onPair);
        } else if (b->isLeaf()) {
            querySubtrees(a->left, b, onPair);
            querySubtrees(a->right, b, onPair);
        } else if (a->aabb.surfaceArea() > b->aabb.surfaceArea()) {
            querySubtrees(a->left, b, onPair);
            querySubtrees(a->right, b, onPair);
        } else {
            querySubtrees(a, b->left, onPair);
            querySubtrees(a, b->right, onPair);
        }
    }
};
