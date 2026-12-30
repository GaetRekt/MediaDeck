import deckyPlugin from "@decky/rollup";
import commonjs from "@rollup/plugin-commonjs";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

// hls.js and Shaka are built apart, into dist/players.js, and loaded only at the first playback or preview (src/engines.ts):
// Steam's start does not read them when no video is watched.
const players = {
  input: "./src/players.ts",
  plugins: [
    typescript({ tsconfig: false, include: ["src/players.ts"], compilerOptions: { target: "ES2020", module: "ESNext", moduleResolution: "node", strict: true, skipLibCheck: true, esModuleInterop: true } }),
    nodeResolve({ browser: true, preferBuiltins: false }),
    commonjs(),
  ],
  context: "globalThis",
  output: { file: "dist/players.js", format: "es", inlineDynamicImports: true, sourcemap: false },
};

// No source map in the plugin (2.5 MB of no use on the console). @decky/rollup forces
// `sourcemap: true` over any option given (its defaults are merged last), so it is turned off on what it returns. The map
// of a release can be built again from its tagged sources.
const main = deckyPlugin();
main.output = { ...main.output, sourcemap: false };
delete main.output.sourcemapPathTransform;

export default [main, players];
