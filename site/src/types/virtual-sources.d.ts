declare module "virtual:scenario-sources" {
  export const SCENARIO_SOURCES: Record<string, string>;
}

declare module "virtual:build-metadata" {
  export interface BuildMetadata {
    packageVersion: string;
    gitCommit: string;
    wasmStSha256: string;
    wasmMtSha256: string;
    standaloneSha256: string;
    builtAt: string;
  }
  export const BUILD_METADATA: BuildMetadata;
}
