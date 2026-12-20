// Pure input validation for project saves (no I/O, unit-tested). Keeps a hostile or buggy
// client from storing huge boards, names or pixel grids.

export const PROJECT_LIMITS = {
    name: 100,
    description: 2000,
    displayName: 50,
    minBoardSize: 1,
    maxBoardSize: 32,
    maxPieces: 100,
    maxPieceName: 60,
    maxPixelGrid: 64,
    maxPixelCell: 32,
    maxImageLength: 1_000_000,
    maxSquareLogic: 1024,
    maxTotalJsonLength: 5_000_000,
} as const;

function isBoardSize(n: unknown): boolean {
    return typeof n === 'number' && Number.isInteger(n)
        && n >= PROJECT_LIMITS.minBoardSize && n <= PROJECT_LIMITS.maxBoardSize;
}

function isPixelGrid(grid: unknown): boolean {
    const max = PROJECT_LIMITS.maxPixelGrid;
    return Array.isArray(grid) && grid.length <= max && grid.every(row =>
        Array.isArray(row) && row.length <= max &&
        row.every(cell => typeof cell === 'string' && cell.length <= PROJECT_LIMITS.maxPixelCell)
    );
}

/** Own upload path, http(s) URL or an inline image data URL; '' / undefined mean "no image". */
export function isValidImageRef(value: unknown): boolean {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value !== 'string' || value.length > PROJECT_LIMITS.maxImageLength) return false;
    if (value.startsWith('/uploads/')) return !value.includes('..') && !/[\\\s]/.test(value);
    if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return true;
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || url.protocol === 'http:') && value.length <= 2048;
    } catch {
        return false;
    }
}

/** Returns an error message, or null when the board fields given are acceptable. */
export function validateBoardFields(b: {
    rows?: unknown; cols?: unknown; gridType?: unknown; activeSquares?: unknown; placedPieces?: unknown;
}): string | null {
    const max = PROJECT_LIMITS.maxBoardSize;
    if (b.rows !== undefined && !isBoardSize(b.rows)) return `Rows must be a whole number from 1 to ${max}`;
    if (b.cols !== undefined && !isBoardSize(b.cols)) return `Columns must be a whole number from 1 to ${max}`;
    if (b.gridType !== undefined && b.gridType !== 'square' && b.gridType !== 'hex') return 'Invalid grid type';
    const maxSquares = max * max;
    if (b.activeSquares !== undefined) {
        if (!Array.isArray(b.activeSquares) || b.activeSquares.length > maxSquares
            || !b.activeSquares.every(s => typeof s === 'string' && s.length <= 16)) {
            return 'Invalid active squares';
        }
    }
    if (b.placedPieces !== undefined) {
        const pp = b.placedPieces;
        if (!pp || typeof pp !== 'object' || Array.isArray(pp)) return 'Invalid placed pieces';
        const entries = Object.entries(pp as Record<string, unknown>);
        if (entries.length > maxSquares) return 'Too many placed pieces';
        for (const [square, piece] of entries) {
            const p = piece as { type?: unknown; color?: unknown } | null;
            if (square.length > 16 || !p || typeof p !== 'object'
                || typeof p.type !== 'string' || p.type.length > PROJECT_LIMITS.maxPieceName
                || typeof p.color !== 'string' || p.color.length > 16) {
                return 'Invalid placed piece';
            }
        }
    }
    return null;
}

/** Returns an error message, or null when the (possibly partial) project is acceptable. */
export function validateProjectInput(project: any): string | null {
    if (!project || typeof project !== 'object') return 'Invalid project';
    if (project.name !== undefined) {
        if (typeof project.name !== 'string' || project.name.length > PROJECT_LIMITS.name) {
            return `Project name can be at most ${PROJECT_LIMITS.name} characters`;
        }
    }
    if (project.description !== undefined && project.description !== null) {
        if (typeof project.description !== 'string' || project.description.length > PROJECT_LIMITS.description) {
            return `Description can be at most ${PROJECT_LIMITS.description} characters`;
        }
    }
    const boardError = validateBoardFields(project);
    if (boardError) return boardError;

    if (project.customPieces !== undefined) {
        const pieces = project.customPieces;
        if (!Array.isArray(pieces) || pieces.length > PROJECT_LIMITS.maxPieces) {
            return `A project can have at most ${PROJECT_LIMITS.maxPieces} custom pieces`;
        }
        for (const piece of pieces) {
            if (!piece || typeof piece !== 'object') return 'Invalid custom piece';
            if (typeof piece.name !== 'string' || piece.name.length > PROJECT_LIMITS.maxPieceName) return 'Invalid custom piece name';
            if (piece.pixelsWhite !== undefined && !isPixelGrid(piece.pixelsWhite)) return 'Invalid pixel data';
            if (piece.pixelsBlack !== undefined && !isPixelGrid(piece.pixelsBlack)) return 'Invalid pixel data';
            if (!isValidImageRef(piece.imageWhite) || !isValidImageRef(piece.imageBlack)) return 'Invalid piece image';
        }
    }
    if (project.squareLogic !== undefined) {
        const sl = project.squareLogic;
        if (!sl || typeof sl !== 'object' || Array.isArray(sl) || Object.keys(sl).length > PROJECT_LIMITS.maxSquareLogic) {
            return 'Invalid square logic';
        }
    }
    let size = 0;
    try {
        size = JSON.stringify(project).length;
    } catch {
        return 'Invalid project';
    }
    if (size > PROJECT_LIMITS.maxTotalJsonLength) return 'Project is too large';
    return null;
}

/** Trimmed display name within 1..max characters, or null. */
export function cleanDisplayName(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const t = value.trim();
    return t.length >= 1 && t.length <= PROJECT_LIMITS.displayName ? t : null;
}
