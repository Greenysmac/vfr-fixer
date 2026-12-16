/**
 * Bit depths on one line: every "{n}-bit" in a line the panel draws is wrapped in a
 * nowrap span, so "10-" and "bit" never split across lines. The strings themselves keep the plain hyphen, so tests,
 * logs and exports read as before, and no glyph has to exist in Premiere's font.
 */
import React from "react";

const BITS = /(\d+-bit)(?![\w-])/;

export function noBreakBits(text: string): React.ReactNode {
  const parts = text.split(new RegExp(BITS.source, "g"));
  if (parts.length === 1) return text;
  return <>{parts.map((part, i) => (i % 2 === 1 ? <span key={i} className="nowrap">{part}</span> : part))}</>;
}
