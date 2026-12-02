import { describe, expect, test } from "bun:test";
import { isUuid, openText, sealText } from "./sealed-id";
import { articleKey, shouldRecord } from "./visits";

describe("sealed visitor id", () => {
  test("round-trips a uuid and does not store it in the clear", async () => {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const id = crypto.randomUUID();
    const sealed = await sealText(key, id);
    expect(sealed).not.toContain(id);
    expect(await openText(key, sealed)).toBe(id);
  });

  test("accepts only uuid-shaped ids", () => {
    expect(isUuid("eadf019d-310e-495d-b31e-70096a457eea")).toBe(true);
    expect(isUuid("verification-note")).toBe(false);
  });
});

describe("article paths worth recording", () => {
  test("waits for a slug url to become the article id", () => {
    expect(articleKey("/blog/verification-note")).toBe("verification-note");
    expect(shouldRecord("/blog/verification-note")).toBe(false);
    expect(shouldRecord("/blog/eadf019d-310e-495d-b31e-70096a457eea")).toBe(true);
    expect(shouldRecord("/about")).toBe(true);
    expect(shouldRecord("/dashboard")).toBe(false);
  });
});
