// Draws the static social preview images in public/images/seo.
//
//   node scripts/generate-og-images.mjs
//
// Needs a local Chrome or Edge (set CHROME_PATH if it is somewhere unusual).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const OUT = path.join(PUBLIC, 'images', 'seo');

const AMBER = '#f5b81c';
const INK = '#17130d';
const CREAM = '#fff4d9';

const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(path.join(PUBLIC, file)).toString('base64')}`;
const LOGO = dataUrl('icon-512.png', 'image/png');
const piece = (name) => dataUrl(`pieces-v3/${name}.png`, 'image/png');

const fonts = [600, 800, 900]
    .map((w) => `@font-face{font-family:Lexend;font-weight:${w};src:url(${dataUrl(`fonts/lexend-${w}.ttf`, 'font/ttf')})}`)
    .join('') + `@font-face{font-family:Mono;font-weight:700;src:url(${dataUrl('fonts/jetbrains-mono-700.ttf', 'font/ttf')})}`;

const points = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

/** An upright piece standing on the tile whose centre is (x, y). */
function standing(name, x, y, width, lift = 0) {
    return `
        <div style="position:absolute;left:${x - width * 0.42}px;top:${y - width * 0.16}px;width:${width * 0.84}px;height:${width * 0.36}px;
            border-radius:50%;background:radial-gradient(closest-side,rgba(23,19,13,${lift ? 0.3 : 0.55}),rgba(23,19,13,0))"></div>
        <img src="${piece(name)}" style="position:absolute;left:${x}px;top:${y + width * 0.14 - lift}px;width:${width}px;
            transform:translate(-50%,-100%);filter:drop-shadow(0 6px 5px rgba(23,19,13,.3))">`;
}

/**
 * A thick board seen at an angle, centred on (x, y). `rows` is a list of strings,
 * "#" meaning a tile exists, so boards can have holes and ragged edges.
 */
function isoBoard({ rows, x, y, tile, depth, colors, marks = {}, pieces = [] }) {
    const angle = (22 * Math.PI) / 180;
    const squash = 0.64;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const midC = rows[0].length / 2;
    const midR = rows.length / 2;
    const at = (c, r) => [
        x + tile * ((c - midC) * cos - (r - midR) * sin),
        y + tile * squash * ((c - midC) * sin + (r - midR) * cos),
    ];
    const depthOf = (c, r) => c * sin + r * cos;
    const has = (c, r) => rows[r]?.[c] === '#';
    const tiles = rows
        .flatMap((line, r) => [...line].map((_, c) => [c, r]))
        .filter(([c, r]) => has(c, r))
        .sort((a, b) => depthOf(...a) - depthOf(...b));

    let svg = '';
    for (const [c, r] of tiles) {
        const top = [at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r + 1)];
        const down = ([px, py]) => [px, py + depth];
        if (!has(c, r + 1)) svg += `<polygon points="${points([top[3], top[2], down(top[2]), down(top[3])])}" fill="${colors.left}"/>`;
        if (!has(c + 1, r)) svg += `<polygon points="${points([top[2], top[1], down(top[1]), down(top[2])])}" fill="${colors.right}"/>`;
        const fill = marks[`${c},${r}`] ?? ((c + r) % 2 ? colors.dark : colors.light);
        svg += `<polygon points="${points(top)}" fill="${fill}" stroke="${fill}" stroke-width="1"/>`;
    }

    const centre = (c, r) => at(c + 0.5, r + 0.5);
    const figures = [...pieces]
        .sort((a, b) => depthOf(a[1], a[2]) - depthOf(b[1], b[2]))
        .map(([name, c, r]) => {
            const [px, py] = centre(c, r);
            const scale = name.endsWith('pawn') ? 0.56 : name.endsWith('king') || name.endsWith('queen') ? 0.76 : 0.68;
            return standing(name, px, py, tile * scale);
        })
        .join('');

    return { centre, html: `<svg style="position:absolute;left:0;top:0;overflow:visible" width="1200" height="630">${svg}</svg>${figures}` };
}

