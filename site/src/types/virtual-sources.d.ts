declare module "virtual:scenario-sources" {
  export const SCENARIO_SOURCES: Record<string, string>;
}

declare module "virtual:build-metadata" {
  export interface ThirdPartyEngineBuildMeta {
    packageName: string;
    version: string;
    license: string;
    entrypoint: string;
    bundleSha256: string;
  }

  export interface BuildMetadata {
    packageVersion: string;
    gitCommit: string;
    wasmStSha256: string;
    wasmMtSha256: string;
    standaloneSha256: string;
    wasmScalarSha256: string;
    scalarStandaloneSha256: string;
    scalarBundleAvailable: boolean;
    builtAt: string;
    toolchain: string;
    engines: {
      rapier3d: ThirdPartyEngineBuildMeta;
      jolt: ThirdPartyEngineBuildMeta;
      "cannon-es": ThirdPartyEngineBuildMeta;
    };
  }

  export const BUILD_METADATA: BuildMetadata;
}
