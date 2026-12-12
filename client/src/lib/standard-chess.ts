/** Piece placement for a standard 8x8 chess game, keyed by "x,y" with y=0 at the top (black's side). */
export function getStandardChessPieces(): Record<string, { type: string; color: string }> {
    const backRow = ['Rook', 'Knight', 'Bishop', 'Queen', 'King', 'Bishop', 'Knight', 'Rook'];
    const pieces: Record<string, { type: string; color: string }> = {};

    backRow.forEach((type, x) => {
        pieces[`${x},0`] = { type, color: 'black' };
        pieces[`${x},1`] = { type: 'Pawn', color: 'black' };
        pieces[`${x},6`] = { type: 'Pawn', color: 'white' };
        pieces[`${x},7`] = { type, color: 'white' };
    });

    return pieces;
}
