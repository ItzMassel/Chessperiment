// The logic blocks the AI can use, kept in step with the piece logic editor
// (PIECE_BLOCK_SCHEMA in piece-editor/[id]/logic/blocklyDefinitions.ts) and with what
// engine/logic/LogicRunner.ts really runs. Used by the server and by the browser tool handler.

const PIECES = ['Any', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King', 'a custom piece name'];
const COMPARISONS = ['==', '!=', '>', '<', '>=', '<='];

export const BLOCK_TEMPLATES = [
  { id: 'on-is-captured', type: 'trigger', label: 'onIsCaptured', description: 'Fires on this piece when it is captured.', sockets: [{ id: 'by', type: 'select', options: PIECES }] },
  { id: 'on-captured', type: 'trigger', label: 'onCaptured', description: 'Fires on this piece when it captures another piece.', sockets: [{ id: 'by', type: 'select', options: PIECES }] },
  { id: 'on-threat', type: 'trigger', label: 'onThreat', description: 'Fires while this piece is threatened.', sockets: [{ id: 'by', type: 'select', options: PIECES }] },
  { id: 'on-move', type: 'trigger', label: 'onMove', description: 'Fires whenever this piece moves.', sockets: [] },
  { id: 'on-environment', type: 'trigger', label: 'onEnvironment', description: 'Fires at the start of its side\'s turn, when the square this piece stands on matches (a1 is a Black Square; Is Attacked means an enemy piece could capture on it).', sockets: [{ id: 'condition', type: 'select', options: ['White Square', 'Black Square', 'Is Attacked'] }] },
  { id: 'on-var', type: 'trigger', label: 'onVar', description: 'Fires when a variable of this piece matches a condition.', sockets: [{ id: 'varName', type: 'text' }, { id: 'op', type: 'select', options: COMPARISONS }, { id: 'value', type: 'text' }] },
  { id: 'cooldown', type: 'effect', label: 'cooldown', description: 'The piece cannot move for this many of its side\'s turns (full-moves), or for this many half-moves, i.e. single moves by either side: 2 half-moves block one turn, 1 half-move blocks nothing.', sockets: [{ id: 'duration', type: 'number' }, { id: 'unit', type: 'select', options: ['full-moves', 'half-moves'] }] },
  { id: 'transformation', type: 'effect', label: 'transformation', description: 'Transforms this piece into another type.', sockets: [{ id: 'target', type: 'select', options: ['Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King', 'a custom piece name'] }] },
  { id: 'modify-var', type: 'effect', label: 'modVar', description: 'Changes a variable of this piece.', sockets: [{ id: 'varName', type: 'text' }, { id: 'op', type: 'select', options: ['+=', '-=', '='] }, { id: 'value', type: 'number' }] },
  { id: 'move', type: 'effect', label: 'move', description: 'Pushes this piece further along a direction after it moved. It stops in front of other pieces and never captures.', sockets: [{ id: 'direction', type: 'select', options: ['Move direction', 'Reverse direction', 'Forward', 'Backward', 'Left', 'Right'] }, { id: 'distance', type: 'number' }, { id: 'edge', type: 'select', options: ['Fall off the board', 'Stop at the edge'] }] },
  { id: 'clone', type: 'effect', label: 'clone', description: 'Adds a new piece if the square is free.', sockets: [{ id: 'piece', type: 'select', options: ['This piece', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'a custom piece name'] }, { id: 'where', type: 'select', options: ['Where it came from', 'Offset'] }, { id: 'right', type: 'number' }, { id: 'forward', type: 'number' }, { id: 'side', type: 'select', options: ['Same side', 'Opponent'] }] },
  { id: 'prevent', type: 'effect', label: 'prevent', description: 'Prevents the move or capture that triggered it. Jump Back: the move is not allowed at all. Nearest Square: a capturing piece lands on the nearest free square instead. Share Square: the capturing piece and the defender share the square. The last two only apply to captures.', sockets: [{ id: 'action', type: 'select', options: ['Jump Back', 'Nearest Square', 'Share Square'] }] },
  { id: 'explode', type: 'effect', label: 'explode', description: 'Explodes, removing the pieces within the radius.', sockets: [{ id: 'radius', type: 'number' }] },
  { id: 'tell-user', type: 'effect', label: 'tellUser', description: 'Shows a message to the player.', sockets: [{ id: 'message', type: 'text' }] },
  { id: 'ask-user', type: 'effect', label: 'askUser', description: 'Asks the player a question and waits for the answer, which is stored in the variable "answer".', sockets: [{ id: 'question', type: 'text' }, { id: 'options', type: 'text', description: 'comma-separated choices' }] },
  { id: 'if', type: 'effect', label: 'if', description: 'Compares two values (literals or variables) and runs its THEN or ELSE branch before continuing.', sockets: [{ id: 'left', type: 'text' }, { id: 'op', type: 'select', options: COMPARISONS }, { id: 'right', type: 'text' }] },
  { id: 'kill', type: 'terminal', label: 'kill', description: 'Removes a piece from the board.', sockets: [{ id: 'target', type: 'select', options: ['Selected Piece', 'Attacker'] }] },
  { id: 'win', type: 'terminal', label: 'win', description: 'Declares a win for this piece\'s side.', sockets: [] },
];
