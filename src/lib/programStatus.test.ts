import { describe, expect, it } from "vitest";
import { parseProgramReport, PROGRAM_STATUS_SUPPORT } from "./programStatus";

describe("parseProgramReport", () => {
  it.each(["idle", "working", "done", "blocked", "error", "clear"])("reads the state %s", (state) => {
    expect(parseProgramReport(`state=${state}`)).toEqual({ state });
  });

  it("keeps the app's name and drops the text of a report", () => {
    expect(parseProgramReport("state=blocked:app=demo-agent:kind=question:msg=aGVsbG8=:title=aGk="))
      .toEqual({ state: "blocked", app: "demo-agent" });
  });

  it("allows keys it does not know, and takes the last of a repeated key", () => {
    expect(parseProgramReport("state=idle:later=1:state=working")).toEqual({ state: "working" });
  });

  it.each([
    ["without =", "state=working:oops"], ["that is empty", "state=working:"], ["with another kind of key", "Later-1=x:state=working"],
    ["with an unreadable value", "state=working:later=a b\x9b"],
  ])("skips an unknown pair %s", (_, data) => expect(parseProgramReport(data)).toEqual({ state: "working" }));

  it("cleans and shortens the app's name", () => {
    expect(parseProgramReport("state=idle:app=../a+b_c=1,2")).toEqual({ state: "idle", app: "..ab_c12" });
    expect(parseProgramReport(`state=idle:app=${"x".repeat(60)}`)?.app).toBe("x".repeat(40));
    expect(parseProgramReport("state=idle:app=+/+")).toEqual({ state: "idle" });
  });

  it.each(["state=working:id=t1", "id=build/test:state=done", "state=clear:id=t1", "state=working:id=", "state=working:id", "state=working:ID=t1", "state=working: id =t1"])(
    "ignores a report about one tool call: %s", (data) => expect(parseProgramReport(data)).toBeNull());

  it.each([
    ["nothing", ""],
    ["the support query", "?"],
    ["no state", "app=demo"],
    ["an unknown state", "state=sleeping"],
    ["a state in capitals", "state=WORKING"],
    ["the name of an object member", "state=constructor"],
    ["a known key without =", "state=working:app"],
    ["a malformed state before a good one", "state=a b:state=working"],
    ["a space", "state=working:app=a b"],
    ["an unreadable id", "state=working:id=a b"],
    ["a control character", "state=working:msg=a\x9b"],
    ["another separator", "state=working;app=demo"],
    ["too many keys", "state=working" + ":k=1".repeat(16)],
  ])("ignores %s", (_, data) => expect(parseProgramReport(data)).toBeNull());

  it("ignores a report over 4096 characters", () => {
    const start = "state=working:msg=";
    expect(parseProgramReport(start + "a".repeat(4096 - start.length))).toEqual({ state: "working" });
    expect(parseProgramReport(start + "a".repeat(4097 - start.length))).toBeNull();
  });
});

it("answers the support query with a fixed text", () => {
  expect(PROGRAM_STATUS_SUPPORT)
    .toBe("\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\");
});
