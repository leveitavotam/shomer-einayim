# Viewport scheduling experiment

Codex configured this independent GitHub Actions benchmark. The deployed extension is unchanged. The harness copies the extension and applies a candidate scheduler to the copy: images intersecting the viewport are promoted immediately, while the existing 800 px prefetch window receives a 180 ms grace period. Every other setting and model stays the same.

Three sequential A/B pairs on one runner alternate variant order. Each variant starts with a fresh profile, measures cold loading and a scroll, revisits the same fixture with the persisted profile, and measures eight instances of one URL. The local server controls bytes and response delay. The private report contains first and 90th-percentile visible decision times, time after scrolling, HTTP request counts, observed verdict differences, and sampled unverified exposures. A previously reviewed AliExpress regression is fetched from the private reports data when available and its measured verdict is recorded. Public logs and artifacts contain no benchmark results.

The controlled fixture is the first step. Compare live retail/news pages after a reproducible benefit on this fixture. Response counts measure HTTP requests, not model invocations. Visibility is sampled once per rendered frame. The workflow writes results to the private viewport-perf branch, independently of the artwork study.
