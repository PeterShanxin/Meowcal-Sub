import assert from "node:assert/strict";
import test from "node:test";
import { fixture, draft, id, sendV3 as send } from "./test-fixture.mjs";

const png = Buffer.from("89504e470d0a1a0a", "hex");
const bin = Buffer.from([1, 2, 3]);
const archive = Buffer.from("age-encryption.org/v1\n" + "fixture".repeat(20));
const image = { name: "测试 (1).png", type: "image/png", size: png.length };
const binary = { name: "@sample [notes].bin", type: "application/octet-stream", size: bin.length };

test("v3 publishes Markdown and public bytes, and keeps the archive behind authenticated retrieval", async (t) => {
  const f = fixture(t);
  const meta = {
    title: "Example @person",
    description: "**Frame** ![screen](attachment:0)\n\n[@org/team](attachment:1)",
    basic: true,
    encrypted: 2,
    files: [image, binary],
  };
  const result = await send(f, meta, [png, bin, archive], {
    headers: { "X-App-Windows": "Windows 11 (build 26300)" },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { issueNumber: 1 });
  const { title, body } = f.issues[0];
  assert.equal(title, "Example ＠person");
  const urls = [
    ...body.matchAll(/https:\/\/feedback\.test\/v1\/files\/[a-f0-9]{32}\/[^)\s]+/g),
  ].map((m) => m[0]);
  assert.equal(urls.length, 3);
  assert.equal(urls[1], urls[2]);
  assert.deepEqual(
    urls.map((url) => decodeURIComponent(new URL(url).pathname.split("/").pop())),
    [image.name, binary.name, binary.name],
  );
  assert.ok(body.includes("**Frame** ![screen](" + urls[0] + ")"));
  assert.ok(body.includes("[＠org/team](" + urls[1] + ")"));
  assert.ok(
    body.includes("3 bytes") &&
      body.includes("0.12.2") &&
      body.includes("Windows 11 (build 26300)"),
  );
  assert.match(body, /Encrypted.*2 items/);
  assert.ok(!body.includes("fixturefixture"));
  for (const [url, type, bytes] of [
    [urls[0], image.type, png],
    [urls[1], binary.type, bin],
  ]) {
    const response = await f.doFetch(new Request(url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), type);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(
      response.headers.get("Content-Disposition")?.split(";")[0] ?? null,
      type === image.type ? null : "attachment",
    );
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.equal((await f.doFetch(new Request(urls[1].replace(/\/[^/]+$/, "/alias")))).status, 404);
  assert.equal(
    (await f.doFetch(new Request(urls[0].replace(/files\/[a-f0-9]+/, "files/" + "0".repeat(32)))))
      .status,
    404,
  );
  assert.equal(
    (await f.doFetch(new Request("https://feedback.test/v1/issues/1/archive"))).status,
    404,
  );
  assert.deepEqual(Buffer.from(await (await f.read()).arrayBuffer()), archive);
  f.event("ClosedEvent", Date.now() - 31 * 86400000);
  f.db.exec("UPDATE reports SET next_check=0");
  await f.sweep();
  assert.equal(f.stored.size, 0);
  assert.equal((await f.doFetch(new Request(urls[0]))).status, 404);
});

test("v3 rejects invalid metadata, references and archive framing before storing files", async (t) => {
  const f = fixture(t);
  const MiB = 1024 * 1024;
  const longArchive = Buffer.alloc(16 * MiB + 1);
  archive.copy(longArchive);
  const cases = [
    [{ unknown: 1 }],
    [{ title: "" }],
    [{ title: "t".repeat(121) }],
    [{ title: "x\u0081" }],
    [{ title: "a\nb" }],
    [{ description: "  " }],
    [{ description: "x".repeat(10001) }],
    [{ basic: 1 }],
    [{ files: null }],
    [{ files: Array(9).fill(binary) }, Array(9).fill(bin)],
    [{ encrypted: undefined }],
    [{ encrypted: "1" }, [archive]],
    [{ encrypted: 65 }, [archive]],
    [{ encrypted: -1 }, [archive]],
    [{ encrypted: 1.5 }, [archive]],
    [{ encrypted: 1 }],
    [{}, [archive]],
    [{ encrypted: 1 }, [Buffer.alloc(120)]],
    [{ encrypted: 1 }, [longArchive]],
    [{ encrypted: 1 }, [archive.subarray(0, 99)]],
    [{ description: "![x](attachment:0)" }],
    [{ description: "[x](attachment:1)", files: [binary] }, [bin]],
    [{ description: "attachment:0", files: [binary] }, [bin]],
    [{ files: [binary] }, [bin.subarray(1)]],
    [{ files: [{ ...binary, type: "text/html" }] }, [bin]],
    [{ files: [{ ...binary, extra: 0 }] }, [bin]],
    [{ files: [{ ...binary, size: 0 }] }],
    [{ files: [{ ...binary, size: 0.5 }] }, [bin]],
    [{ files: [{ ...binary, size: 10 * MiB + 1 }] }, [Buffer.alloc(10 * MiB + 1)]],
    [
      { files: [10 * MiB, 10 * MiB, 1].map((size) => ({ ...binary, size })) },
      [Buffer.alloc(20 * MiB + 1)],
    ],
    [{}, [], { length: 0 }],
    [{}, [], { length: 300 }],
    [{}, [], { json: Buffer.from([123, 255, 125]) }],
    [{}, [], { json: Buffer.from(JSON.stringify(draft).padEnd(65537)) }],
    [{}, [], { headers: { "Content-Length": "1234" } }],
  ];
  for (const [index, [meta, parts, options]] of cases.entries())
    assert.equal((await send(f, meta, parts, options)).status, 400, "case " + index);
  for (const key of Object.keys(draft))
    assert.equal((await send(f, { [key]: undefined })).status, 400, key);
  for (const name of [
    "",
    ".",
    "..",
    "x".repeat(121),
    "a\u0000b",
    "x\u009f",
    "\ud800",
    ...'/\\:*?"<>|',
  ])
    assert.equal((await send(f, { files: [{ ...binary, name }] }, [bin])).status, 400, name);
  assert.equal(f.stored.size + f.publicFiles.size + f.issues.length, 0);
});

test("v3 accepts inclusive metadata, scalar text, item count, file and archive limits", async (t) => {
  const f = fixture(t);
  const MiB = 1024 * 1024;
  const sizes = [10 * MiB, 10 * MiB - 6, 1, 1, 1, 1, 1, 1];
  const data = Buffer.alloc(16 * MiB);
  archive.copy(data);
  const meta = {
    ...draft,
    title: "😀".repeat(120),
    description: "😀".repeat(10000),
    encrypted: 64,
    files: sizes.map((size) => ({ ...binary, size, name: "图".repeat(120) })),
  };
  const json = Buffer.alloc(65536, 32);
  Buffer.from(JSON.stringify(meta)).copy(json);
  const response = await send(f, meta, [Buffer.alloc(20 * MiB), data], { json });
  assert.equal(response.status, 200);
  assert.equal(f.publicFiles.size, 8);
  assert.match(f.issues[0].body, /64 items/);
  assert.equal(
    (await send(f, {}, [], { headers: { "Content-Length": String(4 + 65536 + 36 * MiB + 1) } }))
      .status,
    413,
  );
});

test("v3 checks all image signatures and leaves arbitrary binary opaque", async (t) => {
  const f = fixture(t);
  for (const [type, bytes] of [
    ["image/png", png],
    ["image/jpeg", Buffer.from([255, 216, 255, 224])],
    ["image/gif", Buffer.from("GIF87a")],
    ["image/gif", Buffer.from("GIF89a")],
    ["image/webp", Buffer.from("RIFFxxxxWEBP")],
  ]) {
    const meta = { files: [{ name: "file", type, size: bytes.length }] };
    for (const position of new Set([0, type === "image/webp" ? 8 : 0])) {
      const wrong = Buffer.from(bytes);
      wrong[position] = 0;
      assert.equal((await send(f, meta, [wrong])).status, 400, type);
    }
    assert.equal((await send(f, meta, [bytes], { id: crypto.randomUUID() })).status, 200, type);
  }
});

test("v3 retries bind ordered public bytes and raw metadata, and retain the first archive", async (t) => {
  const f = fixture(t);
  const meta = { files: [binary, binary], encrypted: 1 };
  const b = Buffer.from([4, 5, 6]);
  const retryArchive = Buffer.concat([archive, bin]);
  const original = await send(f, meta, [bin, b, archive]);
  assert.deepEqual(await original.json(), { issueNumber: 1 });
  const receipt = await send(f, meta, [bin, b, retryArchive]);
  assert.deepEqual(await receipt.json(), { issueNumber: 1 });
  assert.equal((await send(f, meta, [b, bin, archive])).status, 409);
  assert.equal((await send(f, { ...meta, title: "Another draft" }, [bin, b, archive])).status, 409);
  const json = Buffer.from(JSON.stringify({ ...draft, ...meta }, null, 1));
  assert.equal((await send(f, meta, [bin, b, archive], { json })).status, 409);
  assert.deepEqual(Buffer.from(await (await f.read()).arrayBuffer()), archive);
  assert.equal(f.publicFiles.size, 2);
  assert.deepEqual(
    await (await send(f, meta, [b, bin, archive], { id: crypto.randomUUID() })).json(),
    { issueNumber: 2 },
  );
});

test("v3 resumes partial R2 writes with the same object IDs and creates one issue", async (t) => {
  const f = fixture(t);
  const meta = { files: [binary, binary] };
  const put = f.env.PUBLIC_FILES.put;
  let attempts = 0;
  f.env.PUBLIC_FILES.put = async (...args) => {
    if (++attempts === 2) throw new Error("R2 unavailable");
    return put(...args);
  };
  assert.equal((await send(f, meta, [bin, bin])).status, 503);
  assert.equal(f.publicFiles.size, 1);
  assert.equal(f.issues.length, 0);
  assert.equal((await send(f, meta, [Buffer.from([5, 5, 5]), bin])).status, 409);
  assert.equal((await send(f, meta, [bin, bin])).status, 200);
  assert.equal(f.publicFiles.size, 2);
  assert.equal(f.issues.length, 1);
});

for (const [kind, name] of [
  ["ASCII", "a".repeat(116) + ".png"],
  ["Chinese", "图".repeat(116) + ".png"],
  ["parentheses and spaces", "frame (1) ".repeat(11) + "frame.png"],
]) {
  test("v3 checks the complete Markdown for " + kind + " filenames before R2 writes", async (t) => {
    const f = fixture(t);
    const imageRef = "![x](attachment:0)";
    const meta = { files: [{ ...image, name }], encrypted: 1, basic: true, description: imageRef };
    const parts = [png, archive];
    assert.equal((await send(f, meta, parts)).status, 200);
    const first = f.issues[0].body;
    const rewritten = first.split("\n\n")[0];
    const count = Math.floor((65536 - (first.length - rewritten.length)) / rewritten.length);
    const padding = 65536 - (first.length - rewritten.length + count * rewritten.length);
    const description = imageRef.repeat(count) + "😀".repeat(padding);
    assert.equal(
      (await send(f, { ...meta, description }, parts, { id: crypto.randomUUID() })).status,
      200,
    );
    assert.equal([...f.issues[1].body].length, 65536);
    let writes = 0;
    f.env.PUBLIC_FILES.put = f.env.ARCHIVES.put = async () => {
      writes++;
    };
    const response = await send(f, { ...meta, description: description + "x" }, parts, {
      id: crypto.randomUUID(),
    });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "FEEDBACK_BODY_TOO_LONG" });
    assert.equal(writes, 0);
    assert.equal(f.issues.length, 2);
  });
}

