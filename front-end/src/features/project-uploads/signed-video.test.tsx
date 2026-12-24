import { fireEvent, render } from "@testing-library/react";
import { expect, it } from "vitest";
import { SignedVideo } from "./signed-video";

it("keeps the open video and poster until a load error or a different file", () => {
  const { container, rerender } = render(<SignedVideo key="a" src="/one" poster="/still" />);
  const player = container.querySelector("video")!;
  player.currentTime = 14;
  rerender(<SignedVideo key="a" src="/two" poster="/new" />);
  expect(container.querySelector("video")).toBe(player);
  expect(player).toHaveAttribute("src", "/one");
  expect(player).toHaveAttribute("poster", "/still");
  expect(player.currentTime).toBe(14);
  fireEvent.error(player);
  expect(player).toHaveAttribute("src", "/two");
  fireEvent.error(player);
  rerender(<SignedVideo key="a" src="/three" />);
  expect(player).toHaveAttribute("src", "/three");
  rerender(<SignedVideo key="b" src="/other" />);
  expect(container.querySelector("video")).toHaveAttribute("src", "/other");
});
