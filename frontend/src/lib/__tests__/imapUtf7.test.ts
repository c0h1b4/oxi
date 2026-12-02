import { describe, expect, it } from "vitest";
import { decodeImapUtf7, encodeImapUtf7 } from "../imapUtf7";

describe("decodeImapUtf7", () => {
  it("decodes Swedish letters", () => {
    expect(decodeImapUtf7("K&APY-p")).toBe("Köp");
    expect(decodeImapUtf7("R&AOQ-kningar")).toBe("Räkningar");
    expect(decodeImapUtf7("&AMUA5ADl-")).toBe("Åäå");
  });

  it("decodes an escaped ampersand", () => {
    expect(decodeImapUtf7("A&-B")).toBe("A&B");
  });

  it("leaves ASCII and invalid sequences alone", () => {
    expect(decodeImapUtf7("Old/Work/Projects")).toBe("Old/Work/Projects");
    expect(decodeImapUtf7("a&!!-b")).toBe("a&!!-b");
  });
});

describe("encodeImapUtf7", () => {
  it("encodes non-ASCII and ampersands", () => {
    expect(encodeImapUtf7("Köp")).toBe("K&APY-p");
    expect(encodeImapUtf7("A&B")).toBe("A&-B");
  });

  it("round-trips", () => {
    for (const name of ["Köp", "Räkningar 2026", "Åäö & co", "日本語", "plain"]) {
      expect(decodeImapUtf7(encodeImapUtf7(name))).toBe(name);
    }
  });
});
