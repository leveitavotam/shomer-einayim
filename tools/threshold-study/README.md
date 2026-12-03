# Threshold replay handoff

Implemented by Codex. This experiment does not modify extension settings or package assets.

The public workflow runs on the experiment branch. It uses the existing REPORTS_TOKEN to check out and write only to the private reports repository. It does not upload artifacts. A regular push is used for private checkpoints, preserving the previous experiment's files and history. The new files are under threshold-replay/. Rerun the original public job to read the latest private checkpoint and resume. Stop the old private workflow before running a replay.

## Inputs and comparability

- Site-test report at e4ae36a, source 322e4cf. The extension uses EfficientDet Lite0 and BlazeFace, with 64 physical pixels as the whole-image/tiled display boundary. Replay checks tile dimensions against the historical diagnostic geometry when present. The supported fallback is an approved row with both diagnostic maxima. Unknown display size is reported separately and uses the tiled path. DETR originally fetched by URL independently of the extension. Historical rows are therefore URL-linked observations.
- Benchmark at b90d5b1, source 7643e78. Use only the saved Lite0 + face entry. The benchmark Python implementation had the 64px rule explicitly, even though its source revision's extension still used 120px. Keep its own Python results, display sizes and labels separate. Commons labels are search terms and are never used as DETR ground truth. Benchmark site labels are the previous DETR bins, not confidence values.
- Stopped run at 4f31e0e. Preserve its files. Its MediaPipe/DINO cache is reused for new requests only if bytes hash to the same SHA-256 and the requested display bucket is already scored. Python/Chrome scores can differ due to decoding, canvas resampling and runtime. Original data does not prove the historical weight digests, because the original asset URLs used mutable revisions.
- Primary reference: DETR ResNet-50, historical Xenova Transformers.js use and fresh q8 replay. Score >=.50 is person, <.10 is no-person, intermediate is uncertain. The original summary sometimes used .20 for false-block triage. .10 follows analyze-fp.py and the benchmark bins. DETR is a reference label, never an adjudication. Optional DINO is a different detector and goes into separate metrics. DINO sampling is limited to artwork or uncertain DETR and capped at eight new calls per attempt.

## Timing and selection

Historical replay needs no detector installation. The first checkpoint is written before optional inference setup. The remaining budget prioritizes up to 32 Gordon Art product images, then plate and regression URLs without coverage. Gordon Art discovery uses the category, a second page, and a public Store API fallback. Source failures remain in private state. Thumbnails are resolved separately for review items. Historical thumbnails were not available for every URL and are labeled as unverified against the original reports.

The target is around 20 minutes. Budget comes from elapsed wall time since setup and is shared between fresh inference and thumbnails, with a 35-minute emergency job limit. The workflow may finish with partial coverage. A rerun resumes successful URL/SHA records, retries failed URLs within the attempt cap, and writes provisional and final outputs without altering the legacy scores. Separate timing measurements and cohort/size metrics are in summary.md.

The private review.html is self-contained. It supports the three adjudication choices, scores and URLs, local browser storage, and JSON export. If a thumbnail is absent, use the source link to inspect the input and understand why it was unavailable. Exported labels stay on the user's computer until intentionally added to the private reports repository. The historical row IDs are stable identifiers, distinct from a known content SHA-256.
