import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { noBreakBits } from "./NoBreak";

const html = (t: string) => renderToStaticMarkup(<p>{noBreakBits(t)}</p>);

describe("bit depths never split across lines", () => {
  it("wraps each {n}-bit in a nowrap span and keeps the plain hyphen", () => {
    expect(html("10-bit 4:2:2 becomes 8-bit 4:2:0.")).toBe('<p><span class="nowrap">10-bit</span> 4:2:2 becomes <span class="nowrap">8-bit</span> 4:2:0.</p>');
    expect(html("14-bit or 16-bit 4:2:0")).toBe('<p><span class="nowrap">14-bit</span> or <span class="nowrap">16-bit</span> 4:2:0</p>');
  });
  it("leaves text without a bit depth as it is", () => {
    expect(noBreakBits("About 1.1 GB.")).toBe("About 1.1 GB.");
    expect(html("8-bits-ish")).toBe("<p>8-bits-ish</p>");
  });
});
