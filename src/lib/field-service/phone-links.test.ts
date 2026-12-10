import { describe, expect, it } from "vitest";
import { buildCallHref, buildWhatsAppHref } from "./phone-links";

describe("phone-links helpers", () => {
  describe("buildCallHref", () => {
    it("formats E.164 numbers with + prefix cleanly", () => {
      expect(buildCallHref("+91 98765-43210")).toBe("tel:+919876543210");
    });

    it("adds + for digits-only numbers longer than 10 digits", () => {
      expect(buildCallHref("919876543210")).toBe("tel:+919876543210");
    });

    it("keeps 10-digit local numbers without adding +", () => {
      expect(buildCallHref("98765 43210")).toBe("tel:9876543210");
    });

    it("returns null for empty, null, or punctuation-only inputs", () => {
      expect(buildCallHref(null)).toBeNull();
      expect(buildCallHref(undefined)).toBeNull();
      expect(buildCallHref("")).toBeNull();
      expect(buildCallHref("   ---  ")).toBeNull();
    });
  });

  describe("buildWhatsAppHref", () => {
    it("strips + and formatting characters into wa.me digits URL", () => {
      expect(buildWhatsAppHref("+91 98765-43210")).toBe(
        "https://wa.me/919876543210",
      );
      expect(buildWhatsAppHref("919876543210")).toBe(
        "https://wa.me/919876543210",
      );
      expect(buildWhatsAppHref("(415) 555-1212")).toBe(
        "https://wa.me/4155551212",
      );
    });

    it("returns null for empty, null, or non-digit inputs", () => {
      expect(buildWhatsAppHref(null)).toBeNull();
      expect(buildWhatsAppHref(undefined)).toBeNull();
      expect(buildWhatsAppHref("")).toBeNull();
      expect(buildWhatsAppHref("+() -")).toBeNull();
    });
  });
});
