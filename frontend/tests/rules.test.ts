import { expect, test } from "vitest";

import results from "../src/activityResults.json";
import { ApiError } from "../src/api/http";
import { IntegrityError, UnreadableError } from "../src/crypto/errors";
import { nameMatches, nameParts, plainName, realType, savedName } from "../src/fileName";
import { formatSize } from "../src/format";
import { describeError } from "../src/messages";
import { fileSafety, nameList, NODES } from "../src/nodes";
import { isGoodPassword, PASSWORD_RULES } from "../src/passwordRule";
import { cleanEmail, cleanPersonName, cleanPhone, cleanUsername } from "../src/personalDetails";

const without = (...down: string[]) => NODES.filter((node) => !down.includes(node));

test("a hidden direction character is shown and not saved", () => {
  const name = "report\u202Efdp.exe";
  expect(nameParts(name)).toEqual([
    { text: "report", hidden: false },
    { text: "U+202E", hidden: true },
    { text: "fdp.exe", hidden: false },
  ]);
  expect(plainName(name)).toBe("report[U+202E]fdp.exe");
  expect(savedName(name)).toBe("report_fdp.exe");
  expect(realType(name)).toBe("EXE");
});

test.each([
  "\u061C", "\u200B", "\u200E", "\u200F", "\u202A", "\u202B", "\u202C", "\u202D", "\u202E",
  "\u2028", "\u2029", "\u2066", "\u2067", "\u2068", "\u2069", "\uFEFF", "\n", "\0", "\u007F",
  "\u{E0041}",
])("character %j never reaches the page or the disk", (character) => {
  const name = `a${character}b.txt`;
  expect(plainName(name)).not.toContain(character);
  expect(savedName(name)).toBe("a_b.txt");
});

test("normal names stay as they are", () => {
  for (const name of ["Résumé (2).pdf", "صورة.jpg", "写真.png", "family 👨‍👩‍👧.jpg", "می‌خواهم.txt"]) {
    expect(plainName(name)).toBe(name);
    expect(savedName(name)).toBe(name);
  }
});

test("names cannot hold a path, and always give a file", () => {
  expect(savedName("../a\\b.txt")).toBe(".._a_b.txt");
  expect(savedName("")).toBe("file");
});

test.each([
  ["archive.tar.gz", "GZ"],
  ["photo.JPG", "JPG"],
  ["readme", undefined],
  ["a.exe\u202E", "EXE_"],
])("the type of %j is %s", (name, type) => {
  expect(realType(name)).toBe(type);
});

test("a complete file survives two nodes, but not three", () => {
  expect(fileSafety([], NODES)).toMatchObject({ reachable: 5, stored: 5 });
  expect(fileSafety([], without("node2", "node4"))).toMatchObject({
    reachable: 3,
    pieces: ["ready", "down", "ready", "down", "ready"],
  });
  expect(fileSafety([], without("node1", "node2", "node4")).reachable).toBe(2);
});

test("different parts of a file can lack different pieces", () => {
  const missing = [["node1"], ["node4"]];
  expect(fileSafety(missing, NODES)).toEqual({
    // Every part still has four pieces, although two nodes are incomplete.
    reachable: 4,
    stored: 4,
    pieces: ["missing", "ready", "ready", "missing", "ready"],
  });
  expect(fileSafety(missing, without("node2", "node3")).reachable).toBe(2);
});

test("lists nodes in words", () => {
  expect(nameList(["node2"])).toBe("Node 2");
  expect(nameList(["node1", "node2", "node5"])).toBe("Node 1, Node 2 and Node 5");
});

test.each([
  [0, "0 bytes"],
  [1, "1 byte"],
  [1536, "1.5 KB"],
  [1024 * 1024 - 1, "1.0 MB"],
  [400 * 1024 * 1024, "400 MB"],
])("%i is written as %s", (bytes, text) => {
  expect(formatSize(bytes)).toBe(text);
});

test.each([
  [new ApiError(401, "login_failed"), /^Wrong user name or password\.$/],
  [new ApiError(413, "storage_limit_reached"), /no space left/],
  [new ApiError(429, "too_many_requests"), /Too many requests/],
  [new ApiError(503, "not_enough_nodes"), /Not enough storage nodes/],
  [new ApiError(502, "server_error"), /server is not answering/],
  [new TypeError("Failed to fetch"), /cannot be reached/],
  [new IntegrityError("details"), /damaged or was changed/],
  [new UnreadableError("details"), /Nothing was saved\. Download it again\./],
  [new Error("internal details"), /Something went wrong/],
])("%s has a clear message", (error, message) => {
  expect(describeError(error)).toMatch(message);
  expect(describeError(error)).not.toContain("details");
});

