// YAML files are parsed at build time by scripts/yaml-plugin.ts.
declare module '*.yaml' {
  const data: unknown;
  export default data;
}
