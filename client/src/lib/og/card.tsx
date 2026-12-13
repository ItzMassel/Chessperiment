import 'server-only';

import { ImageResponse } from 'next/og';
import { readFile } from 'fs/promises';
import path from 'path';
import type { ReactElement } from 'react';
import { HexGrid } from '@/lib/grid/HexGrid';
import { SquareGrid } from '@/lib/grid/SquareGrid';
import { getPieceImage } from '@/lib/gameData';
import type { MarketplaceItem } from '@/lib/marketplace-types';

export const OG_SIZE = { width: 1200, height: 630 };

type PreviewConfig = NonNullable<MarketplaceItem['preview_config']>;

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const BOARD_PX = 520;
const AMBER = '#f59e0b';
const MUTED = '#a8a29e';

const MIME_BY_EXT: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
};

const SIGNATURES: Record<string, string> = {
    'image/png': '89504e47',
    'image/jpeg': 'ffd8ff',
    'image/gif': '47494638',
};

function isIntact(dataUrl: string): boolean {
    const match = /^data:(image\/(?:png|jpeg|gif));base64,(.{8,16})/.exec(dataUrl);
    if (!match) return dataUrl.startsWith('data:image/svg+xml');
    return Buffer.from(match[2], 'base64').toString('hex').startsWith(SIGNATURES[match[1]]);
}

/**
 * Turns a stored image reference into a data URL the renderer can draw.
 * The values are user-controlled, so nothing is fetched over the network here
 * (apart from Google avatars) and file reads stay inside public/.
 */
export async function loadImage(src: string | undefined | null): Promise<string | null> {
    if (!src) return null;

    if (src.startsWith('data:')) {
        return isIntact(src) ? src : null;
    }

    try {
        if (src.startsWith('https://lh3.googleusercontent.com/')) {
            const res = await fetch(src, { signal: AbortSignal.timeout(3000) });
            const type = res.headers.get('content-type') ?? '';
            if (!res.ok || !/^image\/(png|jpeg|gif)/.test(type)) return null;
            return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
        }

        if (!src.startsWith('/')) return null;
        const file = path.join(PUBLIC_DIR, src);
        const mime = MIME_BY_EXT[path.extname(file).toLowerCase()];
        if (!mime || !file.startsWith(PUBLIC_DIR + path.sep)) return null;
        return `data:${mime};base64,${(await readFile(file)).toString('base64')}`;
    } catch {
        return null;
    }
}

function Piece({ image, label, color, size }: { image: string | null; label: string; color: string; size: number }) {
    if (image) {
        return <img src={image} width={size} height={size} style={{ objectFit: 'contain' }} />;
    }
    return (
        <div
            style={{
                width: size,
                height: size,
                borderRadius: size,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: size * 0.5,
                fontWeight: 700,
                background: color === 'white' ? '#ffffff' : '#292524',
                color: color === 'white' ? '#292524' : '#ffffff',
                border: `${Math.max(1, size / 20)}px solid ${color === 'white' ? '#292524' : '#ffffff'}`,
            }}
        >
            {label.slice(0, 1).toUpperCase()}
        </div>
    );
}

async function renderBoard(config: PreviewConfig): Promise<ReactElement | null> {
    const isHex = config.gridType === 'hex';
    // Sizes come from user data, so cap the work a single request can cause.
    if (!(config.rows > 0 && config.cols > 0 && config.rows <= 32 && config.cols <= 32)) return null;

    const grid = isHex ? new HexGrid() : new SquareGrid();
    const active = new Set(config.activeSquares);
    const tiles = grid.generateInitialGrid(config.rows, config.cols);

    // Tile centres in units of one tile.
    const centres = tiles.map((coord) => ({ coord, ...grid.getPixelPosition(coord, 1) }));
    const minX = Math.min(...centres.map((c) => c.x)) - 0.5;
    const minY = Math.min(...centres.map((c) => c.y)) - 0.5;
    const spanX = Math.max(...centres.map((c) => c.x)) + 0.5 - minX;
    const spanY = Math.max(...centres.map((c) => c.y)) + 0.5 - minY;
    const tile = BOARD_PX / Math.max(spanX, spanY);
    const width = spanX * tile;
    const height = spanY * tile;

    const cache = new Map<string, Promise<string | null>>();
    const load = (src: string) => {
        if (!cache.has(src)) cache.set(src, loadImage(src));
        return cache.get(src)!;
    };

    const shapes: string[] = [];
    const pieces: ReactElement[] = [];

    for (const { coord, x, y } of centres) {
        const key = grid.coordToString(coord);
        const cx = (x - minX) * tile;
        const cy = (y - minY) * tile;
        const isDark = isHex
            ? ((coord.q || 0) + (coord.r || 0)) % 2 === 0
            : ((coord.x || 0) + (coord.y || 0)) % 2 === 1;
        const fill = !active.has(key) ? '#292524' : isDark ? '#b45309' : '#fde9c4';

        if (isHex) {
            const h = tile / 2;
            const points = [[0, -h], [h, -h / 2], [h, h / 2], [0, h], [-h, h / 2], [-h, -h / 2]]
                .map(([dx, dy]) => `${(cx + dx).toFixed(2)},${(cy + dy).toFixed(2)}`)
                .join(' ');
            shapes.push(`<polygon points="${points}" fill="${fill}"/>`);
        } else {
            shapes.push(`<rect x="${cx - tile / 2}" y="${cy - tile / 2}" width="${tile + 0.5}" height="${tile + 0.5}" fill="${fill}"/>`);
        }

        const placed = config.placedPieces[key];
        if (!placed || !active.has(key)) continue;

        const custom = config.customPieces?.find((p) => p.id === placed.type || p.name === placed.type);
        const customImage = placed.color === 'white' ? custom?.imageWhite : custom?.imageBlack;
        const standard = getPieceImage('classic', placed.color, placed.type);
        const image = (customImage && (await load(customImage))) || (standard ? await load(standard) : null);
        const size = tile * 0.84;

        pieces.push(
            <div key={key} style={{ position: 'absolute', display: 'flex', left: cx - size / 2, top: cy - size / 2 }}>
                <Piece image={image} label={custom?.name || placed.type} color={placed.color} size={size} />
            </div>,
        );
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join('')}</svg>`;

    return (
        <div style={{ position: 'relative', display: 'flex', width, height }}>
            <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`} width={width} height={height} />
            {pieces}
        </div>
    );
}

