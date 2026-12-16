import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchConstCurrentUser, isSafeAvatarUrl } from "./auth-profile";

describe("isSafeAvatarUrl", () => {
  it("accepts https URLs and rejects javascript/http/data URLs", () => {
    assert.equal(isSafeAvatarUrl("https://lh3.googleusercontent.com/a/avatar123"), true);
    assert.equal(isSafeAvatarUrl("http://example.com/a.png"), false);
    assert.equal(isSafeAvatarUrl("javascript:alert(1)"), false);
    assert.equal(isSafeAvatarUrl("data:image/png;base64,AAAA"), false);
    assert.equal(isSafeAvatarUrl(""), false);
    assert.equal(isSafeAvatarUrl(null), false);
  });
});

describe("fetchConstCurrentUser", () => {
  it("parses Convex query response including https avatar image", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          status: "success",
          value: {
            _id: "user_1",
            name: "Alif Constantine",
            email: "alif@const.web.id",
            image: "https://lh3.googleusercontent.com/a/photo",
            role: "user",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const profile = await fetchConstCurrentUser("header.payload.sig", mockFetch, "https://earnest-hawk-132.convex.cloud");
    assert.equal(capturedUrl, "https://earnest-hawk-132.convex.cloud/api/query");
    assert.equal(capturedAuth, "Bearer header.payload.sig");
    assert.deepEqual(JSON.parse(capturedBody), {
      path: "auth/queries:currentUser",
      args: {},
      format: "json",
    });
    assert.deepEqual(profile, {
      name: "Alif Constantine",
      email: "alif@const.web.id",
      image: "https://lh3.googleusercontent.com/a/photo",
    });
  });

  it("drops unsafe avatar URLs and returns null on non-ok response", async () => {
    const unsafeAvatarFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          status: "success",
          value: {
            name: "Alif",
            email: "alif@const.web.id",
            image: "javascript:alert(1)",
          },
        }),
        { status: 200 }
      );

    const sanitized = await fetchConstCurrentUser("tok", unsafeAvatarFetch);
    assert.deepEqual(sanitized, {
      name: "Alif",
      email: "alif@const.web.id",
      image: null,
    });

    const failFetch: typeof fetch = async () => new Response("Unauthorized", { status: 401 });
    assert.equal(await fetchConstCurrentUser("tok", failFetch), null);
  });
});