/** Hexagonal board with pointy-topped tiles. */
function hexBoard({ radius, x, y, w, depth, colors, pieces, dots = [] }) {
    const squash = 0.66;
    const half = w / 2;
    const tall = (w / Math.sqrt(3)) * squash;
    const centre = (q, r) => [x + w * (q + r / 2), y + 1.5 * tall * r];
    const cells = [];
    for (let r = -radius; r <= radius; r++) {
        for (let q = -radius; q <= radius; q++) if (Math.abs(q + r) <= radius) cells.push([q, r]);
    }

    let svg = '';
    for (const [q, r] of cells) {
        const [cx, cy] = centre(q, r);
        const v = [[cx, cy - tall], [cx + half, cy - tall / 2], [cx + half, cy + tall / 2], [cx, cy + tall], [cx - half, cy + tall / 2], [cx - half, cy - tall / 2]];
        const down = ([px, py]) => [px, py + depth];
        svg += `<polygon points="${points([v[4], v[3], down(v[3]), down(v[4])])}" fill="${colors.left}"/>`;
        svg += `<polygon points="${points([v[3], v[2], down(v[2]), down(v[3])])}" fill="${colors.right}"/>`;
        const fill = colors.tiles[(((q - r) % 3) + 3) % 3];
        svg += `<polygon points="${points(v)}" fill="${fill}" stroke="${INK}" stroke-opacity=".25" stroke-width="1.5"/>`;
    }

    const figures = [...pieces]
        .sort((a, b) => a[2] - b[2])
        .map(([name, q, r]) => {
            const [px, py] = centre(q, r);
            return standing(name, px, py, w * (name.endsWith('pawn') ? 0.58 : 0.74));
        })
        .join('');

    for (const [q, r] of dots) {
        const [cx, cy] = centre(q, r);
        svg += `<ellipse cx="${cx}" cy="${cy}" rx="${w * 0.16}" ry="${w * 0.11}" fill="#ff5a2c"/>`;
    }

    return `<svg style="position:absolute;left:0;top:0;overflow:visible" width="1200" height="630">${svg}</svg>${figures}`;
}

/** A block shaped like the ones in the logic editor. */
function block({ x, y, width, color, edge, text, hat }) {
    const H = 74;
    const notch = 'l 12 12 h 22 l 12 -12';
    const top = hat ? `M 0 22 C 40 -8 120 -8 160 14 H ${width - 10} q 10 0 10 10` : `M 0 10 q 0 -10 10 -10 H 26 ${notch} H ${width - 10} q 10 0 10 10`;
    const d = `${top} V ${H - 10} q 0 10 -10 10 H 72 l -12 12 h -22 l -12 -12 H 10 q -10 0 -10 -10 Z`;
    return `
        <div style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${H}px">
            <svg width="${width}" height="${H + 14}" style="position:absolute;left:0;top:0;overflow:visible">
                <path d="${d}" transform="translate(0 6)" fill="${edge}"/>
                <path d="${d}" fill="${color}"/>
            </svg>
            <div style="position:absolute;left:28px;top:${hat ? 8 : 6}px;height:${H - 10}px;display:flex;align-items:center;gap:14px;
                font:700 27px Mono;white-space:nowrap;color:${hat ? INK : '#fff'}">${text}</div>
        </div>`;
}

const field = (value) => `<span style="background:#fff;color:${INK};border-radius:8px;padding:4px 14px">${value}</span>`;

function lockup(background, color) {
    return `
        <div style="position:absolute;left:64px;top:56px;display:flex;align-items:center;gap:14px;background:${background};
            color:${color};border-radius:999px;padding:10px 26px 10px 12px;font:800 28px Lexend">
            <img src="${LOGO}" style="width:46px;height:46px">Chessperiment
        </div>`;
}

function copy({ title, accent, subtitle, color, accentColor, subtitleColor, size }) {
    return `
        <div style="position:absolute;left:64px;bottom:60px;width:640px">
            <div style="font:900 ${size}px/1.04 Lexend;letter-spacing:-.035em;color:${color}">${title}<br>
                <span style="color:${accentColor}">${accent}</span></div>
            <div style="margin-top:24px;font:600 29px/1.35 Lexend;color:${subtitleColor};width:500px">${subtitle}</div>
        </div>`;
}

const TEXT = {
    en: {
        home: { title: 'Build the<br>game.', accent: 'Break the<br>rules.', subtitle: 'Invent your own chess. No code.' },
        editor: { title: 'Teach pieces', accent: 'new tricks.', subtitle: 'Snap logic blocks together.' },
        game: { title: 'Your rules.', accent: 'Their move.', subtitle: 'Send a link and play your variant in the browser.' },
        room: 'Room code',
    },
    de: {
        home: { title: 'Bau das<br>Spiel.', accent: 'Brich die<br>Regeln.', subtitle: 'Erfinde dein eigenes Schach. Ohne Code.' },
        editor: { title: 'Neue Tricks', accent: 'für Figuren.', subtitle: 'Logikblöcke zusammenstecken.' },
        game: { title: 'Deine Regeln.', accent: 'Dein Duell.', subtitle: 'Link schicken und im Browser spielen.' },
        room: 'Raumcode',
    },
};

