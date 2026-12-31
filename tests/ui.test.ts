import { describe, expect, it } from "vitest";
import { pretty } from "../src/ui/dom";

describe("names on screen", () => {
  it("turns bank capitals into normal text", () => {
    expect(pretty("FARMACIA DEL SOL")).toBe("Farmacia del Sol");
    expect(pretty("LÓPEZ Y ASOCIADOS")).toBe("López y Asociados");
    expect(pretty("LA CASA DE TOÑO")).toBe("La Casa de Toño");
  });
  it("keeps initials and web addresses readable", () => {
    expect(pretty("CFE SUMINISTRO")).toBe("CFE Suministro");
    expect(pretty("KFC CENTRO")).toBe("KFC Centro");
    expect(pretty("NETFLIX.COM")).toBe("Netflix.com");
  });
  it("leaves what a person wrote alone", () => expect(pretty("renta depa")).toBe("renta depa"));
});