test.each([
  ["Résumé.PDF", "résumé", true],
  ["Re\u0301sume\u0301.pdf", " RÉS ", true],
  ["report\u202Efdp.exe", "u+202e", true],
  ["report\u202Efdp.exe", "pdf", false],
  ["notes.txt", "photo", false],
])("the name %j found with %j: %s", (name, search, found) => {
  expect(nameMatches(name, search)).toBe(found);
});

const unmet = (password: string, username = "alice") =>
  PASSWORD_RULES.filter(({ isMet }) => !isMet(password, username)).map(({ id }) => id);

test.each([
  ["Tr4velling-far", []],
  ["Sh0rt-pass1", ["length"]],
  ["tr4velling-far", ["upper"]],
  ["TR4VELLING-FAR", ["lower"]],
  ["Travelling-far", ["number"]],
  ["Tr4vellingsfar", ["special"]],
  // A space is allowed, but it is not a special character.
  ["Tr4velling far", ["special"]],
  ["Ünder-9-brücken", []],
  ["", ["length", "upper", "lower", "number", "special", "common", "username"]],
])("the password %j breaks the rules %j", (password, rules) => {
  expect(unmet(password)).toEqual(rules);
  expect(isGoodPassword(password, "alice")).toBe(rules.length === 0);
});

test.each([
  "Password123!", "P@ssw0rd2024!", "Welcome2024!!", "Qwertyuiop1!", "Admin123456!", "Aaaaaaaaaa1!",
  "Letmein12345!", "1L0vey0u!!!!!", "Summer2025!!!", "Abc123!Abc123!",
  // The public login of the online demo.
  "Demo@Cloud2026", "demo@Cloud2026!",
])("%s is a common password", (password) => {
  expect(unmet(password)).toEqual(["common"]);
});

test.each([
  ["My-Alice-is-9", "alice"],
  ["xxALICExx-99-a", " Alice "],
  ["Tall.Tree-77.oak", "tall.tree"],
])("%j contains the username %j", (password, username) => {
  expect(unmet(password, username)).toEqual(["username"]);
});

test("the text about the test results is still true", () => {
  const { detectors, comparison } = results;
  const rules = detectors["Rules alone"];
  const together = detectors["Rules and model together"];
  expect(comparison.both_together_are_better).toBe(false);
  const found = comparison.found_beyond_chance;
  expect(found["Rules and model together"]).toBeGreaterThan(found["Rules alone"]);
  expect(together.precision).toBeLessThan(rules.precision);
  for (const { attacks } of Object.values(detectors)) {
    expect(attacks["odd hours"].recall).toBeLessThan(0.1);
    expect(attacks["slow copying"].recall).toBeLessThan(0.5);
    expect(attacks["slow password guessing"].recall).toBeLessThan(0.5);
  }
});

test("personal details are cleaned like in the backend", () => {
  expect(cleanUsername("  Maya.B-1_x ")).toBe("maya.b-1_x");
  expect(cleanEmail(" Maya@Example.com ")).toBe("maya@example.com");
  expect(cleanPhone("+1 (202) 555-0123")).toBe("+12025550123");
  expect(cleanPersonName("  Anna   Maria ")).toBe("Anna Maria");
  for (const name of ["O'Neil-Sørensen", "李", "José"]) expect(cleanPersonName(name)).toBe(name);
});

test("personal details that are not allowed", () => {
  for (const text of ["ab", "a".repeat(33), "with space", "émile", ""]) {
    expect(cleanUsername(text), text).toBeUndefined();
  }
  for (const text of ["", "maya", "maya@example", "ma ya@example.com", "a@b@example.com", `${"a".repeat(250)}@example.com`]) {
    expect(cleanEmail(text), text).toBeUndefined();
  }
  for (const text of ["", "2025550123", "+0025550123", "+1 202 call me", "+1234567890123456"]) {
    expect(cleanPhone(text), text).toBeUndefined();
  }
  for (const text of ["", " ", "123", "Ma\u202eya", "a\nb", "x".repeat(61)]) {
    expect(cleanPersonName(text), text).toBeUndefined();
  }
});