test("v3 keeps Markdown formatting and neutralizes mentions in prose, labels, examples and filenames", async (t) => {
  const f = fixture(t);
  const description = [
    "## Title",
    "_Italic_@sample and @fixture or &#64;group/team or &commat;someone.",
    "~~https://example.test/sample~~@after",
    "[@group/team](https://example.test/example_path/@path?q=a) and contact fixture@example.test",
    "`@code`",
    "~~~",
    "@fenced",
    "~~~",
    "![example [nested]](attachment:0) and [read the notes](attachment:1)",
  ].join("\n\n");
  const response = await send(f, { title: "  @title  ", description, files: [image, binary] }, [
    png,
    bin,
  ]);
  assert.equal(response.status, 200);
  const { title, body } = f.issues[0];
  assert.equal(title, "＠title");
  assert.ok(body.includes("~~https://example.test/sample~~＠after"));
  assert.ok(body.includes("_Italic_＠sample and ＠fixture or ＠group/team or ＠someone."));
  assert.ok(
    body.includes(
      "[＠group/team](https://example.test/example_path/＠path?q=a) and contact fixture@example.test",
    ),
  );
  assert.ok(body.includes("`＠code`") && body.includes("~~~\n\n＠fenced\n\n~~~"));
  assert.ok(body.includes("[＠sample \\[notes\\]\\.bin]"));
  assert.ok(!body.includes("Windows") && !body.includes("Encrypted") && !body.includes("0.12.2"));
});

