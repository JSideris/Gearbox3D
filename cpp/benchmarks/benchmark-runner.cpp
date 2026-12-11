#include <iostream>
#include <chrono>
#include "world.h"
#include "body.h"

int main() {
    World world;
    world.setTimeStep(1.0f / 60.0f);
    world.setGravity(0.0f, -9.81f, 0.0f);

    constexpr int BODY_COUNT = 2000;
    constexpr int STEPS = 300;

    for (int i = 1; i <= BODY_COUNT; ++i) {
        MockVal opts;
        opts["x"] = static_cast<float>((i % 50) * 3);
        opts["y"] = static_cast<float>((i / 50) * 3);
        opts["z"] = static_cast<float>((i % 7) * 3);
        opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
        opts["radius"] = 0.5f;
        world.createBody(i, opts);
    }

    auto start = std::chrono::steady_clock::now();
    for (int s = 0; s < STEPS; ++s) {
        world.step();
    }
    auto end = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(end - start).count();

    std::cout << "Gearbox3D Starter Benchmark: " << BODY_COUNT << " bodies x " << STEPS
              << " steps = " << ms << " ms (" << (ms / STEPS) << " ms/step)\n";
    return 0;
}
