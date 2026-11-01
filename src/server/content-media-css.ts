export const CONTENT_MEDIA_CSS = `
.content-review{grid-template-columns:minmax(0,1.2fr) minmax(300px,1fr);margin-top:16px;align-items:start}
.content-review>.post-preview{grid-column:1;grid-row:1 / span 2}.content-review> :nth-child(2),.content-review> :nth-child(3){grid-column:2}.post-preview{position:sticky;top:16px}.post-preview h2{font-size:var(--st-fs-head);line-height:1.5}.post-preview-body{white-space:pre-wrap;line-height:1.9;font-size:var(--st-fs-body);overflow-wrap:anywhere}
[data-post-cover] img{width:100%;max-height:360px;object-fit:contain;background:var(--st-surface-2)}
.post-media-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}
.post-media-inspect{display:block;width:100%;padding:0;border:0;background:transparent;cursor:zoom-in}.post-media-inspect:focus-visible{outline:2px solid var(--st-primary);outline-offset:3px}[data-visual-progress] progress{width:100%;height:5px;accent-color:var(--st-primary)}
.post-media-grid figure{margin:0;min-width:0}.post-media-grid img{width:100%;height:100px;object-fit:contain;background:var(--st-surface-2)}
.post-media-grid figcaption{font-size:var(--st-fs-micro);display:flex;gap:4px;align-items:center;flex-wrap:wrap}.post-media-grid .btn{padding:4px 6px}
.post-media-placeholder{min-height:80px;display:grid;place-items:center;background:var(--st-surface-2);color:var(--st-muted);font-size:var(--st-fs-micro);padding:12px;text-align:center}
[data-image-upload]{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden}.post-media label:has([data-image-upload]){position:relative;cursor:pointer}.post-media label:has([data-image-upload]:focus-visible){outline:2px solid var(--st-primary);outline-offset:3px}
[data-media-feedback]:not(:empty){padding:8px 0;font-size:var(--st-fs-micro)}

@media(max-width:700px){.content-review{grid-template-columns:1fr}.content-review>.post-preview,.content-review> :nth-child(2),.content-review> :nth-child(3){grid-column:1;grid-row:auto}.post-media-grid .btn{min-height:44px}.post-preview{position:static}}
`;
