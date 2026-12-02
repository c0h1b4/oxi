import { describe, expect, it } from "vitest";
import { pageBackground } from "../EmailRenderer";

describe("pageBackground", () => {
  it("ignores backgrounds of buttons and other elements", () => {
    const googleCalendar = `.primary-text:not([class^="x_"]) { color: #e8eaed !important; }
      .primary-button:not([class^="x_"]) { background-color: #8ab4f8 !important; }`;
    expect(pageBackground(googleCalendar)).toBeNull();
  });

  it("takes the background of the body or a wrapper", () => {
    expect(pageBackground(`.btn { background: #f00 } body { background-color: #121212 }`)).toBe("#121212");
    expect(pageBackground(`.email-wrapper { background: #1e1e1e; }`)).toBe("#1e1e1e");
  });
});
