import type { Amount, Count, Move } from "@/engine/vectorNotation";
import { formatMoves } from "@/lib/notationEditor";

export function notation_to_object(token:any) {
  return {
    kind: token.split("(")[0],
    x: parseInt(token.match(/-?\d+/)[0]),
    y: parseInt(token.match(/-?\d+/g)[1]),
    count:
      token.split(")")[1] === "n"
        ? Infinity
        : token.split(")")[1].length > 0
          ? parseInt(token.split(")")[1])
          : 1,
  };
}

export function object_to_notation(token:{modifier?:"sym",exclude?:true,kind?:string,x?:Amount,y?:Amount,count?:Count}) {
    // Full moves, including variable coordinates and counts, are written by the notation editor's formatter
    // (an excluded move also goes through the formatter so it is written as not(...))
    if (token.kind && token.x !== undefined && token.y !== undefined) return formatMoves([token as Move]);
    return`${token.modifier ? token.modifier + "(" : ""}${token.kind ? token.kind : ""}${token.kind ? "(" : ""}${token.x !== undefined ? token.x : ""}${token.y !== undefined ? "," : ""}${token.y !== undefined ? token.y : ""}${token.kind ? ")" : ""}${typeof token.count === "object" ? "" : token.count !== undefined ? token.count : ""}${token.modifier ? ")" : ""}`
}