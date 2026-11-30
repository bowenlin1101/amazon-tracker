// Product pictures. The database has no images, so each product gets a
// simple illustration of its type (headphones, frying pan, teddy bear, ...),
// coloured by its brand. All drawn as inline SVG, so nothing is downloaded.

const BRAND_COLORS = {
  Northwind: '#3b82f6', Maplecraft: '#dc2626', Aurora: '#8b5cf6', Polar: '#0ea5e9', Summit: '#16a34a',
  Harbor: '#0f766e', Cedar: '#b45309', Lumen: '#eab308', Vertex: '#334155', Nimbus: '#6366f1',
  Trillium: '#db2777', Boreal: '#059669',
};
const CATEGORY_BG = {
  Electronics: '#eef2ff', Home: '#fef3c7', Kitchen: '#ffedd5', Books: '#fce7f3', Toys: '#ecfccb',
  Sports: '#dcfce7', Beauty: '#fae8ff', Clothing: '#e0f2fe',
};

function colorFor(brand, name) {
  if (BRAND_COLORS[brand]) return BRAND_COLORS[brand];
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 60% 45%)`;
}

const INK = '#1f2937';
const LIGHT = '#ffffff';

// each drawing fills a 120 x 120 box; c = brand colour
const DRAW = {
  Headphones: (c) => `<path d="M30 70V58a30 30 0 0 1 60 0v12" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>
    <rect x="22" y="64" width="20" height="32" rx="8" fill="${c}"/><rect x="78" y="64" width="20" height="32" rx="8" fill="${c}"/>`,
  Charger: (c) => `<rect x="38" y="40" width="44" height="46" rx="10" fill="${c}"/><rect x="48" y="26" width="6" height="16" rx="2" fill="${INK}"/>
    <rect x="66" y="26" width="6" height="16" rx="2" fill="${INK}"/><path d="M60 86v14q0 8 10 8h14" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
  'USB-C Cable': (c) => `<path d="M30 36q0 30 30 30t30 30" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>
    <rect x="22" y="22" width="16" height="22" rx="4" fill="${INK}"/><rect x="82" y="88" width="16" height="22" rx="4" fill="${INK}"/>`,
  'Bluetooth Speaker': (c) => `<rect x="30" y="28" width="60" height="70" rx="16" fill="${c}"/><circle cx="60" cy="72" r="16" fill="${LIGHT}" opacity=".9"/>
    <circle cx="60" cy="72" r="7" fill="${INK}"/><circle cx="60" cy="44" r="6" fill="${LIGHT}" opacity=".9"/>`,
  Webcam: (c) => `<circle cx="60" cy="52" r="26" fill="${c}"/><circle cx="60" cy="52" r="12" fill="${INK}"/><circle cx="64" cy="48" r="4" fill="${LIGHT}"/>
    <path d="M48 80h24l8 18H40z" fill="${INK}"/>`,
  Keyboard: (c) => `<rect x="14" y="42" width="92" height="42" rx="8" fill="${c}"/>
    ${[0, 1, 2].map((r) => [0, 1, 2, 3, 4, 5, 6].map((k) => `<rect x="${21 + k * 12}" y="${48 + r * 11}" width="8" height="7" rx="1.5" fill="${LIGHT}" opacity=".85"/>`).join('')).join('')}`,
  Mouse: (c) => `<rect x="38" y="26" width="44" height="70" rx="22" fill="${c}"/><path d="M60 26v24" stroke="${LIGHT}" stroke-width="3"/>
    <rect x="57" y="36" width="6" height="12" rx="3" fill="${INK}"/>`,
  Monitor: (c) => `<rect x="16" y="24" width="88" height="56" rx="6" fill="${INK}"/><rect x="22" y="30" width="76" height="44" rx="2" fill="${c}"/>
    <rect x="54" y="80" width="12" height="14" fill="${INK}"/><rect x="38" y="94" width="44" height="6" rx="3" fill="${INK}"/>`,
  'Power Bank': (c) => `<rect x="34" y="22" width="52" height="80" rx="10" fill="${c}"/><path d="M64 40 52 64h10l-6 20 14-28H60z" fill="${LIGHT}"/>`,
  'Desk Lamp': (c) => `<path d="M40 96h40" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M58 96 46 60l26-22" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
    <path d="M62 30l26 14-12 18z" fill="${c}"/><circle cx="74" cy="66" r="6" fill="#fde047"/>`,
  'Throw Pillow': (c) => `<path d="M22 30q38 10 76 0q-10 30 0 60q-38-10-76 0q10-30 0-60z" fill="${c}"/><circle cx="60" cy="60" r="8" fill="${LIGHT}" opacity=".7"/>`,
  'Storage Bin': (c) => `<path d="M24 46h72l-8 50H32z" fill="${c}"/><rect x="20" y="36" width="80" height="12" rx="4" fill="${INK}"/><rect x="50" y="62" width="20" height="8" rx="4" fill="${LIGHT}" opacity=".8"/>`,
  'Wall Clock': (c) => `<circle cx="60" cy="60" r="38" fill="${c}"/><circle cx="60" cy="60" r="30" fill="${LIGHT}"/>
    <path d="M60 60V40M60 60l14 8" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><circle cx="60" cy="60" r="3" fill="${INK}"/>`,
  'Bath Towel': (c) => `<rect x="30" y="20" width="60" height="84" rx="6" fill="${c}"/><rect x="30" y="80" width="60" height="8" fill="${LIGHT}" opacity=".6"/><rect x="30" y="92" width="60" height="4" fill="${LIGHT}" opacity=".6"/>`,
  'Frying Pan': (c) => `<circle cx="50" cy="64" r="32" fill="${INK}"/><circle cx="50" cy="64" r="25" fill="${c}"/><rect x="78" y="58" width="32" height="12" rx="6" fill="${INK}"/>`,
  'Knife Set': (c) => `<rect x="34" y="56" width="52" height="44" rx="6" fill="${c}"/>
    ${[0, 1, 2].map((k) => `<rect x="${42 + k * 14}" y="${24 + k * 4}" width="8" height="${34 - k * 4}" rx="2" fill="#cbd5e1"/><rect x="${42 + k * 14}" y="52" width="8" height="10" fill="${INK}"/>`).join('')}`,
  'Coffee Maker': (c) => `<rect x="30" y="20" width="56" height="16" rx="4" fill="${c}"/><rect x="30" y="34" width="16" height="66" fill="${c}"/><rect x="26" y="96" width="64" height="8" rx="3" fill="${INK}"/>
    <path d="M56 62h24v24a8 8 0 0 1-8 8h-8a8 8 0 0 1-8-8z" fill="${INK}"/><path d="M80 68h6a6 6 0 0 1 0 12h-6" fill="none" stroke="${INK}" stroke-width="4"/>`,
  Blender: (c) => `<path d="M40 22h40l-6 52H46z" fill="#bfdbfe" opacity=".9"/><rect x="38" y="16" width="44" height="8" rx="3" fill="${INK}"/>
    <rect x="38" y="74" width="44" height="28" rx="6" fill="${c}"/><circle cx="60" cy="88" r="5" fill="${LIGHT}"/>`,
  'Water Bottle': (c) => `<rect x="48" y="14" width="24" height="12" rx="3" fill="${INK}"/><rect x="40" y="26" width="40" height="80" rx="12" fill="${c}"/><rect x="40" y="52" width="40" height="14" fill="${LIGHT}" opacity=".5"/>`,
  Book: (c) => `<path d="M30 24h52a8 8 0 0 1 8 8v70H38a8 8 0 0 1-8-8z" fill="${c}"/><path d="M38 102a8 8 0 0 1 0-16h52" fill="${LIGHT}" stroke="${INK}" stroke-width="2"/>
    <rect x="44" y="40" width="34" height="5" rx="2" fill="${LIGHT}" opacity=".85"/><rect x="44" y="50" width="24" height="4" rx="2" fill="${LIGHT}" opacity=".6"/>`,
  Notebook: (c) => `<rect x="32" y="20" width="58" height="84" rx="6" fill="${c}"/>${[0, 1, 2, 3, 4, 5].map((k) => `<circle cx="32" cy="${30 + k * 13}" r="4" fill="${INK}"/>`).join('')}
    <rect x="46" y="38" width="30" height="16" rx="3" fill="${LIGHT}"/>`,
  Planner: (c) => `<rect x="28" y="26" width="64" height="76" rx="8" fill="${LIGHT}" stroke="${c}" stroke-width="5"/><rect x="28" y="26" width="64" height="18" rx="6" fill="${c}"/>
    ${[0, 1, 2].map((r) => [0, 1, 2, 3].map((k) => `<rect x="${36 + k * 13}" y="${52 + r * 14}" width="9" height="9" rx="2" fill="${c}" opacity=".35"/>`).join('')).join('')}`,
  'Teddy Bear': (c) => `<circle cx="38" cy="34" r="12" fill="${c}"/><circle cx="82" cy="34" r="12" fill="${c}"/><circle cx="60" cy="48" r="26" fill="${c}"/>
    <ellipse cx="60" cy="90" rx="28" ry="22" fill="${c}"/><ellipse cx="60" cy="56" rx="10" ry="8" fill="${LIGHT}" opacity=".8"/><circle cx="50" cy="44" r="3" fill="${INK}"/><circle cx="70" cy="44" r="3" fill="${INK}"/><circle cx="60" cy="54" r="3" fill="${INK}"/>`,
  Puzzle: (c) => `<path d="M26 34h22a8 8 0 1 1 16 0h22v22a8 8 0 1 0 0 16v22H64a8 8 0 1 0-16 0H26V72a8 8 0 1 1 0-16z" fill="${c}"/>`,
  'Building Blocks': (c) => `<rect x="20" y="64" width="40" height="32" rx="3" fill="${c}"/><rect x="60" y="64" width="40" height="32" rx="3" fill="#f59e0b"/><rect x="40" y="34" width="40" height="30" rx="3" fill="#3b82f6"/>
    ${[26, 44, 66, 84].map((x) => `<rect x="${x}" y="58" width="10" height="6" rx="2" fill="${INK}" opacity=".25"/>`).join('')}<rect x="46" y="28" width="10" height="6" rx="2" fill="${INK}" opacity=".25"/><rect x="64" y="28" width="10" height="6" rx="2" fill="${INK}" opacity=".25"/>`,
  'Board Game': (c) => `<rect x="22" y="30" width="76" height="64" rx="6" fill="${c}"/><rect x="30" y="38" width="60" height="48" rx="3" fill="${LIGHT}"/>
    <circle cx="48" cy="56" r="7" fill="#f59e0b"/><circle cx="72" cy="70" r="7" fill="#3b82f6"/><rect x="62" y="44" width="12" height="12" rx="3" fill="${INK}"/>`,
  'RC Car': (c) => `<path d="M24 74l10-22h44l18 22z" fill="${c}"/><rect x="18" y="72" width="84" height="16" rx="6" fill="${c}"/>
    <circle cx="38" cy="90" r="10" fill="${INK}"/><circle cx="82" cy="90" r="10" fill="${INK}"/><path d="M84 52V26" stroke="${INK}" stroke-width="3"/><circle cx="84" cy="24" r="4" fill="${INK}"/>`,
  'Yoga Mat': (c) => `<rect x="20" y="40" width="64" height="44" rx="4" fill="${c}"/><circle cx="84" cy="62" r="22" fill="${c}"/><circle cx="84" cy="62" r="12" fill="${LIGHT}" opacity=".6"/>`,
  Dumbbell: (c) => `<rect x="34" y="56" width="52" height="10" rx="4" fill="${INK}"/><rect x="18" y="38" width="18" height="46" rx="5" fill="${c}"/><rect x="84" y="38" width="18" height="46" rx="5" fill="${c}"/>`,
  'Jump Rope': (c) => `<path d="M34 40q26 90 52 0" fill="none" stroke="${INK}" stroke-width="4"/><rect x="26" y="20" width="14" height="28" rx="6" fill="${c}"/><rect x="80" y="20" width="14" height="28" rx="6" fill="${c}"/>`,
  'Running Belt': (c) => `<path d="M14 64h92" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><rect x="36" y="48" width="48" height="32" rx="10" fill="${c}"/><path d="M44 58h32" stroke="${LIGHT}" stroke-width="3"/>`,
  Shampoo: (c) => `<rect x="52" y="16" width="16" height="14" rx="3" fill="${INK}"/><path d="M42 30h36l6 14v52a10 10 0 0 1-10 10H46a10 10 0 0 1-10-10V44z" fill="${c}"/><rect x="44" y="58" width="32" height="24" rx="4" fill="${LIGHT}" opacity=".85"/>`,
  'Face Cream': (c) => `<rect x="26" y="50" width="68" height="44" rx="10" fill="${c}"/><rect x="22" y="38" width="76" height="16" rx="6" fill="${INK}"/><rect x="40" y="64" width="40" height="14" rx="4" fill="${LIGHT}" opacity=".85"/>`,
  'Hair Dryer': (c) => `<path d="M24 34h52a22 22 0 0 1 0 44H24z" fill="${c}"/><rect x="50" y="76" width="16" height="30" rx="6" fill="${INK}"/><circle cx="78" cy="56" r="10" fill="${LIGHT}" opacity=".7"/>`,
  'Lip Balm': (c) => `<rect x="48" y="20" width="24" height="30" rx="8" fill="${c}" opacity=".7"/><rect x="44" y="48" width="32" height="56" rx="6" fill="${c}"/><rect x="44" y="64" width="32" height="10" fill="${LIGHT}" opacity=".7"/>`,
  Sunscreen: (c) => `<path d="M40 22h40v16l-6 64H46l-6-64z" fill="${c}"/><circle cx="60" cy="64" r="12" fill="#fde047"/><rect x="46" y="14" width="28" height="10" rx="3" fill="${INK}"/>`,
  'T-Shirt': (c) => `<path d="M42 20l-26 14 10 20 12-6v52h44V48l12 6 10-20-26-14q-6 10-18 10t-18-10z" fill="${c}"/>`,
  Hoodie: (c) => `<path d="M40 24l-26 16 8 30 14-6v40h48V64l14 6 8-30-26-16q-4 14-20 14t-20-14z" fill="${c}"/><path d="M44 26q16 22 32 0" fill="none" stroke="${INK}" stroke-width="4"/><rect x="44" y="72" width="32" height="14" rx="4" fill="${INK}" opacity=".2"/>`,
  Socks: (c) => `<path d="M38 18h20v54l14 12a10 10 0 0 1-12 16L34 82a10 10 0 0 1-4-8V18z" fill="${c}"/><rect x="34" y="18" width="24" height="10" fill="${LIGHT}" opacity=".6"/>`,
  'Rain Jacket': (c) => `<path d="M40 22l-24 14 6 62h76l6-62-24-14q-6 8-20 8t-20-8z" fill="${c}"/><path d="M60 30v68" stroke="${INK}" stroke-width="3"/><path d="M40 22q20 20 40 0" fill="none" stroke="${INK}" stroke-width="4"/>`,
  Toque: (c) => `<path d="M28 78a32 34 0 0 1 64 0z" fill="${c}"/><rect x="24" y="76" width="72" height="16" rx="6" fill="${INK}" opacity=".85"/><circle cx="60" cy="38" r="10" fill="${LIGHT}" stroke="${c}" stroke-width="4"/>`,
  Package: (c) => `<path d="M60 18 22 38v44l38 20 38-20V38z" fill="${c}"/><path d="M22 38l38 20 38-20M60 58v44" fill="none" stroke="${LIGHT}" stroke-width="4" opacity=".8"/>`,
};

