# Golden files

Each case is one command line. `manifest.json` lists the arguments, the exit code, and the file with the expected stdout (`*.out`).
A case can also have the exact `stderr` text or a `stderr_starts` prefix.

The files were made by running the original Python tool (`process-map-extractor`) on the sample files in `inputs/`. `inputs/` holds copies of `samples/`.
`demo_v2.out` is the output of the original demo commands (`python tools/gen_samples.py --demo-v2`) without the lines that name the files it wrote.

Cases by kind: `clean` (a drawing with no findings), `defects` (a drawing with planted defects), `options` (the reader options), `edge` (errors, loops, groups without options).
`tests/golden.test.js` runs each case in process, with `inputs/` as the working folder, and compares stdout, stderr, and the exit code.
All data is synthetic.
