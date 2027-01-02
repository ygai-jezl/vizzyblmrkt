import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * What the admin shell was told by the server, as the pages and the How to drawer read it. A switch that is
 * lost on the way leaves the drawer with the help as it was before the feature, and nothing else says so.
 */
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/analytics", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { ShellProvider, useShell } = await import("./ShellProvider");

describe("the admin shell", () => {
  it.each(["brandResult", "linkTags", "siteActions", "showProduct"] as const)("hands on %s as it was given it, and off when it wasn't", (name) => {
    const Told = () => createElement("i", null, String(useShell()?.[name]));
    const told = (over: Partial<Record<typeof name, boolean>>) => {
      const props = { names: {}, ...over } as ComponentProps<typeof ShellProvider>;
      return renderToStaticMarkup(createElement(ShellProvider, props, createElement(Told)));
    };
    expect([told({ [name]: true }), told({ [name]: false }), told({})]).toEqual(["<i>true</i>", "<i>false</i>", "<i>false</i>"]);
  });
});