const SCENES = {
    home: (t) => {
        const board = isoBoard({
            rows: ['#######', '#######', '##...##', '##...##', '##...##', '#######', '#######'],
            x: 873, y: 352, tile: 72, depth: 34,
            colors: { light: CREAM, dark: '#3a2f1c', left: '#8a5a00', right: '#6b4500' },
            marks: { '1,5': '#ff6a3d', '5,2': '#ff6a3d' },
            pieces: [
                ['black_rook', 0, 0], ['black_bishop', 2, 0], ['black_king', 3, 0], ['black_queen', 4, 0], ['black_rook', 6, 0],
                ['black_pawn', 1, 1], ['black_pawn', 5, 1],
                ['white_pawn', 0, 5], ['white_pawn', 3, 5], ['white_pawn', 6, 5],
                ['white_rook', 0, 6], ['white_king', 3, 6], ['white_bishop', 4, 6], ['white_rook', 6, 6],
            ],
        });
        const from = board.centre(1, 5);
        const to = board.centre(5, 2);
        return {
            background: AMBER,
            html: `
                ${board.html}
                <svg style="position:absolute;left:0;top:0;overflow:visible" width="1200" height="630">
                    <path d="M ${from[0]} ${from[1]} C ${from[0] + 10} 220 ${to[0] - 20} 180 ${to[0]} ${to[1]}" fill="none"
                        stroke="${INK}" stroke-width="8" stroke-linecap="round" stroke-dasharray="1 20"/>
                </svg>
                <img src="${piece('white_knight')}" style="position:absolute;left:822px;top:200px;width:128px;transform:rotate(12deg);
                    filter:drop-shadow(0 34px 18px rgba(23,19,13,.42))">
                ${lockup(INK, CREAM)}
                ${copy({ ...t.home, color: INK, accentColor: '#fff', subtitleColor: INK, size: 82 })}`,
        };
    },

    editor: (t) => ({
        background: INK,
        html: `
            <div style="position:absolute;left:640px;top:176px;width:520px;height:520px;
                background:radial-gradient(closest-side,rgba(255,122,56,.55),rgba(255,122,56,0))"></div>
            ${isoBoard({
                rows: ['#####', '#####', '#####', '#####', '#####'],
                x: 900, y: 436, tile: 90, depth: 30,
                colors: { light: '#4a4031', dark: '#332c21', left: '#221d15', right: '#171309' },
                marks: {
                    '1,1': '#ff8a50', '2,1': '#ff6a3d', '3,1': '#ff8a50',
                    '1,2': '#ff6a3d', '2,2': '#ffd23f', '3,2': '#ff6a3d',
                    '1,3': '#ff8a50', '2,3': '#ff6a3d', '3,3': '#ff8a50',
                },
                pieces: [['black_pawn', 1, 1], ['black_bishop', 3, 1], ['white_knight', 2, 2], ['black_pawn', 1, 3], ['black_rook', 3, 3]],
            }).html}
            ${block({ x: 640, y: 70, width: 470, color: '#ffd700', edge: '#b59a00', hat: true, text: `on-captured piece ${field('Queen ▾')}` })}
            ${block({ x: 640, y: 150, width: 392, color: '#5b80a5', edge: '#3f5a76', text: `explode radius ${field('1')}` })}
            ${lockup(CREAM, INK)}
            ${copy({ ...t.editor, color: CREAM, accentColor: AMBER, subtitleColor: '#b9ae99', size: 76 })}`,
    }),

    game: (t) => ({
        background: CREAM,
        html: `
            ${hexBoard({
                radius: 3, x: 876, y: 318, w: 90, depth: 26,
                colors: { tiles: ['#f5b81c', '#fbd877', '#c98c00'], left: '#7a5200', right: '#5c3d00' },
                pieces: [
                    ['black_king', 1, -3], ['black_queen', 2, -3], ['black_rook', 0, -3], ['black_knight', 3, -3],
                    ['black_pawn', 0, -2], ['black_pawn', 1, -2], ['black_pawn', 2, -2],
                    ['white_pawn', -2, 2], ['white_pawn', -1, 2], ['white_pawn', 0, 2],
                    ['white_knight', 0, 0], ['white_king', -2, 3], ['white_queen', -1, 3], ['white_rook', 0, 3],
                ],
                dots: [[1, -1], [2, -1], [-1, -1], [-2, 1], [1, 1], [-1, 1]],
            })}
            <div style="position:absolute;right:40px;bottom:36px;background:${INK};color:${CREAM};border-radius:20px;padding:14px 24px;
                transform:rotate(3deg);box-shadow:0 14px 30px rgba(23,19,13,.25);text-align:center">
                <div style="font:600 18px Lexend;color:#b9ae99">${t.room}</div>
                <div style="font:700 40px Mono;letter-spacing:.12em;color:${AMBER}">K7Q2</div>
            </div>
            ${lockup(INK, CREAM)}
            ${copy({ ...t.game, color: INK, accentColor: '#b97a00', subtitleColor: '#5d5342', size: 74 })}`,
    }),
};

const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
].find((candidate) => candidate && existsSync(candidate));

if (!executablePath) throw new Error('No Chrome or Edge found. Set CHROME_PATH.');

const browser = await puppeteer.launch({ executablePath, headless: true });
try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 630 });

    for (const [locale, text] of Object.entries(TEXT)) {
        for (const [name, scene] of Object.entries(SCENES)) {
            const { background, html } = scene(text);
            await page.setContent(
                `<!doctype html><style>${fonts}body{margin:0;width:1200px;height:630px;overflow:hidden;position:relative;background:${background}}</style><body>${html}</body>`,
                { waitUntil: 'load' },
            );
            await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode())]));
            const file = path.join(OUT, `${name}-${locale}.png`);
            await page.screenshot({ path: file });
            console.log(file, `${Math.round(readFileSync(file).length / 1024)} KB`);
        }
    }
} finally {
    await browser.close();
}
