import { describe, it, expect } from "vitest";
import {
  detectDelimiter,
  buildFolderTree,
  splitFolderName,
  ancestorPaths,
  folderSortOrder,
} from "../folderTree";
import type { Folder } from "@/types/folder";

function makeFolder(name: string, overrides: Partial<Folder> = {}): Folder {
  return {
    name,
    delimiter: "/",
    attributes: [],
    is_subscribed: true,
    total_count: 10,
    unread_count: 0,
    ...overrides,
  };
}

describe("folderSortOrder", () => {
  it("prioritizes well-known folders", () => {
    expect(folderSortOrder("INBOX")).toBeLessThan(folderSortOrder("Sent"));
    expect(folderSortOrder("Sent")).toBeLessThan(folderSortOrder("Spam"));
    expect(folderSortOrder("Spam")).toBeLessThan(folderSortOrder("Trash"));
    expect(folderSortOrder("Trash")).toBeLessThan(folderSortOrder("Archive"));
    expect(folderSortOrder("Archive")).toBeLessThan(folderSortOrder("Clienti"));
  });

  it("matches substrings case-insensitively", () => {
    expect(folderSortOrder("Junk E-mail")).toBe(folderSortOrder("junk"));
    expect(folderSortOrder("Sent Items")).toBe(folderSortOrder("Sent"));
  });
});

describe("detectDelimiter", () => {
  it("uses the most common server-reported delimiter", () => {
    const folders = [
      makeFolder("INBOX", { delimiter: "/" }),
      makeFolder("INBOX/A", { delimiter: "/" }),
      makeFolder("Sent", { delimiter: "/" }),
    ];
    expect(detectDelimiter(folders)).toBe("/");
  });

  it("handles dot delimiters", () => {
    const folders = [
      makeFolder("INBOX", { delimiter: "." }),
      makeFolder("INBOX.Archive", { delimiter: "." }),
    ];
    expect(detectDelimiter(folders)).toBe(".");
  });

  it("falls back to heuristics when the server reports no delimiter", () => {
    const folders = [
      makeFolder("INBOX", { delimiter: null }),
      makeFolder("INBOX/Clienti", { delimiter: null }),
      makeFolder("INBOX/Clienti/2025", { delimiter: null }),
    ];
    expect(detectDelimiter(folders)).toBe("/");
  });

  it("returns null for flat folder lists", () => {
    const folders = [
      makeFolder("INBOX", { delimiter: null }),
      makeFolder("Sent", { delimiter: null }),
      makeFolder("Trash", { delimiter: null }),
    ];
    expect(detectDelimiter(folders)).toBe(null);
  });

  it("returns null for an empty list", () => {
    expect(detectDelimiter([])).toBe(null);
  });

  it("ignores a single stray dot in a leaf name", () => {
    const folders = [
      makeFolder("INBOX", { delimiter: null }),
      makeFolder("Raport.v2", { delimiter: null }),
    ];
    expect(detectDelimiter(folders)).toBe(null);
  });
});

describe("splitFolderName", () => {
  it("splits on the delimiter", () => {
    expect(splitFolderName("INBOX/Clienti/2025", "/")).toEqual([
      "INBOX",
      "Clienti",
      "2025",
    ]);
  });

  it("drops empty components", () => {
    expect(splitFolderName("//INBOX//A//", "/")).toEqual(["INBOX", "A"]);
  });

  it("supports multi-character delimiters", () => {
    expect(splitFolderName("INBOX.Archive.2025", ".")).toEqual([
      "INBOX",
      "Archive",
      "2025",
    ]);
  });
});

describe("ancestorPaths", () => {
  it("returns all proper ancestors", () => {
    expect(ancestorPaths("INBOX/Clienti/2025", "/")).toEqual([
      "INBOX",
      "INBOX/Clienti",
    ]);
  });

  it("returns an empty array for top-level folders", () => {
    expect(ancestorPaths("INBOX", "/")).toEqual([]);
  });
});

