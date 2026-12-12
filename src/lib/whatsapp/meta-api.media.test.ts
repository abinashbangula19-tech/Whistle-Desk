import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendLocationMessage, sendMediaMessage } from "./meta-api";

// Capture the JSON body each helper POSTs to Meta so we can assert the
// exact payload shape per media kind without hitting the network.
interface CapturedBody {
  type?: string;
  image?: Record<string, unknown>;
  video?: Record<string, unknown>;
  document?: Record<string, unknown>;
  audio?: Record<string, unknown>;
  location?: Record<string, unknown>;
}
let captured: CapturedBody | null = null;

function okFetch() {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    captured = init?.body ? (JSON.parse(init.body as string) as CapturedBody) : null;
    return {
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.TEST" }] }),
    } as Response;
  });
}

const BASE = {
  phoneNumberId: "test-phone",
  accessToken: "test-token",
  to: "1234567890",
  link: "https://cdn.example.com/file",
} as const;

describe("sendMediaMessage — payload shape", () => {
  beforeEach(() => {
    captured = null;
    vi.stubGlobal("fetch", okFetch());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends image with a caption and no filename", async () => {
    await sendMediaMessage({ ...BASE, kind: "image", caption: "hello", filename: "x.png" });
    expect(captured?.type).toBe("image");
    expect(captured?.image).toEqual({ link: BASE.link, caption: "hello" });
    expect(captured?.image?.filename).toBeUndefined();
  });

  it("sends document with both caption and filename", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "document",
      caption: "invoice",
      filename: "invoice.pdf",
    });
    expect(captured?.type).toBe("document");
    expect(captured?.document).toEqual({
      link: BASE.link,
      caption: "invoice",
      filename: "invoice.pdf",
    });
  });

  it("sends audio with NO caption and NO filename (Meta rejects both)", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "audio",
      caption: "should be dropped",
      filename: "voice.ogg",
    });
    expect(captured?.type).toBe("audio");
    expect(captured?.audio).toEqual({ link: BASE.link });
  });

  it("throws when no link is provided", async () => {
    await expect(
      sendMediaMessage({ ...BASE, link: "", kind: "image" }),
    ).rejects.toThrow(/requires a link/);
  });

  it("sends video with link and optional caption", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "video",
      caption: "3BHK Walkthrough",
    });
    expect(captured?.type).toBe("video");
    expect(captured?.video).toEqual({
      link: BASE.link,
      caption: "3BHK Walkthrough",
    });
  });

  it("sends location pin with coordinates, name, and address", async () => {
    await sendLocationMessage({
      phoneNumberId: BASE.phoneNumberId,
      accessToken: BASE.accessToken,
      to: BASE.to,
      latitude: 22.2275,
      longitude: 84.8202,
      name: "Kalinga Enclave 3BHK",
      address: "Civil Township, Rourkela",
    });
    expect(captured?.type).toBe("location");
    expect(captured?.location).toEqual({
      latitude: 22.2275,
      longitude: 84.8202,
      name: "Kalinga Enclave 3BHK",
      address: "Civil Township, Rourkela",
    });

    await expect(
      sendLocationMessage({
        phoneNumberId: BASE.phoneNumberId,
        accessToken: BASE.accessToken,
        to: BASE.to,
        latitude: 120,
        longitude: 84.8202,
        name: "Invalid",
      }),
    ).rejects.toThrow(/latitude/);
  });
});
