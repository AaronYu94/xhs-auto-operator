/**
 * Rovi's character, drawn once and shared: server pages render it inline, the React workspace imports it, and the
 * Rovi panel script embeds this exact function (`String(roviSvg)`), so the three can never drift apart.
 * Geometry from the approved board (mock/rovi-fold.html). The function body must stay plain JavaScript.
 */
export const ROVI_STATES = ['idle', 'thinking', 'working', 'waiting', 'success', 'alert', 'sleeping'] as const;
export type RoviState = (typeof ROVI_STATES)[number];
export const EXPRESSION: Record<string, string> = { idle: 'default', thinking: 'thinking', working: 'focused', waiting: 'default', success: 'happy', alert: 'confused', sleeping: 'sleeping' };
export const ROVI_DEFS='<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>'
+'<linearGradient id="rv-pf" x1=".1" y1="0" x2=".75" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="#f9f8ff"/><stop offset="1" stop-color="#dcd4ff"/></linearGradient>'
+'<linearGradient id="rv-pl" x1="0" y1="0" x2=".85" y2="1"><stop stop-color="#ece9ff"/><stop offset=".6" stop-color="#c4b5ff"/><stop offset="1" stop-color="#7353e6"/></linearGradient>'
+'<linearGradient id="rv-pr" x1="1" y1="0" x2="0" y2="1"><stop stop-color="#e4dfff"/><stop offset=".55" stop-color="#c6b8ff"/><stop offset="1" stop-color="#9074eb"/></linearGradient>'
+'<linearGradient id="rv-pc" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ede9ff"/><stop offset=".38" stop-color="#a086fa"/><stop offset=".7" stop-color="#7353db"/><stop offset="1" stop-color="#d7cfff"/></linearGradient>'
+'<radialGradient id="rv-fg" cx=".35" cy=".12" r=".95"><stop stop-color="#45327d"/><stop offset=".25" stop-color="#171335"/><stop offset=".7" stop-color="#0b0925"/><stop offset="1" stop-color="#211448"/></radialGradient>'
+'<linearGradient id="rv-fr" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a898ff"/><stop offset=".3" stop-color="#34266e"/><stop offset=".75" stop-color="#0f092d"/><stop offset="1" stop-color="#9c87fb"/></linearGradient>'
+'<radialGradient id="rv-gs"><stop stop-color="#a393ee" stop-opacity=".4"/><stop offset=".55" stop-color="#b5a5f5" stop-opacity=".18"/><stop offset="1" stop-color="#cfc3ff" stop-opacity="0"/></radialGradient>'
+'<filter id="rv-eg" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.4"/></filter>'
+'<filter id="rv-ps" x="-30%" y="-30%" width="160%" height="180%"><feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#8570ce" flood-opacity=".14"/></filter>'
+'</defs></svg>';
export const EYES='<g class="rv-eye rv-eye-default"><path d="m119 153 2 25m40-15 2 27"/></g>'
+'<g class="rv-eye rv-eye-thinking"><path d="m126 169 4-1m36 14 6-1"/></g>'
+'<g class="rv-eye rv-eye-happy"><path d="M123 172q4-11 10 0m31 13q4-11 10 0"/></g>'
+'<g class="rv-eye rv-eye-focused"><path d="m123 161 9 8-8 5m50 2-9 3 8 8" stroke-width="4"/></g>'
+'<g class="rv-eye rv-eye-confused" stroke-width="4"><path d="M123 160c0-7 12-6 11 1s-7 4-6 11m1 7v.5m34-6c0-7 12-6 11 1s-7 4-6 11m1 7v.5"/></g>'
+'<g class="rv-eye rv-eye-sleeping"><path d="M122 169q5 9 12 2m29 11q6 9 12 2" stroke-width="4"/></g>';
export function roviSvg(state = 'idle', cls = '') {
  const tiny=/is-tiny/.test(cls||'');
  return '<svg class="rv-mascot '+(cls||'')+'" data-state="'+state+'" data-expression="'+(EXPRESSION[state] ?? 'default')+'" viewBox="0 0 300 280" aria-hidden="true" focusable="false">'
  +(tiny?'':'<ellipse class="rv-shadow" cx="155" cy="252" rx="93" ry="14" fill="url(#rv-gs)"/>')
  +'<g class="rv-rig"><g class="rv-wr"'+(tiny?'':' filter="url(#rv-ps)"')+'><path d="m151 94 120-62q5-4 3 3l-2 142-51 29Z" fill="url(#rv-pr)" stroke="#c1b2ff" stroke-width="1.2" stroke-linejoin="round"/><path d="m271 32-42 96 43 49Z" fill="#f2efff" fill-opacity=".75"/><path d="m151 94 78 34 42-96Z" fill="url(#rv-pr)"/><path d="m271 32-42 96" stroke="#f9f7ff" stroke-width="1.2"/></g>'
  +'<g class="rv-wl"'+(tiny?'':' filter="url(#rv-ps)"')+'><path d="M32 21q-5-3-3 4l62 148 49-64Z" fill="url(#rv-pl)" stroke="#ad98fb" stroke-width="1.2" stroke-linejoin="round"/><path d="m31 23 60 150-10-33Z" fill="#d2c4ff" fill-opacity=".6"/><path d="m31 23 109 86" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="1.3"/></g>'
  +'<g class="rv-body"><path d="M91 151C102 130 119 117 139 109L200 159 224 224C202 238 131 219 102 194C89 181 84 166 91 151Z" fill="url(#rv-pc)" stroke="#a38aed" stroke-width=".8"/><path d="M92 155C103 135 119 118 139 109L200 159 202 190C164 188 114 175 92 155Z" fill="url(#rv-fg)"/><path d="M100 183C125 202 175 216 224 224L272 177 173 136Z" fill="url(#rv-pf)"/><path d="m224 224-20-63 68 16Z" fill="#e8e1ff"/></g>'
  +'<g class="rv-face"><path d="M94 150C103 130 133 129 160 141C190 154 210 178 204 198C198 218 163 220 134 208C104 196 82 175 94 150Z" fill="url(#rv-fr)"/><path d="M97 151C106 133 133 132 159 144C187 157 207 179 201 197C195 215 164 217 135 205C107 194 86 175 97 151Z" fill="url(#rv-fg)" stroke="#110b30" stroke-width="1.5"/>'
  +(tiny?'':'<g fill="none" stroke="#bd9aff" stroke-width="11" stroke-linecap="round" filter="url(#rv-eg)" opacity=".8">'+EYES+'</g>')
  +'<g fill="none" stroke="#fff" stroke-width="'+(tiny?8:6)+'" stroke-linecap="round" stroke-linejoin="round">'+EYES+'</g></g>'
  +'<g class="rv-body"><path d="M31 21C116 66 225 118 272 177L224 224C187 142 112 81 31 21Z" fill="url(#rv-pf)" stroke="#eee9ff" stroke-width="1.1" stroke-linejoin="round"/><path d="M31 21C116 66 225 118 272 177C201 147 116 83 31 21Z" fill="#fdfcff"/><path d="M194 153C208 177 217 201 224 224L272 177Z" fill="#f3f0ff"/>'
  +(tiny?'':'<path d="m242 173 8 4q3 1 0 4l-4 2-3 6q-2 3-4 0l2-7-3-4q-2-5 4-5Z" fill="none" stroke="#8063f6" stroke-width="2.8" stroke-linejoin="round"/>')+'</g></g>'
  +'<g class="rv-sym rv-speed" fill="none" stroke="#b9a5fa" stroke-width="3" stroke-linecap="round" opacity=".35"><path d="m21 142 39 14m-45 2 43 15m-33 4 32 11"/></g>'
  +'<g class="rv-sym rv-rays" fill="none" stroke="#ffbd32" stroke-width="5" stroke-linecap="round"><path d="m33 56 14 5m0-30 9 13M27 39l13 9"/></g>'
  +'<g class="rv-sym rv-alert" transform="rotate(19 244 42)"><rect x="234" y="16" width="20" height="48" rx="10" fill="#8060ff"/><path d="M244 24v20m0 11v1" stroke="white" stroke-width="6" stroke-linecap="round"/></g>'
  +'<g class="rv-sym rv-clock" fill="none" stroke="#7b59ff" stroke-width="4"><circle cx="245" cy="48" r="22"/><path class="rv-hand" d="M245 34v14l10 4" stroke-linecap="round"/></g>'
  +'<g class="rv-sym rv-zz" fill="none" stroke="#8b6aff" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"><path d="M227 52h13l-13 17h13m9-43h11l-11 15h11"/></g></svg>';
}
