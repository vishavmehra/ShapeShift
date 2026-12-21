// Decorative window scenes (flat shapes, no text, no gradients). Each room has its own view.
// They are hidden from assistive technology: the room facts are in the text beside them.
// Colours here are illustration only; every text colour comes from css/site.css tokens.
const ARCH = "M6 150V62a54 54 0 0 1 108 0V150Z";
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const disc = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;

const boat = (x, y) =>
  `<path d="M${x} ${y}h30l-6 8h-18z" fill="#B8431F"/><path d="M${x + 14} ${y - 26}v24h12z" fill="#F4F8F7"/>`;

const scenes = {
  garden: {
    sky: "#BFE0E6",
    body: [
      rect(6, 84, 108, 20, "#8DBE98"),
      rect(6, 104, 108, 46, "#5E9A6E"),
      rect(80, 92, 4, 22, "#6B4F3A"),
      disc(82, 82, 15, "#3F7D52"),
      disc(30, 118, 3, "#E9C46A"),
      disc(46, 130, 3, "#F4F8F7"),
      disc(22, 138, 3, "#F4F8F7"),
    ],
  },
  seaview: {
    sky: "#BFE0E6",
    body: [
      disc(84, 46, 11, "#F2C14E"),
      rect(6, 78, 108, 72, "#2F7FA3"),
      rect(6, 96, 108, 4, "#4C9BBE"),
      rect(6, 112, 108, 4, "#4C9BBE"),
      rect(6, 130, 108, 4, "#4C9BBE"),
    ],
  },
  harbour: {
    sky: "#CDE3E8",
    body: [
      rect(6, 80, 108, 70, "#2B7A8C"),
      rect(6, 74, 70, 10, "#425A66"),
      boat(62, 112),
      rect(6, 126, 108, 4, "#3E93A5"),
    ],
  },
  budget: {
    sky: "#E4DACB",
    body: [
      rect(6, 70, 108, 80, "#D9CDBB"),
      rect(6, 100, 108, 3, "#C2B39E"),
      rect(6, 126, 108, 3, "#C2B39E"),
      rect(34, 84, 22, 30, "#4A6670"),
      rect(78, 118, 18, 20, "#B8431F"),
      disc(87, 108, 9, "#5E9A6E"),
      rect(6, 138, 108, 12, "#B9AB96"),
    ],
  },
};

/** An arched window onto a scene. `className` sizes it in CSS. */
export function arch(scene, className = "arch") {
  const { sky, body } = scenes[scene];
  return [
    `<svg class="${className}" viewBox="0 0 120 150" aria-hidden="true" focusable="false">`,
    `<path d="${ARCH}" fill="${sky}"/>`,
    ...body,
    `<path d="${ARCH}" fill="none" stroke="currentColor" stroke-width="5"/>`,
    `<path d="M60 8V150M6 100H114" stroke="currentColor" stroke-width="2.5" fill="none"/>`,
    "</svg>",
  ].join("");
}

export const sceneIds = Object.keys(scenes);