test("v3 keeps code examples literal and lists images that only appear in examples", async (t) => {
  const f = fixture(t);
  const sample = "![example](attachment:0)";
  const description = "`" + sample + "`\n\n~~~md\n" + sample + "\n~~~";
  assert.equal((await send(f, { description, files: [image] }, [png])).status, 200);
  assert.ok(f.issues[0].body.startsWith(description + "\n\n- ["));
  assert.match(f.issues[0].body, /8 bytes/);
});

test("closed list fence preserves attachment links", async (t) => {
  const f = fixture(t);
  const description = "- ~~~log\n  Translation stopped\n  ~~~";
  const meta = { description, files: [binary], encrypted: 1 };
  assert.equal((await send(f, meta, [bin, archive])).status, 200);
  const { body } = f.issues[0];
  assert.equal(body.slice(0, description.length + 5), description + "\n\n- [");
  assert.match(body, /Encrypted diagnostics/);
});

test("v3 closes unfinished code before generated attachment links", async (t) => {
  const f = fixture(t);
  const description = "~~~log\nTranslation stopped unexpectedly";
  assert.equal((await send(f, { description, files: [binary] }, [bin])).status, 200);
  assert.ok(f.issues[0].body.startsWith(description + "\n~~~\n\n- ["));
});

test("v3 closes a long backtick fence before the receipt even without files", async (t) => {
  const f = fixture(t);
  const description = "````md\n```\n~~~";
  assert.equal((await send(f, { description }, [])).status, 200);
  assert.ok(f.issues[0].body.startsWith(description + "\n````\n\nFeedback reference:"));
});

