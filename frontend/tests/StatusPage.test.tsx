import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { checkLoginLibrary } from "../src/crypto/loginLibrary";
import { StatusPage } from "../src/pages/StatusPage";

vi.mock("../src/crypto/loginLibrary", () => ({ checkLoginLibrary: vi.fn() }));

function backendReplies(status: string, node1: string, code = 200) {
  const body = { status, services: { database: "up", auth: "up", node1 } };
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(Response.json(body, { status: code }))));
}

beforeEach(() => {
  vi.mocked(checkLoginLibrary).mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows that all services are up", async () => {
  backendReplies("ok", "up");
  render(<StatusPage />);
  await screen.findByText("All services are up.");
  expect(screen.getAllByText("up")).toHaveLength(3);
});

test("shows which node is down", async () => {
  backendReplies("degraded", "down");
  render(<StatusPage />);
  await screen.findByText(/Some storage nodes are down/);
  expect(screen.getByRole("row", { name: "Storage node 1 down" })).toBeTruthy();
});

test("shows the report that comes with a 503 reply", async () => {
  backendReplies("down", "down", 503);
  render(<StatusPage />);
  await screen.findByText("The app cannot work right now.");
});

test.each([
  ["a network error", () => Promise.reject(new TypeError("failed"))],
  ["an error page from the web server", () => Promise.resolve(new Response("<html>", { status: 502 }))],
])("handles %s", async (_, reply) => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(reply));
  render(<StatusPage />);
  await screen.findByText("The backend cannot be reached.");
});

test("shows when the login library fails", async () => {
  backendReplies("ok", "up");
  vi.mocked(checkLoginLibrary).mockRejectedValue(new Error("blocked"));
  render(<StatusPage />);
  await screen.findByText("Login library: failed");
});
