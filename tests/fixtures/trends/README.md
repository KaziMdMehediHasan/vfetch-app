# Trends capture fixtures

One body per platform endpoint as the embedded browser's CDP capture sees it (`src/main/trends/capture.ts`),
plus one deliberately broken body per platform (`*-broken.json`: truncated, wrong types, an HTML
error page, a Relay error frame) that the parsers must survive without throwing.

The shapes follow the real responses the sites deliver (field names, nesting, string-typed counts,
`for (;;);` prefixes, newline-separated Relay frames); every id, handle, name, caption and signed
URL has been replaced with placeholder values. To refresh a fixture from a live capture, launch the
app with `VFETCH_TRENDS_DUMP=1` (bodies are written to `<userData>/trends-dump/`, or to the folder
the variable names when it is a path), pick the smallest body that still holds a few items, then
redact ids, handles, names and the signature parameters of every URL before committing it.
