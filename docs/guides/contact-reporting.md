# Contact reporting

Enable reporting before stepping. It works independently of diagnostic overlays and the collision lifecycle event flags.

```ts
world.setContactReportingEnabled(true);
world.onContactImpulse = (hit) => {
  if (hit.impactSpeed > 3) {
    console.log(hit.fixtureIdA, hit.fixtureIdB, hit.normalImpulse);
  }
};
world.step();

let loadImpulse = 0;
for (const sample of wheelFixture.getContacts()) {
  loadImpulse += sample.normalImpulse;
}
```

- `world.getContacts()` returns reusable views of all solved points and sensor overlaps from the most recent step, including intermediate velocity substeps. Each sample carries a zero-based `substep` and a feature `contactKey`. Sleeping pairs that skip solving do not generate solved samples.
- `body.getContacts()` and `fixture.getContacts()` produce filtered arrays of those same views. IDs use external IDs where assigned and otherwise fall back to internal IDs. Use `internalBodyIdA`, `internalFixtureIdA` and the corresponding B properties to look up wrappers directly.
- The normal points from A to B. The impulse on B is the sum of `normal * normalImpulse`, `tangent1 * tangentImpulse1` and `tangent2 * tangentImpulse2`. The opposite impulse acts on A. The reported speed is pre-solve relative closing speed along the normal at the contact point, including angular motion.
- Sum individual `normalImpulse` values for a load across samples. Alternatively, read `pairNormalImpulse` once for each fixture pair. It repeats the whole-step scalar total on every sample.
- Sensor overlaps have `isSensor === true` and zero impulses. Negative depths indicate speculative contacts. Only points with positive normal impulse invoke `onContactImpulse`, including sustained support. Defer world mutations until after callbacks finish.
- Copy any needed scalar values before stepping, mutating or destroying the world. The arrays and rows are reused. Native buffers grow to peak demand without truncating contacts, subject to available WASM memory. Disable reporting to clear the stream and stop collection.
