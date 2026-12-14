# Third-Party Notices

This document records third-party open-source software notices, separated between the **Core Engine WebAssembly Binaries** distributed in the `gearbox3d` npm package and the **Project Website & Benchmark Suite** bundle built exclusively for the static website (`site/`).

---

## Core Engine WebAssembly Binaries (`gearbox3d` npm package)

Gearbox3D incorporates the following third-party open-source software in its distributed WebAssembly binaries.

### Google Highway

- **Repository:** https://github.com/google/highway
- **Revision:** `d8642f6`
- **License:** Dual-licensed under the Apache License 2.0 or the BSD 3-Clause License. Gearbox3D elects the **BSD 3-Clause License**.

```text
Copyright (c) The Highway Project Authors. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1.  Redistributions of source code must retain the above copyright notice, this
    list of conditions and the following disclaimer.

2.  Redistributions in binary form must reproduce the above copyright notice,
    this list of conditions and the following disclaimer in the documentation
    and/or other materials provided with the distribution.

3.  Neither the name of the copyright holder nor the names of its
    contributors may be used to endorse or promote products derived from
    this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## Project Website & Benchmark Suite (`site/` static bundle only)

The following third-party packages are pinned in `site/package.json` and bundled exclusively into the static documentation and cross-engine benchmark website (`dist/site/`). They are **not** included in the `gearbox3d` npm package or core WASM binaries.

### Rapier 3D (`@dimforge/rapier3d-compat`)

- **Repositories:** https://github.com/dimforge/rapier.js / https://github.com/dimforge/rapier
- **Pinned Version:** `0.21.0`
- **License:** Apache License, Version 2.0 (`Apache-2.0`)
- **Static Bundle Copy:** `dist/site/rapier-LICENSE.txt`

```text
Copyright (c) Dimforge / Rapier Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### JoltPhysics.js (`jolt-physics`)

- **Repositories:** https://github.com/jrouwe/JoltPhysics.js / https://github.com/jrouwe/JoltPhysics
- **Pinned Version:** `1.1.2`
- **License:** MIT License (`MIT`)
- **Static Bundle Copy:** `dist/site/jolt-LICENSE.txt`

```text
MIT License

Copyright (c) 2022-2024 Jorrit Rouwe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Cannon-es (`cannon-es`)

- **Repositories:** https://github.com/pmndrs/cannon-es / https://github.com/schteppe/cannon.js
- **Pinned Version:** `0.20.0`
- **License:** MIT License (`MIT`)
- **Static Bundle Copy:** `dist/site/cannon-es-LICENSE.txt`

```text
Copyright (c) 2015 cannon.js Authors

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

### Three.js (`three`)

- **Repository:** https://github.com/mrdoob/three.js
- **Pinned Version:** `0.170.0`
- **License:** MIT License (`MIT`)
- **Static Bundle Copy:** `dist/site/three-LICENSE.txt`

```text
The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### Inter & JetBrains Mono Fonts (`@fontsource/inter`, `@fontsource/jetbrains-mono`)

- **Repositories:** https://github.com/fontsource/font-files (upstream: https://rsms.me/inter/, https://www.jetbrains.com/lp/mono/)
- **Pinned Versions:** `@fontsource/inter@5.3.0`, `@fontsource/jetbrains-mono@5.3.0`
- **License:** SIL Open Font License 1.1 (`OFL-1.1`)
- **Static Bundle Copies:** `dist/site/inter-LICENSE.txt`, `dist/site/jetbrains-mono-LICENSE.txt`
