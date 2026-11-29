/**
 * The iOS share extension's Swift, as OUR patch makes it (2026-11-29: a PDF
 * shared from the Urssaf app reached the app EMPTY, and the app went home in
 * silence). Swift cannot be compiled or run on this Linux box, so this is a
 * string-level guard, in two halves:
 *
 * 1. the patch file carries the fix (a `npm ci` without it would restore the
 *    upstream extension and the silent loss);
 * 2. the plugin's OWN generator — the function prebuild calls to write
 *    `ios/<target>/ShareViewController.swift` — returns the patched Swift,
 *    with the scheme filled in. That is the proof the build gets it.
 *
 * What this cannot see: that the Swift compiles, and that iOS really hands
 * the Urssaf PDF over through one of these paths. That is NOT MEASURED until
 * an EAS iOS build on the owner's iPhone.
 */
import { readFileSync } from "fs";
import { join } from "path";
import appJson from "../../app.json";
import { markerFromShareLink } from "@/stores/shareFailures.store";

const ROOT = join(__dirname, "..", "..");
const patch = readFileSync(join(ROOT, "patches", "expo-share-intent+8.0.1.patch"), "utf8");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const writer = require("expo-share-intent/plugin/build/ios/writeIosShareExtensionFiles") as {
  getShareExtensionViewControllerContent: (scheme: string, group: string, hideView?: boolean) => string;
};

const FIX = [
  // the real content type's file, copied inside the completion
  "loadFileRepresentation(forTypeIdentifier: typeIdentifier)",
  // a URL into the sender's sandbox, read under its security scope
  "startAccessingSecurityScopedResource()",
  // an item handed over as bytes
  "if let data = item as? Data",
  // "1795941323234" → "1795941323234.pdf", application/pdf
  "UTType(identifier)?.preferredFilenameExtension",
  "UTType(identifier)?.preferredMIMEType",
  // nothing dropped in silence: counted, and said by the app
  "self.failedFiles += 1",
  '"&failed=\\(failed)&received=\\(received)"',
];

describe("the patch file", () => {
  it.each(FIX)("adds %s", (line) => {
    expect(patch.split("\n").some((l) => l.startsWith("+") && l.includes(line))).toBe(true);
  });

  it("removes upstream's PDF path that dropped a Data item and opened the app empty", () => {
    expect(patch).toMatch(/^-\s+if let url = try\? await attachment\.loadItem\(forTypeIdentifier: self\.pdfContentType\) as\? URL/m);
  });

  it("keeps the earlier Android and target-name fixes", () => {
    expect(patch).toContain("ExpoShareIntentModule.kt");
    expect(patch).toContain("iosShareExtensionTargetName");
  });
});

describe("what prebuild writes into the extension", () => {
  const scheme = String(appJson.expo.scheme);
  const swift = writer.getShareExtensionViewControllerContent(scheme, "group.test", true);

  it.each(FIX)("contains %s", (line) => {
    expect(swift).toContain(line);
  });

  it("is filled in for this app's scheme", () => {
    expect(swift).toContain(`let shareProtocol: String = "${scheme}"`);
    expect(swift).not.toContain("<SCHEME>");
  });

  it("the link it builds is the one the app reads", () => {
    // The Swift's own template, with what a failed Urssaf share would put in it.
    const template = /"\\\(shareProtocol\):\/\/dataUrl=\\\(sharedKey\)\?nonce=\\\(nonce\)\\\(marker\)#\\\(type\)"/;
    expect(swift).toMatch(template);
    const link = `${scheme}://dataUrl=${scheme}ShareKey?nonce=AB-12&failed=1&received=0#file`;
    expect(markerFromShareLink(link)).toEqual({ failed: 1, received: 0 });
  });
});
