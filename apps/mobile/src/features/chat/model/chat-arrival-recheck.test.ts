import { describe, expect, it } from "vitest";
import { arrivalStop } from "./chat-arrival-policy";
import { type ArrivalRecheck, arrivalRecheckStep } from "./chat-arrival-recheck";

const recheck: ArrivalRecheck = { epoch: 4, first: "reply", last: "last", readFrom: ["previous", "reply"] };

describe("an arrival that stopped on rows without a size", () => {
  it("waits while a row that arrived has no size", () => {
    expect(arrivalRecheckStep(recheck, 4, false, true, [120, undefined, 80])).toBe("wait");
    expect(arrivalRecheckStep(recheck, 4, false, true, [undefined])).toBe("wait");
  });

  it("is read when all the rows that arrived have a size", () => {
    expect(arrivalRecheckStep(recheck, 4, false, true, [120, 64, 80])).toEqual({ readFrom: ["previous", "reply"] });
  });

  it("is kept through a change of the content that measured nothing, and read on the one that did", () => {
    // The composer, the keyboard or a row above changes the content first. The rows are measured after.
    const changes = [
      [undefined, undefined],
      [120, undefined],
      [120, 64],
    ];
    expect(changes.map((sizes) => arrivalRecheckStep(recheck, 4, false, true, sizes))).toEqual([
      "wait",
      "wait",
      { readFrom: ["previous", "reply"] },
    ]);
  });

  it("still considers the new reply when the previous reply has passed the header", () => {
    const step = arrivalRecheckStep(recheck, 4, false, true, [800]);
    if (typeof step === "string") throw new Error("Expected the arrival to be ready");
    const tops = new Map([
      ["previous", 100],
      ["reply", 262],
    ]);
    expect(
      arrivalStop(
        650,
        step.readFrom.map((id) => tops.get(id) ?? Number.NaN),
        50,
        12,
        200,
      ),
    ).toBe(200);
  });

  it("is dropped when the person has moved the list", () => {
    expect(arrivalRecheckStep(recheck, 5, false, true, [120, 64])).toBe("drop");
    expect(arrivalRecheckStep(recheck, 5, false, true, [undefined])).toBe("drop");
  });

  it("is dropped when the list follows the end again", () => {
    expect(arrivalRecheckStep(recheck, 4, true, true, [120, 64])).toBe("drop");
    expect(arrivalRecheckStep(recheck, 4, true, true, [undefined])).toBe("drop");
  });

  it("is dropped when the list no longer has the first row", () => {
    expect(arrivalRecheckStep(recheck, 4, false, true, null)).toBe("drop");
  });

  it("does not use the old reading candidates for a newer batch", () => {
    expect(arrivalRecheckStep(recheck, 4, false, false, [120, 64, 80])).toBe("drop");
  });
});
