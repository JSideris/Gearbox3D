#include "world.h"
#include "body.h"
#include "fixture.h"
#include "shape-cast.h"

// All motions are measured over the same interval. Restrict the outer
// loop to opted-in fixtures, but sweep their targets too (including
// kinematic bodies crossing the projectile's path).
float World::_earliestImpactTime(float dt) {
    sweepScratch.resize(fixturesList.size());
    for (const Fixture* f : fixturesList) {
        if (f->bvhNode < 0) continue;
        const Body* b = f->body;
        auto& motion = sweepScratch[f->worldIndex];
        if (b->isSleeping || b->type == ObjectType::FIXED_OBJECT) {
            motion = {{}, {}, f->aabb};
        } else {
            motion.delta = b->getVelocity() * dt;
            motion.angular = b->getAngularVelocity() * dt;
            motion.bounds = sweptAabb(*f, motion.delta, motion.angular);
        }
    }

    float earliest = 1;
    for (const Fixture* a : fixturesList) {
        if (a->bvhNode < 0 || !a->body->getCCDEnabled() || a->isSensor()) continue;
        const auto& ma = sweepScratch[a->worldIndex];
        const auto props = a->getCollisionProperties();
        for (const Fixture* b : fixturesList) {
            if (b->bvhNode < 0 || a->body == b->body || b->isSensor()) continue;
            if (a->id > b->id && b->body->getCCDEnabled()) continue;
            if (a->body->type != ObjectType::DYNAMIC_OBJECT && b->body->type != ObjectType::DYNAMIC_OBJECT) continue;
            const auto& mb = sweepScratch[b->worldIndex];
            if (!ma.bounds.overlaps(mb.bounds)) continue;
            if (!props.canCollideWith(b->getCollisionProperties()) ||
                a->body->isCollisionDisabledWith(b->body->id) ||
                b->body->isCollisionDisabledWith(a->body->id)) continue;

            // Already touching pairs are resolved by the ordinary manifold.
            // Skip stationary relative poses, including sleeping stacks.
            if ((ma.delta - mb.delta).magnitudeSquared() == 0 &&
                ma.angular.magnitudeSquared() == 0 && mb.angular.magnitudeSquared() == 0) continue;
            SweepHit hit;
            if (sweepFixtures(*a, *b, ma.delta, ma.angular, mb.delta, mb.angular, hit) &&
                hit.fraction > 0 && hit.fraction < earliest) {
                earliest = hit.fraction;
            }
        }
    }
    return earliest * dt;
}