async function renderPieceSet(config: PreviewConfig): Promise<ReactElement | null> {
    const showcase = (config.pieceShowcase ?? []).slice(0, 9);
    if (showcase.length === 0) return null;

    const columns = Math.ceil(Math.sqrt(showcase.length));
    const cell = Math.floor((BOARD_PX - (columns - 1) * 16) / columns);
    const images = await Promise.all(showcase.map((p) => loadImage(p.imageWhite || p.imageBlack)));

    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 16, width: BOARD_PX }}>
            {showcase.map((piece, i) => (
                <div
                    key={i}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: cell, height: cell, borderRadius: 24, background: '#78716c' }}
                >
                    <Piece image={images[i]} label={piece.name || '?'} color={piece.imageWhite ? 'white' : 'black'} size={cell * 0.75} />
                </div>
            ))}
        </div>
    );
}

/** The right-hand artwork for a marketplace item; falls back to the logo. */
export async function itemArtwork(item: MarketplaceItem): Promise<ReactElement> {
    const thumbnail = await loadImage(item.imageUrl);
    if (thumbnail) {
        return <img src={thumbnail} width={BOARD_PX} height={BOARD_PX} style={{ objectFit: 'cover', borderRadius: 24 }} />;
    }

    const config = item.preview_config;
    if (config) {
        const art = config.pieceShowcase ? await renderPieceSet(config) : await renderBoard(config);
        if (art) return art;
    }
    return logoArtwork();
}

export async function logoArtwork(): Promise<ReactElement> {
    const logo = await loadImage('/icon-512.png');
    return logo ? <img src={logo} width={360} height={360} /> : <div style={{ display: 'flex' }} />;
}

interface CardProps {
    eyebrow: string;
    title: string;
    subtitle?: string;
    footer?: string;
    artwork: ReactElement;
}

const clamp = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export async function renderCard({ eyebrow, title, subtitle, footer, artwork }: CardProps): Promise<Response> {
    const fonts = await Promise.all(
        ([400, 700] as const).map(async (weight) => ({
            name: 'Lexend',
            weight,
            style: 'normal' as const,
            data: await readFile(path.join(process.cwd(), 'public', 'fonts', `lexend-${weight}.ttf`)),
        })),
    );
    const logo = await loadImage('/icon-192.png');
    const heading = clamp(title, 60);

    const draw = (art: ReactElement) =>
        new ImageResponse(
            (
                <div style={{ width: '100%', height: '100%', display: 'flex', background: '#1c1917', color: '#fafaf9', fontFamily: 'Lexend', padding: 56 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: 520 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 30, fontWeight: 700 }}>
                            {logo && <img src={logo} width={48} height={48} />}
                            <div style={{ display: 'flex' }}>Chessperiment</div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                            <div style={{ display: 'flex', fontSize: 26, fontWeight: 700, color: AMBER }}>{eyebrow}</div>
                            <div style={{ display: 'flex', fontSize: heading.length > 28 ? 52 : 68, fontWeight: 700, lineHeight: 1.1, wordBreak: 'break-word' }}>
                                {heading}
                            </div>
                            {subtitle && <div style={{ display: 'flex', fontSize: 30, color: MUTED }}>{clamp(subtitle, 70)}</div>}
                        </div>
                        <div style={{ display: 'flex', fontSize: 26, color: MUTED }}>{footer || 'chessperiment.app'}</div>
                    </div>
                    <div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}>{art}</div>
                </div>
            ),
            { ...OG_SIZE, fonts },
        );

    // Render eagerly: a broken user image would otherwise fail mid-stream and
    // leave the crawler with an empty response.
    let body: ArrayBuffer;
    try {
        body = await draw(artwork).arrayBuffer();
    } catch (error) {
        console.error('Preview card artwork failed to render:', error);
        body = await draw(await logoArtwork()).arrayBuffer();
    }

    return new Response(body, {
        headers: {
            'Content-Type': 'image/png',
            // ImageResponse defaults to a one-year immutable cache; items get edited.
            'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
    });
}
