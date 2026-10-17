/* Linear outline glyphs inspired by each DLE favicon — stroke only. */
const GLYPHS = [
  // Centumth — magnifying glass + mark
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="5.5"/>
    <path d="M15 15.5 19.5 20"/>
    <path d="M8.6 10.5h3.8M10.5 8.6v3.8"/>
  </svg>`,
  // Majority — simple face
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="7.5"/>
    <circle cx="9.2" cy="11" r="0.9" fill="currentColor" stroke="none"/>
    <circle cx="14.8" cy="11" r="0.9" fill="currentColor" stroke="none"/>
    <path d="M9 14.6c1.1 1.3 4.9 1.3 6 0"/>
  </svg>`,
  // MapTap — heart + globe ring
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 19.2S5.2 14.6 5.2 9.8A3.7 3.7 0 0 1 12 7.6a3.7 3.7 0 0 1 6.8 2.2c0 4.8-6.8 9.4-6.8 9.4Z"/>
    <circle cx="12" cy="11.2" r="2.6"/>
    <path d="M9.4 11.2h5.2M12 8.6v5.2"/>
  </svg>`,
  // Size It Up — rising bars / scale
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 18V11"/>
    <path d="M10 18V8"/>
    <path d="M15 18V13"/>
    <path d="M20 18V6"/>
    <path d="M4.5 18.5h16"/>
  </svg>`,
  // Top 5 — five tick marks / podium bars
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 17V9"/>
    <path d="M9 17V7"/>
    <path d="M13 17v-5"/>
    <path d="M17 17V8"/>
    <path d="M21 17v-3"/>
    <path d="M4.5 18.5h17"/>
  </svg>`,
  // Trivmount — mountain peak + horns hint
  `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 18.5 9 8l3 5 2.2-3.6L20.5 18.5Z"/>
    <path d="M9 8 7.2 4.8"/>
    <path d="M14.2 9.4 16.4 5.6"/>
  </svg>`,
];

const field = document.getElementById("field");
const cols = 14;
const rows = 12;
const total = cols * rows;

for (let i = 0; i < total; i++) {
  const cell = document.createElement("div");
  cell.className = "cell";
  // Stagger so rows don't look like identical columns
  const glyph = GLYPHS[(i + Math.floor(i / cols) * 2) % GLYPHS.length];
  cell.innerHTML = glyph;
  field.appendChild(cell);
}
