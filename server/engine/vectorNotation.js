export const BLOCKED = "#blocked";
/** True for moves in this notation. Old condition-based rules have no `kind`. */
export function isNotationMove(m) {
    const move = m;
    return (!!move &&
        typeof move.kind === "string" &&
        typeof move.x === "number" &&
        typeof move.y === "number");
}
/** All distinct mirrored / swapped variants of (x, y): 8 for a knight, 4 for (1,1) or (0,1). */
export function symExpand(x, y) {
    const variants = new Map();
    for (const [a, b] of [[x, y], [y, x]]) {
        for (const signX of [1, -1]) {
            for (const signY of [1, -1]) {
                // "+ 0" turns -0 into 0
                const variant = [a * signX + 0, b * signY + 0];
                variants.set(variant.join(","), variant);
            }
        }
    }
    return [...variants.values()];
}
/** Keeps only notation moves and resolves `sym`. Returns new objects, the input is untouched. */
export function expandMoves(moves) {
    const expanded = [];
    for (const move of moves) {
        if (!isNotationMove(move))
            continue;
        if (move.modifier === "sym") {
            const { modifier, ...rest } = move;
            for (const [x, y] of symExpand(move.x, move.y)) {
                expanded.push({ ...rest, x, y });
            }
        }
        else {
            expanded.push({ ...move });
        }
    }
    return expanded;
}
/** How many steps a move may take right now. */
export function resolveCount(count, variables) {
    if (count === "n")
        return Infinity;
    if (typeof count === "number")
        return count;
    if (count && typeof count === "object") {
        const value = Number(variables?.[count.variable] ?? 0);
        return Math.max(0, Math.floor(count.base + (Number.isFinite(value) ? value : 0)));
    }
    return 1;
}
export function getLegalMoves(board, from, color, moves, variables) {
    const found = new Map();
    const forward = color === "black" ? -1 : 1;
    const height = board.length;
    for (const move of moves) {
        let stepX = move.x;
        let stepY = move.y * forward;
        // A step of (0,0) never leaves the square; skip it so "n" cannot loop forever.
        if (stepX === 0 && stepY === 0)
            continue;
        const limit = move.kind === "jump" ? 1 : resolveCount(move.count, variables);
        let x = from.x;
        let y = from.y;
        // Rebounding and wrapping can walk in circles; stop once a square is reached the same way twice.
        const visited = new Set();
        for (let step = 1; step <= limit; step++) {
            let nextX = x + stepX;
            let nextY = y + stepY;
            const width = board[y]?.length ?? 0;
            if (move.wrap && width > 0) {
                nextX = ((nextX % width) + width) % width;
            }
            else if (move.bounce && (nextX < 0 || nextX >= width)) {
                stepX = -stepX;
                nextX = x + stepX;
            }
            if (move.bounce && (nextY < 0 || nextY >= height)) {
                stepY = -stepY;
                nextY = y + stepY;
            }
            x = nextX;
            y = nextY;
            const row = board[y];
            if (!row || x < 0 || x >= row.length)
                break; // off the board
            const key = `${x},${y},${stepX},${stepY}`;
            if (visited.has(key))
                break;
            visited.add(key);
            // The piece has left its own square, so a rebounding walk may pass over it
            const atStart = x === from.x && y === from.y;
            const cell = atStart ? null : row[x];
            if (cell === BLOCKED)
                break; // hole in the board
            if (cell === color)
                break; // own piece
            if (!atStart)
                found.set(`${x},${y}`, { x, y });
            if (cell !== null)
                break; // enemy piece: capture, then stop
        }
    }
    return [...found.values()];
}
