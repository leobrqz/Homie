import { describe, expect, it } from "vitest";
import { createSidecarEnvironment, DESKTOP_API_HOST, DESKTOP_API_PORT, getDesktopApiPort } from "./server-supervisor.js";

describe("Windows desktop server configuration", () => {
  it("pins the desktop API to loopback and the assistant port while preserving other environment values", () => {
    const env = createSidecarEnvironment(
      { HOST: "0.0.0.0", PORT: "9999", OURHOME_DB: "wrong.sqlite", CUSTOM_FLAG: "kept" },
      "C:/Users/test/AppData/Local/OurHomeData/ourhome.sqlite",
      "C:/Users/test/AppData/Local/OurHomeData",
      "C:/Users/test/AppData/Local/OurHome/tls",
    );

    expect(env.HOST).toBe(DESKTOP_API_HOST);
    expect(env.PORT).toBe(String(DESKTOP_API_PORT));
    expect(env.OURHOME_DB).toBe("C:/Users/test/AppData/Local/OurHomeData/ourhome.sqlite");
    expect(env.OURHOME_DATA_DIR).toBe("C:/Users/test/AppData/Local/OurHomeData");
    expect(env.OURHOME_LEGACY_TLS_DIR).toBe("C:/Users/test/AppData/Local/OurHome/tls");
    expect(env.CUSTOM_FLAG).toBe("kept");
  });

  it("allows an explicit safe port while keeping the listener on loopback", () => {
    expect(getDesktopApiPort("49152")).toBe(49152);
    const env = createSidecarEnvironment({}, "db", "data", "legacy", 49152);
    expect(env.HOST).toBe(DESKTOP_API_HOST);
    expect(env.PORT).toBe("49152");
  });

  it.each(["0", "80", "65536", "3031;0.0.0.0", " 49152 "]) (
    "rejects unsafe API port value %s",
    (value) => expect(() => getDesktopApiPort(value)).toThrow(),
  );
});
