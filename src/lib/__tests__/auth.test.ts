// @vitest-environment node
import { test, expect, vi, beforeEach } from "vitest";
import { SignJWT } from "jose";

const mockCookies = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve(mockCookies),
}));

import {
  createSession,
  getSession,
  deleteSession,
  verifySession,
} from "@/lib/auth";

const JWT_SECRET = new TextEncoder().encode("development-secret-key");

async function makeToken(
  payload: object,
  expiresAt: number = Math.floor(Date.now() / 1000) + 60 * 60
) {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(expiresAt)
    .setIssuedAt()
    .sign(JWT_SECRET);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// createSession

test("createSession sets httpOnly cookie named auth-token", async () => {
  await createSession("user-1", "a@example.com");

  expect(mockCookies.set).toHaveBeenCalledOnce();
  const [name, , options] = mockCookies.set.mock.calls[0];
  expect(name).toBe("auth-token");
  expect(options.httpOnly).toBe(true);
  expect(options.sameSite).toBe("lax");
  expect(options.path).toBe("/");
});

test("createSession token encodes userId and email", async () => {
  await createSession("user-1", "a@example.com");

  const [, token] = mockCookies.set.mock.calls[0];
  const { jwtVerify } = await import("jose");
  const { payload } = await jwtVerify(token, JWT_SECRET);

  expect(payload.userId).toBe("user-1");
  expect(payload.email).toBe("a@example.com");
});

test("createSession sets cookie expiry ~7 days in the future", async () => {
  await createSession("user-1", "a@example.com");

  const [, , options] = mockCookies.set.mock.calls[0];
  const diff = options.expires.getTime() - Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  expect(diff).toBeGreaterThan(sevenDaysMs - 5000);
  expect(diff).toBeLessThanOrEqual(sevenDaysMs);
});

// getSession

test("getSession returns null when cookie is absent", async () => {
  mockCookies.get.mockReturnValue(undefined);

  expect(await getSession()).toBeNull();
});

test("getSession returns session payload for a valid token", async () => {
  const token = await makeToken({ userId: "user-1", email: "a@example.com" });
  mockCookies.get.mockReturnValue({ value: token });

  const session = await getSession();

  expect(session?.userId).toBe("user-1");
  expect(session?.email).toBe("a@example.com");
});

test("getSession returns null for a malformed token", async () => {
  mockCookies.get.mockReturnValue({ value: "not-a-jwt" });

  expect(await getSession()).toBeNull();
});

test("getSession returns null for an expired token", async () => {
  const expiredAt = Math.floor(Date.now() / 1000) - 60;
  const token = await makeToken(
    { userId: "user-1", email: "a@example.com" },
    expiredAt
  );
  mockCookies.get.mockReturnValue({ value: token });

  expect(await getSession()).toBeNull();
});

// deleteSession

test("deleteSession removes the auth-token cookie", async () => {
  await deleteSession();

  expect(mockCookies.delete).toHaveBeenCalledOnce();
  expect(mockCookies.delete).toHaveBeenCalledWith("auth-token");
});

// verifySession

test("verifySession returns null when request has no cookie", async () => {
  const req = { cookies: { get: () => undefined } } as any;

  expect(await verifySession(req)).toBeNull();
});

test("verifySession returns session payload for a valid token", async () => {
  const token = await makeToken({ userId: "user-2", email: "b@example.com" });
  const req = {
    cookies: {
      get: (name: string) =>
        name === "auth-token" ? { value: token } : undefined,
    },
  } as any;

  const session = await verifySession(req);

  expect(session?.userId).toBe("user-2");
  expect(session?.email).toBe("b@example.com");
});

test("verifySession returns null for an invalid token", async () => {
  const req = {
    cookies: { get: () => ({ value: "bad-token" }) },
  } as any;

  expect(await verifySession(req)).toBeNull();
});

test("verifySession returns null for an expired token", async () => {
  const expiredAt = Math.floor(Date.now() / 1000) - 60;
  const token = await makeToken(
    { userId: "user-2", email: "b@example.com" },
    expiredAt
  );
  const req = {
    cookies: { get: () => ({ value: token }) },
  } as any;

  expect(await verifySession(req)).toBeNull();
});
