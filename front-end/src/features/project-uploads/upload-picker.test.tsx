import { act, render, screen, waitFor } from "@testing-library/react";
import { pending } from "@/test/pending";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectUploadPresign } from "@hope/shared";
import { prepareImage } from "@/features/projects/image-upload";
import { putWithProgress } from "@/lib/put-with-progress";
import { UploadPicker } from "./upload-picker";

vi.mock(import("@/features/projects/image-upload"), async original => ({
  ...await original(), prepareImage: vi.fn(async () => new Blob(["photo"], { type: "image/jpeg" })),
}));
vi.mock("@/lib/put-with-progress", () => ({ putWithProgress: vi.fn() }));
const create = vi.fn((file: File) => "blob:" + file.name);
const revoke = vi.fn();
Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
afterEach(() => vi.clearAllMocks());

const labels = { before: "Before", during: "During", after: "After" };
const button = (name: string) => screen.getByRole("button", { name });
const image = (name: string) => new File(["raw"], name, { type: "image/png" });
function setup() {
  let n = 0;
  const presign = vi.fn(async (body: ProjectUploadPresign) => ({ uploadUrl: "/put", key: "quarantine/" + body.stage + ++n }));
  const confirm = vi.fn().mockResolvedValue({});
  const { unmount } = render(<UploadPicker labels={labels} target={{ presign, confirm }} />);
  const picker = () => screen.getByLabelText("Choose from phone");
  return { presign, confirm, picker, unmount, user: userEvent.setup() };
}

it("releases each local photo after cancellation, success or leaving the page", async () => {
  const { user, picker, unmount } = setup();
  vi.mocked(putWithProgress).mockResolvedValue(undefined);
  await user.click(button("Before"));
  await user.upload(picker(), [image("one.png"), image("two.png")]);
  expect(screen.getByRole("img", { name: "Preview of one.png" })).toHaveAttribute("src", "blob:one.png");
  await user.type(screen.getAllByLabelText(/Caption/)[0]!, "First");
  expect(create).toHaveBeenCalledTimes(2);
  await user.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:one.png");
  await user.click(button("Send 1 file"));
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:two.png"));
  await user.upload(picker(), image("three.png"));
  unmount();
  expect(revoke).toHaveBeenCalledWith("blob:three.png");
});

it("sends at most two, preserves stage and caption per file, retries only the failed video without selecting it again", async () => {
  const { user, presign, confirm, picker } = setup();
  const first = pending();
  const second = pending();
  vi.mocked(putWithProgress).mockResolvedValue(undefined).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  expect(screen.queryByText("Take photo")).toBeNull();
  await user.click(button("Before"));
  const video = new File(["movie"], "clip.mov", { type: "video/quicktime" });
  await user.upload(picker(), [video, image("one.png")]);
  await user.type(screen.getAllByLabelText(/Caption/)[0]!, "Start");
  await user.click(button("After"));
  await user.upload(picker(), image("two.png"));
  await user.click(button("Send 3 files"));
  await waitFor(() => expect(putWithProgress).toHaveBeenCalledTimes(2));
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  expect(putWithProgress).toHaveBeenCalledWith("/put", video, video.type, expect.any(Function), expect.any(AbortSignal));
  await act(async () => first.reject(new Error("offline")));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  await act(async () => second.resolve());
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  await user.click(button("Try again"));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
  expect(presign.mock.calls.map(([body]) => body.stage)).toEqual(["before", "before", "after", "before"]);
  expect(confirm).toHaveBeenLastCalledWith({ key: "quarantine/before4", caption: "Start" }, expect.any(AbortSignal));
  expect(prepareImage).toHaveBeenCalledTimes(2);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
});

it("cancels an active PUT before confirmation, and reports an oversize video beside the file", async () => {
  const { user, confirm, picker } = setup();
  vi.mocked(putWithProgress).mockImplementationOnce((_url, _blob, _type, progress, signal) => new Promise((_, reject) => {
    progress(42);
    signal?.addEventListener("abort", () => reject(signal.reason));
  }));
  const big = new File(["video"], "big.mp4", { type: "video/mp4" });
  Object.defineProperty(big, "size", { value: 301 * 1024 ** 2 });
  await user.click(button("During"));
  await user.upload(picker(), [image("small.png"), big]);
  expect(screen.getByText(/300 MB/, { selector: "span" })).toBeVisible();
  await user.click(button("Send 1 file"));
  await screen.findByText("42%");
  await user.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
  expect(vi.mocked(putWithProgress).mock.calls[0]?.[4]?.aborted).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});
