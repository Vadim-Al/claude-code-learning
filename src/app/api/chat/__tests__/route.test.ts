// @vitest-environment node
import { test, expect, vi, beforeEach } from "vitest";

const mockToDataStreamResponse = vi.hoisted(() =>
  vi.fn(() => new Response("stream"))
);

let capturedOnFinish: ((args: any) => Promise<void>) | undefined;
const mockStreamText = vi.hoisted(() =>
  vi.fn((opts: any) => {
    capturedOnFinish = opts.onFinish;
    return { toDataStreamResponse: mockToDataStreamResponse };
  })
);

const mockAppendResponseMessages = vi.hoisted(() =>
  vi.fn(({ messages }: any) => messages)
);

const mockPrismaUpdate = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockGetSession = vi.hoisted(() => vi.fn());
const mockModel = vi.hoisted(() => ({ modelId: "mock-model" }));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    streamText: mockStreamText,
    appendResponseMessages: mockAppendResponseMessages,
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: { project: { update: mockPrismaUpdate } },
}));

vi.mock("@/lib/auth", () => ({
  getSession: mockGetSession,
}));

vi.mock("@/lib/provider", () => ({
  getLanguageModel: () => mockModel,
}));

vi.mock("server-only", () => ({}));

import { POST } from "@/app/api/chat/route";
import { generationPrompt } from "@/lib/prompts/generation";

function makeRequest(body: object) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedOnFinish = undefined;
  mockStreamText.mockImplementation((opts: any) => {
    capturedOnFinish = opts.onFinish;
    return { toDataStreamResponse: mockToDataStreamResponse };
  });
  delete process.env.ANTHROPIC_API_KEY;
});

// --- Basic response ---

test("returns the data stream response", async () => {
  const req = makeRequest({ messages: [], files: {} });
  const res = await POST(req);

  expect(mockToDataStreamResponse).toHaveBeenCalledOnce();
  expect(res).toBeInstanceOf(Response);
});

test("calls streamText with the language model", async () => {
  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  expect(mockStreamText).toHaveBeenCalledOnce();
  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.model).toBe(mockModel);
});

// --- System message ---

test("prepends system message with generationPrompt", async () => {
  const userMessages = [{ role: "user", content: "make a button" }];
  const req = makeRequest({ messages: userMessages, files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.messages[0].role).toBe("system");
  expect(opts.messages[0].content).toBe(generationPrompt);
});

test("system message has Anthropic ephemeral cache control", async () => {
  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.messages[0].providerOptions?.anthropic?.cacheControl?.type).toBe(
    "ephemeral"
  );
});

test("original user messages are preserved after system message", async () => {
  const userMessages = [
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
  ];
  const req = makeRequest({ messages: userMessages, files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.messages).toHaveLength(3); // system + 2 original
  expect(opts.messages[1]).toEqual(userMessages[0]);
  expect(opts.messages[2]).toEqual(userMessages[1]);
});

// --- maxSteps ---

test("uses maxSteps=4 when ANTHROPIC_API_KEY is not set", async () => {
  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.maxSteps).toBe(4);
});

test("uses maxSteps=40 when ANTHROPIC_API_KEY is set", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-test-key";

  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.maxSteps).toBe(40);
});

// --- Tools ---

test("passes str_replace_editor and file_manager tools to streamText", async () => {
  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.tools).toHaveProperty("str_replace_editor");
  expect(opts.tools).toHaveProperty("file_manager");
});

// --- VirtualFileSystem deserialization ---

test("deserializes files from request into the file system tools", async () => {
  const files = {
    "App.jsx": {
      type: "file",
      content: "export default function App() { return <div/>; }",
    },
  };
  const req = makeRequest({ messages: [], files });
  await POST(req);

  // Tools are created with the deserialized FS — just verify the call succeeded
  const opts = mockStreamText.mock.calls[0][0];
  expect(opts.tools.str_replace_editor).toBeDefined();
});

// --- onFinish: project saving ---

test("saves project when projectId and session are present", async () => {
  mockGetSession.mockResolvedValue({ userId: "user-1" });

  const req = makeRequest({
    messages: [{ role: "user", content: "hi" }],
    files: {},
    projectId: "proj-1",
  });
  await POST(req);

  await capturedOnFinish!({ response: { messages: [] } });

  expect(mockPrismaUpdate).toHaveBeenCalledOnce();
  const args = mockPrismaUpdate.mock.calls[0][0];
  expect(args.where.id).toBe("proj-1");
  expect(args.where.userId).toBe("user-1");
  expect(typeof args.data.messages).toBe("string");
  expect(typeof args.data.data).toBe("string");
});

test("skips project save when no projectId", async () => {
  mockGetSession.mockResolvedValue({ userId: "user-1" });

  const req = makeRequest({ messages: [], files: {} });
  await POST(req);

  await capturedOnFinish!({ response: { messages: [] } });

  expect(mockPrismaUpdate).not.toHaveBeenCalled();
});

test("skips project save when user is not authenticated", async () => {
  mockGetSession.mockResolvedValue(null);

  const req = makeRequest({
    messages: [],
    files: {},
    projectId: "proj-1",
  });
  await POST(req);

  await capturedOnFinish!({ response: { messages: [] } });

  expect(mockPrismaUpdate).not.toHaveBeenCalled();
});

test("does not throw when prisma update fails", async () => {
  mockGetSession.mockResolvedValue({ userId: "user-1" });
  mockPrismaUpdate.mockRejectedValueOnce(new Error("DB error"));

  const req = makeRequest({
    messages: [],
    files: {},
    projectId: "proj-1",
  });
  await POST(req);

  await expect(
    capturedOnFinish!({ response: { messages: [] } })
  ).resolves.not.toThrow();
});

test("excludes system message from saved messages", async () => {
  mockGetSession.mockResolvedValue({ userId: "user-1" });
  mockAppendResponseMessages.mockImplementation(({ messages }: any) => messages);

  const req = makeRequest({
    messages: [{ role: "user", content: "make a button" }],
    files: {},
    projectId: "proj-1",
  });
  await POST(req);
  await capturedOnFinish!({ response: { messages: [] } });

  const { messages: savedMessages } = mockAppendResponseMessages.mock.calls[0][0];
  expect(savedMessages.every((m: any) => m.role !== "system")).toBe(true);
});