describe("buildFolderTree", () => {
  it("keeps the list flat when no delimiter is given", () => {
    const folders = [makeFolder("INBOX/A"), makeFolder("Sent")];
    const tree = buildFolderTree(folders, null);
    expect(tree).toHaveLength(2);
    expect(tree.every((n) => n.children.length === 0)).toBe(true);
    expect(tree.every((n) => !n.isVirtual)).toBe(true);
  });

  it("nests subfolders under their parents", () => {
    const folders = [
      makeFolder("INBOX", { unread_count: 2 }),
      makeFolder("INBOX/Clienti", { unread_count: 3 }),
      makeFolder("INBOX/Clienti/2025", { unread_count: 1 }),
      makeFolder("Sent"),
    ];
    const tree = buildFolderTree(folders, "/");

    // INBOX first (priority 0), then Sent.
    expect(tree.map((n) => n.path)).toEqual(["INBOX", "Sent"]);

    const inbox = tree[0];
    expect(inbox.isVirtual).toBe(false);
    expect(inbox.label).toBe("INBOX");
    expect(inbox.depth).toBe(0);
    expect(inbox.unreadTotal).toBe(6); // 2 + 3 + 1
    expect(inbox.children).toHaveLength(1);

    const clienti = inbox.children[0];
    expect(clienti.path).toBe("INBOX/Clienti");
    expect(clienti.depth).toBe(1);
    expect(clienti.unreadTotal).toBe(4); // 3 + 1
    expect(clienti.children[0].path).toBe("INBOX/Clienti/2025");
    expect(clienti.children[0].depth).toBe(2);
  });

  it("creates virtual nodes for missing intermediate folders", () => {
    const folders = [
      makeFolder("INBOX/Clienti/2025", { unread_count: 5 }),
      makeFolder("INBOX"),
    ];
    const tree = buildFolderTree(folders, "/");
    const inbox = tree.find((n) => n.path === "INBOX")!;
    // INBOX exists as a real folder; its child 2025's parent "Clienti" is virtual.
    const clienti = inbox.children.find((n) => n.path === "INBOX/Clienti")!;
    expect(clienti.isVirtual).toBe(true);
    expect(clienti.folder).toBeUndefined();
    expect(clienti.label).toBe("Clienti");
    expect(clienti.unreadTotal).toBe(5);
    expect(clienti.children[0].isVirtual).toBe(false);
  });

  it("sorts well-known folders first, then alphabetically", () => {
    const folders = [
      makeFolder("Clienti"),
      makeFolder("Sent"),
      makeFolder("Arhiva"),
      makeFolder("INBOX"),
      makeFolder("Trash"),
    ];
    const tree = buildFolderTree(folders, "/");
    expect(tree.map((n) => n.path)).toEqual([
      "INBOX",
      "Sent",
      "Trash",
      "Arhiva",
      "Clienti",
    ]);
  });

  it("keeps INBOX subfolders grouped under the INBOX priority", () => {
    const folders = [
      makeFolder("Clienti"),
      makeFolder("INBOX/Proiecte"),
      makeFolder("Sent"),
    ];
    const tree = buildFolderTree(folders, "/");
    expect(tree.map((n) => n.path)).toEqual(["INBOX", "Sent", "Clienti"]);
    expect(tree[0].children[0].path).toBe("INBOX/Proiecte");
  });

  it("handles dot-delimited servers", () => {
    const folders = [
      makeFolder("INBOX"),
      makeFolder("INBOX.Facturi"),
      makeFolder("INBOX.Facturi.2025"),
    ];
    const tree = buildFolderTree(folders, ".");
    const inbox = tree[0];
    expect(inbox.path).toBe("INBOX");
    expect(inbox.children[0].path).toBe("INBOX.Facturi");
    expect(inbox.children[0].children[0].path).toBe("INBOX.Facturi.2025");
  });

  it("skips degenerate names made only of delimiters", () => {
    const folders = [makeFolder("///"), makeFolder("INBOX")];
    const tree = buildFolderTree(folders, "/");
    expect(tree).toHaveLength(1);
    expect(tree[0].path).toBe("INBOX");
  });

  it("aggregates unread counts up the whole chain", () => {
    const folders = [
      makeFolder("A/B/C", { unread_count: 2 }),
      makeFolder("A/B/D", { unread_count: 3 }),
    ];
    const tree = buildFolderTree(folders, "/");
    expect(tree[0].path).toBe("A");
    expect(tree[0].unreadTotal).toBe(5);
    expect(tree[0].children[0].unreadTotal).toBe(5);
  });
});
