# UI Mock Workflow

- `*.html` are standalone page prototypes, with inline CSS and JavaScript. See README.md for the page map.
- For the current frontend iteration, edit only files under mock/. Do not sync changes into `src/server/` unless the user explicitly requests integration.
- Preserve fictional data labeling. Mock actions must never call production or local backend APIs.
- Preview with `python3 -m http.server 4181 --bind 127.0.0.1 --directory mock`, then open `/accounts.html`, or open the HTML file directly.