const ALIASES = { Novel: 'Book', Cookbook: 'Book', Textbook: 'Book', Mug: 'Water Bottle', Cup: 'Water Bottle' };
const CATEGORY_DEFAULT = {
  Electronics: 'Charger', Home: 'Storage Bin', Kitchen: 'Frying Pan', Books: 'Book', Toys: 'Teddy Bear',
  Sports: 'Dumbbell', Beauty: 'Face Cream', Clothing: 'T-Shirt',
};
const TYPES = Object.keys(DRAW).concat(Object.keys(ALIASES)).sort((a, b) => b.length - a.length);

// Which drawing fits a product: the type named in its title, else its category.
export function productType(name = '', category = '') {
  const t = TYPES.find((k) => name.toLowerCase().includes(k.toLowerCase()));
  if (t) return ALIASES[t] || t;
  return CATEGORY_DEFAULT[category] || 'Package';
}

// An <svg> string for a product. Book covers also vary by title word.
export function productSvg({ productName, category, brand }) {
  const type = productType(productName, category);
  const c = colorFor(brand, productName);
  const bg = CATEGORY_BG[category] || '#f1f5f9';
  return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${type}">
    <rect width="120" height="120" fill="${bg}"/>${DRAW[type](c)}</svg>`;
}

// A picture element for a product, in one of three sizes.
export function productPic(p, size = 'md') {
  const el = document.createElement('div');
  el.className = `pic pic-${size}`;
  el.style.background = CATEGORY_BG[p.category] || '#f1f5f9';   // fills the frame around the square drawing
  el.innerHTML = productSvg(p);
  return el;
}

// Brand names are not stored separately on order lines, so take the first word.
export function brandOf(name = '') {
  return name.split(' ')[0];
}
