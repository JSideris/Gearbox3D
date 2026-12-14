declare module "three" {
  export const PCFSoftShadowMap: number;
  export const FrontSide: number;
  export const DoubleSide: number;

  export const MathUtils: {
    clamp(value: number, min: number, max: number): number;
  };

  export class Color {
    constructor(color?: number | string);
    setHex(hex: number): this;
    setRGB(r: number, g: number, b: number): this;
    getHex(): number;
  }

  export class Vector2 {
    x: number;
    y: number;
    constructor(x?: number, y?: number);
    set(x: number, y: number): this;
  }

  export class Vector3 {
    x: number;
    y: number;
    z: number;
    constructor(x?: number, y?: number, z?: number);
    set(x: number, y: number, z: number): this;
    copy(v: Vector3): this;
    clone(): Vector3;
    multiplyScalar(s: number): this;
    setScalar(s: number): this;
  }

  export class Euler {
    x: number;
    y: number;
    z: number;
    constructor(x?: number, y?: number, z?: number, order?: string);
  }

  export class Quaternion {
    x: number;
    y: number;
    z: number;
    w: number;
    constructor(x?: number, y?: number, z?: number, w?: number);
    set(x: number, y: number, z: number, w: number): this;
    copy(q: Quaternion): this;
    setFromEuler(euler: Euler): this;
    slerpQuaternions(qa: Quaternion, qb: Quaternion, t: number): this;
    toArray(): [number, number, number, number];
  }

  export class Matrix4 {
    elements: number[];
    compose(position: Vector3, quaternion: Quaternion, scale: Vector3): this;
  }

  export class Texture {
    dispose(): void;
  }

  export class WebGLRenderTarget {
    texture: Texture;
    dispose(): void;
  }

  export class Object3D {
    name: string;
    visible: boolean;
    children: Object3D[];
    position: Vector3;
    rotation: Vector3;
    quaternion: Quaternion;
    scale: Vector3;
    castShadow: boolean;
    receiveShadow: boolean;
    userData: Record<string, unknown>;
    add(...objects: Object3D[]): this;
    remove(...objects: Object3D[]): this;
    lookAt(x: number | Vector3, y?: number, z?: number): void;
  }

  export class Scene extends Object3D {
    environment: Texture | null;
    environmentIntensity: number;
    background: Color | Texture | null;
  }

  export class Group extends Object3D {}

  export class Camera extends Object3D {}

  export class PerspectiveCamera extends Camera {
    fov: number;
    aspect: number;
    near: number;
    far: number;
    constructor(fov?: number, aspect?: number, near?: number, far?: number);
    updateProjectionMatrix(): void;
  }

  export class OrthographicCamera extends Camera {
    left: number;
    right: number;
    top: number;
    bottom: number;
    near: number;
    far: number;
    constructor(
      left?: number,
      right?: number,
      top?: number,
      bottom?: number,
      near?: number,
      far?: number,
    );
    updateProjectionMatrix(): void;
  }

  export class Light extends Object3D {
    intensity: number;
    constructor(color?: number, intensity?: number);
  }

  export class AmbientLight extends Light {}

  export class HemisphereLight extends Light {
    constructor(skyColor?: number, groundColor?: number, intensity?: number);
  }

  export class DirectionalLight extends Light {
    shadow: {
      camera: OrthographicCamera;
      mapSize: { set(w: number, h: number): void };
      normalBias: number;
    };
  }

  export class BufferAttribute {
    array: ArrayLike<number> & { set?(src: ArrayLike<number>): void };
    itemSize: number;
    needsUpdate: boolean;
    constructor(array: ArrayLike<number>, itemSize: number);
  }

  export class Float32BufferAttribute extends BufferAttribute {}

  export class BufferGeometry {
    attributes: Record<string, BufferAttribute>;
    setAttribute(name: string, attribute: BufferAttribute): this;
    setIndex(index: number[] | BufferAttribute | null): this;
    computeVertexNormals(): void;
    computeBoundingSphere(): void;
    dispose(): void;
  }

  export class BoxGeometry extends BufferGeometry {
    constructor(width?: number, height?: number, depth?: number);
  }

  export class SphereGeometry extends BufferGeometry {
    constructor(
      radius?: number,
      widthSegments?: number,
      heightSegments?: number,
    );
  }

  export class CylinderGeometry extends BufferGeometry {
    constructor(
      radiusTop?: number,
      radiusBottom?: number,
      height?: number,
      radialSegments?: number,
    );
  }

  export class CapsuleGeometry extends BufferGeometry {
    constructor(
      radius?: number,
      length?: number,
      capSegments?: number,
      radialSegments?: number,
    );
  }

  export class PlaneGeometry extends BufferGeometry {
    constructor(width?: number, height?: number);
  }

  export class Material {
    dispose(): void;
  }

  export class MeshBasicMaterial extends Material {
    color: Color;
    wireframe: boolean;
    transparent: boolean;
    opacity: number;
    constructor(params?: Record<string, unknown>);
  }

  export class MeshStandardMaterial extends Material {
    color: Color;
    wireframe: boolean;
    transparent: boolean;
    opacity: number;
    constructor(params?: Record<string, unknown>);
  }

  export class ShadowMaterial extends Material {
    opacity: number;
    constructor(params?: Record<string, unknown>);
  }

  export class LineBasicMaterial extends Material {
    color: Color;
    constructor(params?: Record<string, unknown>);
  }

  export class Mesh extends Object3D {
    geometry: BufferGeometry;
    material: Material;
    constructor(geometry?: BufferGeometry, material?: Material);
  }

  export class InstancedMesh extends Mesh {
    count: number;
    instanceMatrix: { needsUpdate: boolean };
    instanceColor: { needsUpdate: boolean } | null;
    constructor(geometry: BufferGeometry, material: Material, count: number);
    setMatrixAt(index: number, matrix: Matrix4): void;
    setColorAt(index: number, color: Color): void;
    computeBoundingSphere(): void;
    dispose(): void;
  }

  export class LineSegments extends Object3D {
    geometry: BufferGeometry;
    material: Material;
    constructor(geometry?: BufferGeometry, material?: Material);
  }

  export class GridHelper extends LineSegments {
    constructor(
      size?: number,
      divisions?: number,
      colorCenterLine?: number,
      colorGrid?: number,
    );
    dispose(): void;
  }

  export interface Intersection {
    distance: number;
    point: Vector3;
    object: Object3D;
    instanceId?: number;
  }

  export class Raycaster {
    ray: {
      origin: Vector3;
      direction: Vector3;
    };
    setFromCamera(coords: { x: number; y: number }, camera: Camera): void;
    intersectObjects(
      objects: Object3D[],
      recursive?: boolean,
    ): Intersection[];
  }

  export class PMREMGenerator {
    constructor(renderer: WebGLRenderer);
    fromScene(scene: Scene, sigma?: number): WebGLRenderTarget;
    dispose(): void;
  }

  export class WebGLRenderer {
    domElement: HTMLCanvasElement;
    shadowMap: {
      enabled: boolean;
      type: number;
    };
    constructor(params?: {
      canvas?: HTMLCanvasElement;
      alpha?: boolean;
      antialias?: boolean;
    });
    setPixelRatio(value: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
  }
}

declare module "three/addons/geometries/RoundedBoxGeometry.js" {
  import type { BufferGeometry } from "three";
  export class RoundedBoxGeometry extends BufferGeometry {
    constructor(
      width?: number,
      height?: number,
      depth?: number,
      segments?: number,
      radius?: number,
    );
  }
}

declare module "three/addons/environments/RoomEnvironment.js" {
  import type { Scene } from "three";
  export class RoomEnvironment extends Scene {
    constructor();
    dispose(): void;
  }
}
