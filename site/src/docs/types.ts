import type { World } from "../../../typescript/src/world.js";
import type { CameraPreset, VisualHint } from "../scenarios/types.js";

export interface DocsSectionMeta {
  title: string;
  guideIds: string[];
}

export interface DocsGuideSummary {
  id: string;
  title: string;
  section: string;
  order: number;
  summary: string;
  tags: string[];
  sourceFile: string;
  exampleCount: number;
  snippetCount: number;
}

export interface DocsManifestV1 {
  schemaVersion: 1;
  version: string;
  packageVersion: string;
  gitCommit: string;
  builtAt: string;
  sections: DocsSectionMeta[];
  guides: DocsGuideSummary[];
  apiSymbolCount: number;
  apiMemberCount: number;
  scenarioCount: number;
  machineReadableFiles: Array<{ label: string; href: string }>;
}

export interface CompiledGuideSnippet {
  index: number;
  lang: string;
  mode: string;
  code: string;
  line: number;
}

export interface CompiledGuide {
  id: string;
  title: string;
  section: string;
  order: number;
  summary: string;
  tags: string[];
  sourceFile: string;
  examples: Array<{ id: string; label: string }>;
  benchmarks: Array<{ id: string; label: string }>;
  api: string[];
  toc: Array<{ level: number; id: string; text: string }>;
  snippets: CompiledGuideSnippet[];
  html: string;
  plainText: string;
}

export interface CompiledGuidesBundle {
  schemaVersion: 1;
  version: string;
  gitCommit: string;
  guides: CompiledGuide[];
}

export interface ApiParameterInfo {
  name: string;
  type: string;
  optional: boolean;
}

export interface ApiMemberEntry {
  id: string;
  name: string;
  qualifiedName: string;
  kind: "constructor" | "method" | "getter" | "property";
  signature: string;
  summary: string;
  sourceFile: string;
  line: number;
  parameters?: ApiParameterInfo[];
  returnType?: string;
  defaults?: string;
  units?: string;
  relatedGuides: string[];
  relatedScenarios: string[];
  relatedBenchmarks: string[];
}

export interface ApiSymbolEntry {
  id: string;
  name: string;
  qualifiedName: string;
  kind: "class" | "interface" | "type" | "function" | "const";
  group: string;
  signature: string;
  summary: string;
  sourceFile: string;
  line: number;
  extends?: string;
  members?: ApiMemberEntry[];
  parameters?: ApiParameterInfo[];
  returnType?: string;
  defaults?: string;
  units?: string;
  relatedGuides: string[];
  relatedScenarios: string[];
  relatedBenchmarks: string[];
}

export interface ApiReferenceV1 {
  schemaVersion: 1;
  version: string;
  gitCommit: string;
  generatedAt: string;
  groups: string[];
  symbols: ApiSymbolEntry[];
}

export type SearchScope = "all" | "guide" | "api" | "example";

export interface SearchDocument {
  id: string;
  targetId: string;
  kind: "guide" | "api" | "example";
  title: string;
  shortName?: string;
  subtitle: string;
  signature?: string;
  summary: string;
  tags: string[];
  headings: string[];
  excerpt: string;
  href: string;
  exampleHref?: string;
}

export interface SearchIndexV1 {
  schemaVersion: 1;
  version: string;
  documents: SearchDocument[];
}

export interface SearchResult {
  id: string;
  targetId: string;
  kind: "guide" | "api" | "example";
  title: string;
  subtitle: string;
  signature?: string;
  excerpt: string;
  href: string;
  exampleHref?: string;
  score: number;
}

export type PlaygroundParamValue = number | boolean | string;

export interface PlaygroundParamSpec {
  key: string;
  label: string;
  type: "number" | "boolean";
  unit?: string;
  default: PlaygroundParamValue;
  min?: number;
  max?: number;
  step?: number;
}

export interface PlaygroundQueryOverlay {
  ray?: {
    origin: [number, number, number];
    end: [number, number, number];
    hitPoint?: [number, number, number];
  };
  radiusProbe?: {
    center: [number, number, number];
    radius: number;
  };
}

export interface PlaygroundPreset {
  id: string;
  title: string;
  subtitle: string;
  summary: string;
  linkedExampleHref: string;
  linkedGuideSlug: string;
  camera: CameraPreset;
  showWater?: boolean;
  showJoints?: boolean;
  params: PlaygroundParamSpec[];
  setup(
    world: World,
    params: Record<string, PlaygroundParamValue>,
    registerVisual: (hint: VisualHint) => void,
    meta: Map<string, unknown>,
  ): void;
  measure(
    world: World,
    params: Record<string, PlaygroundParamValue>,
    step: number,
    meta: Map<string, unknown>,
  ): {
    readouts: Record<string, number>;
    queryOverlay?: PlaygroundQueryOverlay;
  };
  generateCode(
    params: Record<string, PlaygroundParamValue>,
    format: "npm" | "standalone",
  ): string;
}
