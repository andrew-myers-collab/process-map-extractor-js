# process-map-extractor-js

[![ci](https://github.com/andrew-myers-collab/process-map-extractor-js/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/process-map-extractor-js/actions/workflows/ci.yml)

Process maps drawn in Visio are locked inside files that nobody can query or diff. This tool opens a `.vsdx` file (a zip of XML parts), reads the shapes and connectors, and exports the graph as JSON and as a Mermaid flowchart. It also checks the drawing for common mistakes: dangling connectors, orphan shapes, and decisions with one exit. It is a JavaScript (Node) port of `process-map-extractor`, which is written in Python. Both give the same results on the same files. This port has no npm dependency: it reads the zip with `node:zlib` and has its own small XML reader.

## Quick start

Node 20 or later. No install step.

```
node bin/cli.js demo                                          # run the demo
node bin/cli.js mermaid samples/good_flow.vsdx
node bin/cli.js check samples/flawed_flow.vsdx                # exit code 1
node bin/cli.js extract samples/good_flow.vsdx --page Ship --out graph.json
node --test                                                   # run the tests
```

| Command | Result | Exit code |
|---|---|---|
| `extract FILE [--page NAME\|INDEX] [--out graph.json] [OPTIONS] [--data]` | Graph as JSON (stdout without `--out`) | 0 |
| `mermaid FILE [--page NAME\|INDEX] [--direction TD\|LR] [--out map.md] [OPTIONS]` | Fenced `mermaid` block. First page by default | 0 |
| `check FILE [OPTIONS]` | `PAGE ID message` lines, then `N findings` | 0 none, 1 findings, 2 unreadable file or bad option |
| `demo` | Runs the reader-option commands on `samples/` and prints a summary | 0 |

`OPTIONS` are the reader options. All four are off by default. A bad value gives exit 2.

| Option | Effect |
|---|---|
| `--kinds FILE.json` | User map from master name to node kind. See "Custom kind map" |
| `--group-depth N` | Scan groups down to N levels (1 to 16, default 1) |
| `--attach outer\|nearest-text` | Where a connector to a group child points. Default `outer` |
| `--links` | Pair off-page references across pages |

`extract --data` adds shape data and hyperlinks to each node.

A page selector is an exact, case-sensitive page name, or a 1-based number. An unknown page gives exit 2 and the list of page names. Error text for a bad file starts with `VSDX001` (bad zip or no `[Content_Types].xml`), `VSDX002` (a required part is missing) or `VSDX003` (XML does not parse). A bad kind map gives `KIND001`.

## Sample output

`node bin/cli.js mermaid samples/good_flow.vsdx`

```mermaid
flowchart TD
    n1(["Start"])
    n2["Enter order"]
    n3{"Stock ok?"}
    n4["Pick items"]
    n5(["End"])
    n6["Back order"]
    n7(["End 2"])
    n1 --> n2
    n2 --> n3
    n3 -->|"Yes"| n4
    n4 --> n5
    n3 -->|"No"| n6
    n6 --> n7
```

`node bin/cli.js check samples/flawed_flow.vsdx` (exit code 1)

```
Flawed 7 MAP001 node has empty text
Flawed 18 MAP002 connector has no source
Flawed 4 MAP003 nodes 4, 5 have the same text: 'Review'
Flawed 6 MAP004 decision has 1 exit(s), needs 2 or more
Flawed 9 MAP005 node has no connectors
Flawed 13 MAP007 exit of decision 3 has no label
No ends - MAP006 page has no terminator node
7 findings
```

JSON shape (`extract`): `{"file": ..., "pages": [{"name", "index", "nodes": [{"id", "text", "kind"}], "edges": [{"id", "from", "to", "label"}]}]}`. Ids are the Visio shape IDs as strings. `file` is the file name only. With `--links` the object has a top-level `"links"` key. With `--data` each node has `"data"` and `"hyperlinks"`.

## Rules

| ID | Fires when |
|---|---|
| MAP001 | A node has empty text (a connected shape without text) |
| MAP002 | A connector has no source or no target |
| MAP003 | Two nodes on one page have the same text, ignoring case and spaces. One finding per group |
| MAP004 | A decision has fewer than 2 outgoing edges |
| MAP005 | A node that is not a terminator has no edges |
| MAP006 | A page has no terminator, or every node has both an incoming and an outgoing edge (no start and no end). The page finding uses ID `-` |
| MAP007 | An edge that leaves a decision with 2 or more exits has an empty label |
| MAP008 | With `check --links` only: an off-page reference has no partner, or more than one |

Node kind comes from the master name (lower case, substring match): `decision`; `terminator`, `start`, `end`; `document`; `data`; `subprocess`, `predefined`; `connector` (an edge). No master, or any other name, gives `process`. Findings sort by rule ID, then by numeric shape ID.

## Custom kind map

Pass `--kinds FILE.json` to `extract`, `mermaid` or `check`:

```json
{"rules": [{"match": "approval gate", "kind": "decision"}]}
```

`kind` is one of `process`, `decision`, `terminator`, `document`, `data`, `subprocess`, `edge`. The tool compares `match` (lower case) as a substring of the master `NameU`, then of the master `Name`. The first rule that matches wins. An unknown `kind`, a missing file, or bad JSON gives exit 2 and `KIND001 <reason>`.

## Nested groups, links, and shape data

- `--group-depth N` scans groups down to N levels. `--attach nearest-text` points a connector at the nearest shape with text, starting at the child and going up. The default `outer` points at the top-level group.
- `--links` gives a shape whose master name contains `off-page` the kind `offpage`. A Hyperlink `SubAddress` that names another page pairs the shapes. Otherwise equal text pairs them (case and spaces ignored). `check --links` adds MAP008 and stops MAP005 for a linked shape.
- `extract --data` reads `Section N="Property"` (key is the cell `Label`, else the row name; keys sorted) and `Section N="Hyperlink"`. The tool reads `V` and does not evaluate formulas. A shape gets only its own rows.

## Design notes

- Direction comes only from `Connect` rows: source is the `ToSheet` of `BeginX`, target is the `ToSheet` of `EndX`. The tool never reads arrow cells or coordinates.
- A shape is an edge when its master says connector, or when it is the `FromSheet` of a `BeginX` or `EndX` row.
- The tool follows relationships. It never assumes a part name such as `page1.xml`.
- Each part is read with a 64 MB limit. The tool opens files read-only and never writes a `.vsdx`.
- Any bad part stops the run (exit 2), even when the page you selected is fine.
- `src/zip.js` reads the central directory of the zip and inflates entries with `node:zlib`. `src/xml.js` is a strict XML reader that resolves namespaces. It does not expand DTD entities.
- `src/pyfmt.js` writes JSON and quoted text the way Python does (`json.dumps(indent=2)` with `\uXXXX` escapes, `repr()` in MAP003), so the output is equal to the original byte for byte. Shape data uses a `Map`, because a plain JavaScript object would reorder numeric keys such as `"10"` before `"9"`.
- The tests in `golden/` compare the port with output that the original wrote on the same sample files. See `golden/README.md`.

## Differences from the original

- Not ported: the sample generator `tools/gen_samples.py`. The sample files in `samples/` are copies of the original files (they are generated, not drawn in Visio). The tests build small `.vsdx` files with their own helper in `tests/helpers.js`.
- Not ported: the Python unit tests. `node --test` runs new tests: golden, rule, input, and unit tests.
- New command `demo` (the original has no such command). It runs the same five commands as `gen_samples.py --demo-v2`, prints the same `$ ...` lines (with `node bin/cli.js` as the prefix), and adds one summary line at the end.
- Usage errors (unknown option, bad choice, missing file argument) give exit 2 as in the original, but the usage text is different. The command line parser is hand-written. It accepts `--option=value` and unique prefixes such as `--dir`.
- Text after the error code differs when it comes from the operating system, the zip reader, or the XML reader (for example the reason for `VSDX001`). The code itself, the exit code, and all other message text are the same.
- The XML reader accepts UTF-8 and UTF-16 with a byte order mark. It ignores an `encoding=` declaration, so an XML file in another encoding gives `VSDX003`. A DOCTYPE is skipped and its entities are not defined, so a reference to one gives `VSDX003`.
- The zip reader does not support zip64 or encrypted entries. Both give `VSDX001`.
- `--group-depth` takes plain decimal digits (no `_` separators). Shape IDs that are not plain ASCII digits sort as text.
- The README of the original has a build badge and a section on how the format features were checked. Both are left out here. The same limit applies: nested groups, links, and shape data were only checked against generated samples, not against a drawing saved by Visio.
- HTML output, SVG output and web pages: the original has none.

## Limits

- `.vsdx` only. No `.vsd` (binary) and no `.vssx` stencils.
- No layout, coordinates, images or layers.
- Without `--kinds`, a shape from a custom stencil with an unusual master name reads as `process`.
- Off-page pairing needs `--links`. It pairs shapes. It does not read connectors that Visio draws between pages.
- Shape data and hyperlinks are the shape's own rows. Rows a shape inherits from its master are not read.
- Without `--attach nearest-text`, a connector attached to a group child points to the top-level group. If that group has no text, MAP001 fires.
- The tool reads drawings. It does not judge whether a process is correct.
- The sample files were written by script, not drawn in Visio, so real files may differ.

## References

- ECMA-376 / ISO/IEC 29500-2, Open Packaging Conventions.
- Microsoft [MS-VSDX], Visio file format structure.
- Mermaid flowchart syntax documentation.

All data is synthetic.

## License

MIT. See [LICENSE](LICENSE).