test("v3 recovery follows the generated receipt when another issue quotes it", async (t) => {
  const f = fixture(t);
  assert.equal(
    (
      await send(f, { description: "Feedback reference: `" + id + "`" }, [], {
        id: crypto.randomUUID(),
      })
    ).status,
    200,
  );
  f.failCreate();
  const meta = { files: [binary] };
  assert.equal((await send(f, meta, [bin])).status, 503);
  f.db.prepare("UPDATE reports SET attempted=1,created=1,next_check=0 WHERE id=?").run(id);
  assert.equal((await send(f, meta, [Buffer.from([8, 8, 8])])).status, 409);
  assert.deepEqual(await (await send(f, meta, [bin])).json(), { issueNumber: 2 });
  assert.equal(f.publicFiles.size, 1);
  assert.equal(f.issues.length, 2);
});

test("v3 recovery links only an issue authored by the App's bot account", async (t) => {
  const f = fixture(t);
  f.failCreate();
  const meta = { files: [binary] };
  assert.equal((await send(f, meta, [bin])).status, 503);
  f.db.prepare("UPDATE reports SET attempted=1 WHERE id=?").run(id);
  f.issues[0].user = { login: "someone", type: "User" };
  assert.equal((await send(f, meta, [bin])).status, 503);
  delete f.issues[0].user;
  assert.deepEqual(await (await send(f, meta, [bin])).json(), { issueNumber: 1 });
  assert.equal(f.issues.length, 1);
});

test("v3 applies envelope checks and quotas before storing files", async (t) => {
  const f = fixture(t);
  const meta = { files: [binary] };
  for (const [headers, status] of [
    [{ "X-Report-Id": "bad" }, 400],
    [{ "X-Report-Type": "bad" }, 400],
    [{ "X-App-Version": "v1" }, 400],
    [{ "Content-Type": "text/plain" }, 400],
    [{ "Content-Length": "1e3" }, 413],
  ])
    assert.equal((await send(f, meta, [bin], { headers })).status, status);
  f.env.INTAKE_LIMIT.limit = async () => ({ success: false });
  assert.equal((await send(f, meta, [bin])).status, 429);
  f.env.INTAKE_LIMIT.limit = async () => ({ success: true });
  for (let i = 0; i < 120; i++)
    f.db
      .prepare("INSERT INTO reports(id,type,version,created) VALUES(?,?,?,?)")
      .run(crypto.randomUUID(), "other", "0.12.2", Date.now());
  assert.equal((await send(f, meta, [bin])).status, 429);
  assert.equal(f.publicFiles.size + f.stored.size + f.issues.length, 0);
});

test("a v3 upload holds one buffer slot and releases it after delivery", async (t) => {
  const f = fixture(t);
  const meta = { files: [binary] };
  const put = f.env.PUBLIC_FILES.put;
  let entered, release;
  const writing = new Promise((resolve) => {
    entered = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  f.env.PUBLIC_FILES.put = async (...args) => {
    entered();
    await gate;
    return put(...args);
  };
  const first = send(f, meta, [bin]);
  await writing;
  try {
    assert.equal((await send(f, meta, [bin])).status, 503);
    assert.equal((await send(f, {}, [], { id: crypto.randomUUID() })).status, 503);
  } finally {
    release();
  }
  assert.equal((await first).status, 200);
  assert.equal((await send(f, meta, [bin])).status, 200);
  assert.equal(f.issues.length, 1);
  const row = f.db.prepare("SELECT * FROM reports WHERE id=?").get(id);
  assert.ok(!JSON.stringify(row).includes(draft.description));
  assert.ok(!JSON.stringify(row).includes(binary.name));
});
