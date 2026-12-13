# Plan: Resize (ubah ukuran gambar dan PDF)

Goal: one local web app (Node 26, Express, multer memory, sharp, pdf-lib, plain HTML/CSS/JS) to resize/convert images and resize/compress PDFs.
UI text in Indonesian. No auth, no DB, nothing written to disk, listens on 127.0.0.1 only.

## Requirements
- REQ-1 One image per request (JPG/PNG/WebP, detected from content, not name or MIME). EXIF orientation applied, metadata stripped.
- REQ-2 Image size by `dimensions` (width and/or height) or `percent`. `keepAspect` (default true) fits inside the box; false with both sides stretches.
- REQ-3 No upscale unless `allowUpscale=true`; otherwise each target side is capped at the original (ratio kept when `keepAspect`).
- REQ-4 Output jpg, png or webp. `quality` applies to jpg/webp; png is lossless. Transparency to jpg is flattened on white.
- REQ-5 One PDF per request. Page size a4, a3, a5, letter, legal, custom mm, scale percent, or keep. Applies to all pages.
- REQ-6 Paper presets and custom follow each page's visual orientation (custom sides are swapped to match). Content is scaled proportionally and centered.
- REQ-7 Optional `compress`: re-encode embedded JPEGs with sharp at `quality`, same pixel size, replace only if smaller. Text and vectors untouched.
- REQ-8 Result downloads in the browser; UI shows size before, after and percent change, and warns when the result is bigger.
- REQ-9 Every field is validated on the server and restricted in the UI. Upload limit `MAX_UPLOAD_MB` (default 20).
- REQ-10 Errors never expose stack, paths or library messages. One JSON log line per request (requestId, route, status, ms, bytes in/out, error code; no file name or content).

## HTTP interface
`GET /` static files. `GET /api/config` returns `{"maxUploadMb":20}`. POSTs are `multipart/form-data`, exactly one file in field `file`.

| `POST /api/image` | Rule |
|---|---|
| mode | `dimensions` or `percent` (required) |
| width, height | integer 1..10000; dimensions mode needs at least one |
| percent | integer 1..400; required in percent mode |
| keepAspect, allowUpscale | `true`/`false`; defaults true, false |
| format | `jpg`, `png`, `webp` (required) |
| quality | integer 1..100, default 80 |

| `POST /api/pdf` | Rule |
|---|---|
| size | `keep`, `a4`, `a3`, `a5`, `letter`, `legal`, `custom`, `scale` (required) |
| widthMm, heightMm | 10..2000, up to 2 decimals; required for custom |
| scale | integer 10..400; required for scale |
| compress | `true`/`false`, default false; `keep` requires true |
| quality | integer 1..100, default 60 |

200: binary body with correct Content-Type and `Content-Disposition: attachment; filename="hasil.<ext>"`.
Error: `{"error":{"code":"...","message":"<Indonesian>","field":"<optional>"}}`
Codes: 400 `INVALID_FIELD`, `FILE_REQUIRED`, `TOO_MANY_FILES`; 404 `NOT_FOUND`; 413 `FILE_TOO_LARGE`; 415 `UNSUPPORTED_TYPE`; 422 `INVALID_FILE`, `IMAGE_TOO_LARGE`, `PDF_ENCRYPTED`, `PDF_TOO_MANY_PAGES`; 500 `INTERNAL`.
Limits: input and output image <= 40,000,000 pixels; output side <= 10000; PDF <= 500 pages; multer 1 file, <= 10 fields of <= 100 bytes. Unknown fields are ignored.

## Edge cases (all must be handled)
- PDF /Rotate 90/270: target is the visual size, so swap width/height in page space; rotation kept.
- CropBox differs from MediaBox or has a non-zero origin: scale the visible CropBox, clip content to it (hidden content stays hidden), set all page boxes to the new size.
- Annotations, links, filled form widgets: transform Rect and QuadPoints with the same scale and offset.
- Encrypted PDF (including owner password only): 422 `PDF_ENCRYPTED`. Never use `ignoreEncryption`.
- Corrupt, truncated, empty or renamed file, zero pages: 415 or 422, never 500, server stays up.
- Huge pixel count (small file, giant dimensions): sharp `limitInputPixels` gives `IMAGE_TOO_LARGE`; check computed output size too.
- Non-JPEG images in PDF (Flate, JPX, CCITT), CMYK, `/Decode`, `/DecodeParms`, filter chains: leave unchanged. Grayscale stays 1 channel. A failing image is skipped and logged, not fatal.
- Result bigger than original: image returns the result (UI warns); PDF with `size=keep` returns the original bytes; PDF with a new size returns the result (UI warns).
- Computed side below 1 px becomes 1. Animated WebP: first frame only. Signed PDF signatures become invalid (stated in UI and README).

## Acceptance criteria
- AC1 4000x3000, width=800: 800x600. percent=50: 2000x1500. keepAspect=false 500x500: 500x500.
- AC2 100x100, width=500: stays 100x100; with allowUpscale=true: 500x500.
- AC3 Each output format decodes as that format; EXIF-rotated input comes out upright; transparent PNG to jpg has white background.
- AC4 A4 portrait to A5: every page 420x595 pt (+-1), content centered, text still extractable. Landscape page to A4: 842x595.
- AC5 Rotated and cropped fixtures look correct (same visual content, centered, nothing hidden revealed).
- AC6 compress=true on a JPEG-heavy PDF gives a smaller file with same page count; on a text-only PDF with keep returns the original size.
- AC7 Each invalid field, missing file, two files, oversize, wrong type, encrypted and corrupt file returns the listed status and code with no internal detail.
- AC8 UI: Image and PDF tabs, file picker and drag-drop, only relevant fields shown, button disabled while processing, errors shown in Indonesian, usable at 375, 768, 1366 and 1920 px.
- AC9 `npm test` passes; `netstat` shows listener on 127.0.0.1 only; no file is created by a request.

## Tasks (repo: Resize)
| id | role | work | files | depends | ask first |
|---|---|---|---|---|---|
| T1 | BE | scaffold, server, upload limits, errors, logs, config | package.json, server.js, .env.example | - | none (deps already decided) |
| T2 | BE | image validation and resize (pure size function) | src/image.js, server.js | T1 | none |
| T3 | BE | pdf resize and JPEG compression | src/pdf.js, server.js | T1 | none |
| T4 | FE | UI, using the design skills first | public/index.html, app.js, style.css | T1 (contract above) | none |
| T5 | BE | unit, api and contract tests with generated fixtures (test worker model, not the implementer's) | test/*.test.js | T2, T3 | none |
| T6 | BE | OpenAPI, README, lesson line | docs/openapi.yaml, README.md, docs/agent-lessons.md | T2, T3 | none |
| T7 | FE | browser check at 4 widths, end-to-end of AC1-AC9, independent review | report.md | T4, T5, T6 | none |

`npm start` = `node --env-file-if-exists=.env server.js`; `npm test` = `node --test`. PORT default 3000.
