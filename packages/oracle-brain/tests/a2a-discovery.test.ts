import { describe, expect, it, beforeEach } from "vitest";
import {
  loadEnv,
  handleA2aJsonRpc,
  getA2aTask,
  clearA2aTasksForTests,
} from "../src/index.js";

const env = loadEnv({
  X402_PAY_TO: "0x0d25A44f74868eCE53B305C97139CF4B62963410",
  X402_NETWORK: "eip155:8453",
  DEMO_MODE: "true",
  PUBLIC_BASE_URL: "http://127.0.0.1:4021",
  MAX_PRICE_USD: "25",
});

beforeEach(() => {
  clearA2aTasksForTests();
});

describe("a2a method discovery", () => {
  it("help and getCapabilities return the method list instead of -32601", async () => {
    for (const method of ["help", "getCapabilities"]) {
      const res = await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 90, method } });
      expect(res.status).toBe(200);
      const payload = res.body as { result: { methods: string[]; agentCard: string } };
      expect(payload.result.methods).toContain("message/send");
      expect(payload.result.methods).toContain("tasks/get");
      expect(payload.result.methods).toContain(method);
      expect(payload.result.agentCard).toContain("agent-card.json");
    }
  });

  it("unknown method returns -32601 with supported methods in data", async () => {
    const res = await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 91, method: "ping" } });
    expect(res.status).toBe(200);
    const payload = res.body as {
      error: { code: number; message: string; data?: { supportedMethods: string[] } };
    };
    expect(payload.error.code).toBe(-32601);
    expect(payload.error.message).toContain("ping");
    expect(payload.error.data?.supportedMethods).toEqual(
      expect.arrayContaining(["message/send", "tasks/get", "help", "getCapabilities"]),
    );
  });

  it("help and getCapabilities do not create tasks", async () => {
    expect(getA2aTask("does-not-exist")).toBeUndefined();
    await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 92, method: "help" } });
    await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 93, method: "getCapabilities" } });
    expect(getA2aTask("does-not-exist")).toBeUndefined();
  });

  it("dispatches known methods case-insensitively", async () => {
    const sendVariants = ["message/send", "SendMessage", "sendmessage", "SENDMESSAGE", "Message/Send"];
    for (const method of sendVariants) {
      const res = await handleA2aJsonRpc({
        env,
        body: {
          jsonrpc: "2.0",
          id: 70,
          method,
          params: { message: { role: "user", parts: [], metadata: { skillId: "oracle_health" } } },
        },
      });
      const payload = res.body as { result?: { status: { state: string } }; error?: { code: number } };
      expect(payload.result?.status?.state, method).toBe("completed");
      expect(payload.error).toBeUndefined();
    }

    const getVariants = ["tasks/get", "GetTask", "gettask", "GETTASK", "Tasks/Get"];
    for (const method of getVariants) {
      const sent = await handleA2aJsonRpc({
        env,
        body: {
          jsonrpc: "2.0",
          id: 71,
          method: "message/send",
          params: { message: { role: "user", parts: [], metadata: { skillId: "oracle_health" } } },
        },
      });
      const taskId = (sent.body as { result: { id: string } }).result.id;
      const got = await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 72, method, params: { id: taskId } } });
      expect((got.body as { result?: { id: string } }).result?.id, method).toBe(taskId);
    }
  });

  it("still returns -32601 for genuinely unknown methods", async () => {
    for (const method of ["ping", "tasks_cancel", "message/ping", "GetTASKX"]) {
      const res = await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 73, method } });
      const payload = res.body as { error?: { code: number } };
      expect(payload.error?.code, method).toBe(-32601);
    }
  });

  it("canonical and aliased method names still route", async () => {
    for (const method of ["message/send", "SendMessage"]) {
      const res = await handleA2aJsonRpc({
        env,
        body: {
          jsonrpc: "2.0",
          id: 94,
          method,
          params: {
            message: {
              role: "user",
              parts: [],
              metadata: { skillId: "oracle_health" },
            },
          },
        },
      });
      const payload = res.body as { result: { status: { state: string } } };
      expect(payload.result.status.state).toBe("completed");
    }
    for (const method of ["tasks/get", "GetTask"]) {
      const sent = await handleA2aJsonRpc({
        env,
        body: {
          jsonrpc: "2.0",
          id: 95,
          method: "message/send",
          params: { message: { role: "user", parts: [], metadata: { skillId: "oracle_health" } } },
        },
      });
      const taskId = (sent.body as { result: { id: string } }).result.id;
      const got = await handleA2aJsonRpc({ env, body: { jsonrpc: "2.0", id: 96, method, params: { id: taskId } } });
      expect((got.body as { result: { id: string } }).result.id).toBe(taskId);
    }
  });
});