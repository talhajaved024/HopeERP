/**
 * The club's round stamp, redrawn as SVG from the paper receipt (owner's sample, 16 Dec 2026):
 * a thick and a thin outer ring, "-HOPE CLUB-" along the top, the contact number along the
 * bottom, a dot–star–dot mark on each side, and the logo inside a thin and a thick inner ring.
 * Built here rather than kept as a file so the number follows ORG_PHONE. It is placed in the
 * receipt as an <img> data URI: the template engine never inserts raw markup, and the PDF
 * renderer has no network access (the logo is embedded the same way).
 */

const INK = "#1C3F7A";

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A five-pointed star centred on (cx, cy). */
function star(cx: number, cy: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.42;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `<polygon points="${points.join(" ")}" fill="${INK}"/>`;
}

/** A dot, a star and a dot, following the ring at 9 or 3 o'clock. */
function sideMark(side: -1 | 1): string {
  const x = 100 + side * 75;
  return `<circle cx="${x + side * 1.6}" cy="86" r="1.8" fill="${INK}"/>${star(x, 100, 6.2)}<circle cx="${x + side * 1.6}" cy="114" r="1.8" fill="${INK}"/>`;
}

export interface StampOptions {
  /** data: URI of the logo, drawn in the centre ("" leaves the centre empty). */
  logo: string;
  /** Printed along the bottom, e.g. "+92 3260666778". */
  contact: string;
  /** Along the top. */
  name?: string;
}

/** The stamp as a standalone SVG document (200 × 200 user units). */
export function stampSvg({ logo, contact, name = "HOPE CLUB" }: StampOptions): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 200" width="200" height="200">`,
    `<defs>`,
    // Top: left to right over the top, letters standing outward from the centre.
    `<path id="top" d="M 31,100 A 69,69 0 0 1 169,100"/>`,
    // Bottom: left to right under the bottom, letters standing toward the centre (upright).
    `<path id="bottom" d="M 20,100 A 80,80 0 0 0 180,100"/>`,
    `</defs>`,
    `<circle cx="100" cy="100" r="99" fill="#FFFFFF"/>`,
    `<circle cx="100" cy="100" r="94.5" fill="none" stroke="${INK}" stroke-width="7"/>`,
    `<circle cx="100" cy="100" r="87.5" fill="none" stroke="${INK}" stroke-width="1.6"/>`,
    `<circle cx="100" cy="100" r="61" fill="none" stroke="${INK}" stroke-width="1.6"/>`,
    `<circle cx="100" cy="100" r="55.5" fill="none" stroke="${INK}" stroke-width="5"/>`,
    `<g font-family="'Arial Rounded MT Bold', Arial, 'Liberation Sans', Helvetica, sans-serif" font-weight="700" fill="${INK}">`,
    `<text font-size="19.5" letter-spacing="-0.4"><textPath href="#top" xlink:href="#top" startOffset="50%" text-anchor="middle">-${escapeXml(name)}-</textPath></text>`,
    `<text font-size="15.5" letter-spacing="-0.5"><textPath href="#bottom" xlink:href="#bottom" startOffset="50%" text-anchor="middle">Contact:${escapeXml(contact)}</textPath></text>`,
    `</g>`,
    sideMark(-1),
    sideMark(1),
    logo ? `<image href="${logo}" xlink:href="${logo}" x="63" y="66" width="74" height="63.4" preserveAspectRatio="xMidYMid meet"/>` : "",
    `</svg>`,
  ].join("");
}

export function stampDataUri(options: StampOptions): string {
  return `data:image/svg+xml;base64,${Buffer.from(stampSvg(options)).toString("base64")}`;
}
